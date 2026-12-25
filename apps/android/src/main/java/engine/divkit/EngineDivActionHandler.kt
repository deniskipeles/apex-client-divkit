package engine.divkit

import com.yandex.div.core.DivActionHandler
import com.yandex.div.core.DivViewFacade
import com.yandex.div.core.expression.variables.DivVariableController
import com.yandex.div.json.expressions.ExpressionResolver
import com.yandex.div2.DivAction
import com.yandex.div2.DivActionTyped
import com.yandex.divkit.multiplatform.resolveJsonExpressions
import engine.state.CardVariables
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject

/**
 * URL schemes this app handles itself; everything else is DivKit's.
 *
 * `div-action://` is deliberately absent: `set_state`, `timer` and the rest are DivKit's own
 * actions, and swallowing them left a card's `div-action://set_variable?name=…` writes inert.
 * Only the tool-invocation form belongs to the terminal.
 */
internal object EngineActionSchemes {
    private val OWNED = listOf(
        "tools://",
        "local-db://",
        "icons://",
        "date://",
        "hardware://",
        "workspace://",
        "nav://",
        "sheet://",
        "app://",
    )

    fun owns(url: String): Boolean =
        OWNED.any(url::startsWith) || url.startsWith("div-action://terminal.tool.invoke")

    /**
     * `app://noop` — a deliberately inert action.
     *
     * A card needs a way to make a container *consume* a tap without doing anything: a modal's
     * panel sits on a full-screen scrim, and without its own action the tap falls through the
     * panel to whatever the scrim or the page behind it does. Claiming the tap is the whole
     * point, so this is answered synchronously instead of being queued and dispatched.
     */
    fun isNoop(url: String): Boolean = url.trim().trimEnd('/') == "app://noop"
}

/**
 * Splits DivKit's action stream into the two halves this app has.
 *
 * DivKit keeps the typed actions — `set_variable`, `set_state`, timers — and evaluates the
 * expressions around them. The app keeps the URL schemes it owns and every `set_variable`
 * mirror, because tools and the Compose blocks read the same variables out of
 * [EngineStateBridge] rather than out of DivKit's controller.
 *
 * DivKit performs the actions of one button concurrently, so a card that inserts a record and
 * then reads its id would query with the id the insert had not produced yet. Owned actions are
 * therefore chained: each one resolves its payload and dispatches only after the previous one
 * finished, which is the order the card's `actions` list spells out.
 */
internal class EngineDivActionHandler(
    private val dispatch: suspend (url: String, payload: String?) -> Unit,
    private val syncVariables: () -> Unit = {},
) : DivActionHandler() {

    var controller: DivVariableController? = null

    /** Writes a card-local variable into the controller that renders the card. */
    var cardVariableWriter: ((name: String, rawValue: String) -> Boolean)? = null

    /**
     * Copies text the operator typed into a `DivInput` out of DivKit's controller before an
     * action reads or pushes variables: DivKit never reports those edits, so without this the
     * bridge still holds the pre-edit value and the form loses it on the next push.
     */
    var flushInputs: (() -> Unit)? = null

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var tail: Job = Job().apply { complete() }

    fun release() {
        scope.cancel()
    }

    override fun handleAction(
        action: DivAction,
        divView: DivViewFacade,
        resolver: ExpressionResolver,
    ): Boolean {
        val url = runCatching { action.url?.evaluate(resolver)?.toString() }.getOrNull()
        // Claimed before anything is queued: an inert action must not wait behind a tool call,
        // and it must not reach the router as an unknown scheme.
        if (url != null && EngineActionSchemes.isNoop(url)) return true
        // Anything the operator typed belongs to the bridge before this tap does anything.
        runCatching { flushInputs?.invoke() }
        // The URL form of `set_variable` carries no typed half, so DivKit would drop it; evaluate
        // it here, which is what makes a card's tabs, filters and modals react at all.
        if (url != null) {
            DivActionUrl.setVariable(url)?.let { (name, rawValue) ->
                // A write that follows a tool call must land after it: the tool is what produced
                // the value the card is about to display.
                if (tail.isCompleted) {
                    runCatching { cardVariableWriter?.invoke(name, rawValue) }
                } else {
                    enqueueTail { runCatching { cardVariableWriter?.invoke(name, rawValue) } }
                }
                return true
            }
        }
        if (url != null && EngineActionSchemes.owns(url)) {
            enqueue(url, action, divView, resolver)
            return true
        }
        // A typed action — `set_variable`, an array op, `set_state` — that follows a pending tool
        // call has to wait for it. Running it during the tap loop made `owner.scan_feedback`
        // evaluate the *previous* scan's values, one item behind the banner.
        if (action.typed != null && !tail.isCompleted) {
            enqueueTail {
                runCatching { super@EngineDivActionHandler.handleAction(action, divView, resolver) }
                mirror(action, resolver)
            }
            return true
        }
        val handled = super.handleAction(action, divView, resolver)
        mirror(action, resolver)
        return handled
    }

    /**
     * Compose blocks resolve their own expressions, but their actions join the same queue.
     *
     * The caller waits: a block that runs `tools://scan` and then a `local-db://` lookup needs
     * the scan's `out=` variable written before the lookup resolves `@{…}`.
     */
    suspend fun dispatchAndSync(url: String, payload: String?) {
        enqueueResolvedJob(url, payload).join()
    }

    private fun enqueue(url: String, action: DivAction, divView: DivViewFacade, resolver: ExpressionResolver) {
        val previous = tail
        tail = scope.launch {
            previous.join()
            runCatching { flushInputs?.invoke() }
            runCatching { syncVariables() }
            // One action may carry both a typed command and a url; run the typed half first so a
            // `set_variable` that feeds the url's payload still lands.
            if (action.typed != null) {
                runCatching { super@EngineDivActionHandler.handleAction(action, divView, resolver) }
                mirror(action, resolver)
            }
            val resolved = action.payload?.toJsonObject()?.let {
                runCatching { resolvePayload(it, resolver) }.getOrNull()
            }
            runCatching { dispatch(url, resolved?.toString()) }
            runCatching { syncVariables() }
        }
    }

    private fun enqueueResolvedJob(url: String, payload: String?): Job {
        val previous = tail
        val job = scope.launch {
            previous.join()
            runCatching { flushInputs?.invoke() }
            runCatching { syncVariables() }
            runCatching { dispatch(url, payload) }
            runCatching { syncVariables() }
        }
        tail = job
        return job
    }

    /** Queues [block] behind the work already in flight. */
    private fun enqueueTail(block: suspend () -> Unit): Job {
        val previous = tail
        val job = scope.launch {
            previous.join()
            runCatching { flushInputs?.invoke() }
            runCatching { syncVariables() }
            runCatching { block() }
        }
        tail = job
        return job
    }

    private fun mirror(action: DivAction, resolver: ExpressionResolver) {
        val typed = action.typed as? DivActionTyped.SetVariable ?: return
        val name = runCatching { typed.value.variableName.evaluate(resolver) }.getOrNull() ?: return
        val value = controller?.get(name)?.getValue() ?: return
        val appValue = variableValueToAppValue(value)
        // DivKit already applied the value, so it is the new baseline: without this the next
        // bridge push would treat it as unsynced and write it back over a later edit.
        controller?.let { ControllerBridgeSync.forController(it).recordApplied(name, appValue) }
        // A Compose block evaluates its `custom_props` against [CardVariables], and the adapter
        // lets that mirror win over the bridge. DivKit applies a typed `set_variable` itself and
        // never reports it, so without this write the mirror kept the card's authoring seed: the
        // panel opened (DivKit's `visibility` follows the controller) while the block inside it
        // stayed on `active == false` — the customer scan viewfinder with a dark camera.
        CardVariables.put(name, appValue)
        // A card may write any variable; only workspace-scoped names belong in the bridge.
        runCatching { EngineStateBridge.pushUpdate(name, appValue) }
    }

    private fun resolvePayload(payload: JsonObject, resolver: ExpressionResolver): JsonObject =
        resolvePayloadExpressions(payload) { name ->
            runCatching { resolver.getVariable(name)?.getValue() }.getOrNull()
                ?.let(::variableValueToAppValue)
                ?: EngineStateBridge.state.value[name]
        }
}

private val EXPR_BODY = Regex("@\\{([^{}]*)\\}")
private val IDENTIFIER = Regex("[A-Za-z_][A-Za-z0-9_]*(?:\\.[A-Za-z_][A-Za-z0-9_]*)*")

/**
 * DivKit hands the action's `payload` over verbatim, so `@{…}` inside it is never evaluated.
 * A card that filters by a typed value would otherwise query the literal `@{owner.scan_code}`.
 *
 * [lookup] resolves a variable name to its live value; a dotted path falls back to its longest
 * resolvable prefix so `owner.cart.total` finds the `owner.cart` dict.
 */
internal fun resolvePayloadExpressions(
    payload: JsonObject,
    lookup: (String) -> DivVariableValue?,
): JsonObject {
    val referenced = mutableSetOf<String>()
    forEachPayloadString(payload) { text ->
        for (expr in EXPR_BODY.findAll(text)) {
            IDENTIFIER.findAll(expr.groupValues[1]).forEach { referenced.add(it.value) }
        }
    }
    if (referenced.isEmpty()) return payload

    val variables = HashMap<String, DivVariableValue>()
    for (name in referenced) {
        var candidate: String? = name
        while (candidate != null) {
            val value = lookup(candidate)
            if (value != null) {
                variables[candidate] = value
                break
            }
            candidate = candidate.substringBeforeLast('.', "").ifEmpty { null }
        }
    }
    return resolveJsonExpressions(payload, variables, emptyMap()).jsonObject
}

private fun forEachPayloadString(element: JsonElement, visit: (String) -> Unit) {
    when (element) {
        is JsonPrimitive -> if (element.isString) visit(element.content)
        is JsonArray -> element.forEach { forEachPayloadString(it, visit) }
        is JsonObject -> element.values.forEach { forEachPayloadString(it, visit) }
        else -> Unit
    }
}
