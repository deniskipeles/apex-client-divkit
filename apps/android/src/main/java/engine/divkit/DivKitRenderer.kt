package engine.divkit

import android.content.Context
import android.view.ContextThemeWrapper
import androidx.core.view.doOnNextLayout
import androidx.lifecycle.LifecycleOwner
import com.yandex.div.DivDataTag
import com.yandex.div.core.annotations.ExperimentalApi
import com.yandex.div.core.Div2Context
import com.yandex.div.core.DivConfiguration
import com.yandex.div.core.expression.variables.DivVariableController
import com.yandex.div.core.view2.Div2View
import com.yandex.div.data.Variable
import com.yandex.div.serialization.DivKitJsonParser
import com.yandex.divkit.multiplatform.evalExpr
import engine.state.CardVariableSink
import engine.state.CardVariables
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import engine.state.WorkspaceVariableScope
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean

/**
 * One DivKit render tree for one card.
 *
 * The card is a DivKit document, so rendering is DivKit's job: [DivKitJsonParser] builds the
 * model and [Div2View] draws it. This class owns the parts a document cannot express — the
 * variable bridge into [EngineStateBridge], the app's URL schemes, and the `custom` blocks
 * DivKit has no primitive for.
 */
@OptIn(ExperimentalApi::class)
class DivKitRenderer(
    context: Context,
    lifecycleOwner: LifecycleOwner,
    /**
     * The controller of the card this document is nested in. A `custom` block renders card JSON
     * in a second `Div2View`; without the parent's controller that view knows none of the card's
     * variables, so every `@{pos_view}` in it resolves to nothing.
     */
    sharedController: DivVariableController? = null,
    dispatch: suspend (url: String, payload: String?) -> Unit,
) {
    private val parser = DivKitJsonParser.Builder().build()
    private val tag = DivDataTag(TAG)
    private val actionHandler = EngineDivActionHandler(dispatch) {
        pushVariables(EngineStateBridge.state.value)
    }
    private val customBlocks = EngineCustomBlockAdapter(actionHandler::dispatchAndSync) { controller }
    private val controller: DivVariableController

    val view: Div2View

    /** Declared variables, so an expression can be evaluated against the card's own state. */
    private val declared = mutableMapOf<String, Variable>()

    /**
     * A nested page shares its card's controller, so only the root renderer may register the
     * process-wide sink: a nested one used to overwrite it and then null it on release, leaving
     * the still-active card unable to write its own variables.
     */
    private val ownsCardSink = sharedController == null

    private val cardRawWriter: (String, String) -> Boolean = { name, raw -> writeCardVariable(name, raw) }
    private val cardValueWriter: (String, DivVariableValue) -> Boolean = { name, value ->
        writeCardValue(name, value)
    }

    init {
        val variables = sharedController ?: DivVariableController()
        val configuration = DivConfiguration.Builder(CoilDivImageLoader(context))
            .divVariableController(variables)
            .actionHandler(actionHandler)
            .divCustomContainerViewAdapter(customBlocks)
            .build()
        val div2Context = Div2Context(
            // A card authors its own colours, but DivKit's defaults (input text, hints, dividers)
            // come from the host theme. Inheriting `Theme.DeviceDefault` made them follow the
            // system dark mode, so the base is pinned to a light framework theme.
            ContextThemeWrapper(context, android.R.style.Theme_DeviceDefault_Light_NoActionBar),
            configuration,
            lifecycleOwner = lifecycleOwner,
        )
        view = Div2View(div2Context)
        controller = div2Context.divVariableController
        actionHandler.controller = controller
        actionHandler.cardVariableWriter = cardRawWriter
        if (ownsCardSink) {
            CardVariableSink.rawWriter = cardRawWriter
            CardVariableSink.valueWriter = cardValueWriter
        }
    }

    /**
     * Applies a card-local write: `div-action://set_variable?name=…` and a tool's `?out=` both
     * land here. The value may be an `@{…}` expression, which is evaluated against the live
     * controller — the URL form has no typed half, so DivKit never evaluates it itself.
     */
    fun writeCardVariable(name: String, rawValue: String): Boolean {
        if (!controller.isDeclared(name)) return false
        val raw = runCatching { evalExpr(rawValue, currentVariables(), emptyMap()) }.getOrNull() ?: return false
        return writeCardValue(name, DivVariableValue.Str(raw))
    }

    /**
     * Applies an already-evaluated value; the variable's declared type does the coercion.
     *
     * A workspace-scoped name is mirrored into [EngineStateBridge] as well: the card declared it,
     * so it lives in the bridge too, and `pushVariables(EngineStateBridge.state.value)` runs after
     * every action — without the mirror it wrote the old value straight back over this one (the
     * picked date reverted to `""` on the next sync).
     */
    fun writeCardValue(name: String, value: DivVariableValue): Boolean {
        val target = controller.get(name) ?: return false
        runCatching { applyVariableUpdate(target, value.toDivVariable(name)) }
        controller.get(name)?.let { live ->
            declared[name] = live
            val appValue = variableValueToAppValue(live.getValue())
            CardVariables.put(name, appValue)
            if (WorkspaceVariableScope.isValid(name)) {
                EngineStateBridge.pushUpdate(name, appValue)
            }
        }
        return true
    }

    private fun currentVariables(): Map<String, DivVariableValue> =
        declared.mapValues { variableValueToAppValue(it.value.getValue()) } + EngineStateBridge.state.value

    /**
     * Renders [json], which is either the `{"card": …}` envelope the workspace bundles ship or a
     * bare DivKit document. A document DivKit cannot parse leaves the previous one on screen:
     * blanking a working card because a new payload is malformed hides the real failure.
     */
    fun setCardJson(json: String, onReady: (() -> Unit)? = null) {
        val card = DivDocument.parseCard(json) ?: return
        setDocument(card, onReady)
    }

    /**
     * Renders an already-built DivKit document.
     *
     * [onReady] fires once the view has been laid out with the new document, which is what lets a
     * host keep the outgoing card on screen until the incoming one can actually draw. Without it
     * the new `Div2View` is composed empty for a frame and the canvas behind it shows through.
     */
    fun setDocument(document: JSONObject, onReady: (() -> Unit)? = null) {
        // Nested hosts (`NestedDivDocument` for `sdui_nav` pages, `json_list` row cards, sheet
        // bodies) build their document after the card was normalized, so the shim has to run
        // again here or a block inside them never sees its own `actions`.
        val card = DivDocument.normalizeDocument(document)
        val seeds = mutableMapOf<String, DivVariableValue>()
        val mirrored = mutableMapOf<String, DivVariableValue>()
        adoptVariables(card, seeds, mirrored)
        if (mirrored.isNotEmpty()) CardVariables.putAll(mirrored)
        if (seeds.isNotEmpty()) {
            EngineStateBridge.pushBatch(seeds.filterKeys(WorkspaceVariableScope::isValid))
        }
        val data = runCatching { parser.deserializeData(card) }.getOrNull() ?: return
        pushVariables(EngineStateBridge.state.value)
        view.setData(data, tag)
        if (onReady != null) notifyWhenLaidOut(onReady)
    }

    /** Runs [callback] once the view has been laid out with the document just applied. */
    private fun notifyWhenLaidOut(callback: () -> Unit) {
        val fired = AtomicBoolean(false)
        val once = { if (fired.compareAndSet(false, true)) callback() }
        // `setData` normally invalidates the view, but a request of our own guarantees the pass
        // the callback waits for.
        view.requestLayout()
        view.doOnNextLayout { once() }
    }

    /**
     * Moves the card's `variables` into the controller.
     *
     * DivKit resolves `@{…}` against the card's own declarations, which shadow the controller the
     * app pushes state into — so a card would keep rendering its authoring defaults. Declaring the
     * same names on the controller instead lets [pushVariables] drive them at runtime.
     */
    private fun adoptVariables(
        node: JSONObject,
        seeds: MutableMap<String, DivVariableValue>,
        mirrored: MutableMap<String, DivVariableValue>,
    ) {
        (node.remove("variables") as? JSONArray)?.let { entries ->
            for (index in 0 until entries.length()) {
                val entry = entries.optJSONObject(index) ?: continue
                val name = entry.optString("name").takeIf { it.isNotEmpty() } ?: continue
                val variable = declaredVariable(name, entry.optString("type"), entry.opt("value")) ?: continue
                if (controller.isDeclared(name)) {
                    // `json_list` row variables (`<list>_0_*`) are re-declared by every render of a
                    // new row set. Skipping them left a filtered list showing the old rows'
                    // values, so an undeclared-in-state name is updated in place instead.
                    if (!EngineStateBridge.state.value.containsKey(name)) {
                        controller.get(name)?.let { current ->
                            runCatching { applyVariableUpdate(current, variable) }
                        }
                    }
                } else {
                    if (!EngineStateBridge.state.value.containsKey(name)) {
                        seeds[name] = variableValueToAppValue(variable.getValue())
                    }
                    runCatching { controller.declare(variable) }
                }
                controller.get(name)?.let { live ->
                    declared[name] = live
                    mirrored[name] = variableValueToAppValue(live.getValue())
                }
            }
        }
        node.optJSONArray("states")?.let { states ->
            for (index in 0 until states.length()) {
                states.optJSONObject(index)?.optJSONObject("div")?.let { adoptVariables(it, seeds, mirrored) }
            }
        }
        node.optJSONArray("items")?.let { items ->
            for (index in 0 until items.length()) {
                items.optJSONObject(index)?.let { adoptVariables(it, seeds, mirrored) }
            }
        }
    }

    private fun declaredVariable(name: String, type: String, value: Any?): Variable? = when (type) {
        "integer" -> Variable.IntegerVariable(name, (value as? Number)?.toLong() ?: 0L)
        "number" -> Variable.DoubleVariable(name, (value as? Number)?.toDouble() ?: 0.0)
        "boolean" -> Variable.BooleanVariable(name, value as? Boolean ?: false)
        "array" -> Variable.ArrayVariable(name, value as? JSONArray ?: JSONArray())
        "dict" -> Variable.DictVariable(name, value as? JSONObject ?: JSONObject())
        else -> Variable.StringVariable(name, value?.toString() ?: "")
    }

    /**
     * Mirrors the app's variables into DivKit's controller, which is what evaluates `@{…}`.
     *
     * A card declares its variables itself, so DivKit already owns a mutable variable per name;
     * `setValue` notifies the nodes bound to it. Only names the card did not declare are created
     * here (a pushed card may reference a variable its own document never lists).
     */
    fun pushVariables(state: Map<String, DivVariableValue>) {
        val mirrored = CardVariables.snapshot()
        val changed = mutableMapOf<String, DivVariableValue>()
        for ((name, value) in state) {
            val next = value.toDivVariable(name) ?: continue
            runCatching {
                val current = if (controller.isDeclared(name)) controller.get(name) else null
                if (current == null) controller.declare(next) else applyVariableUpdate(current, next)
            }
            declared[name] = next
            // Blocks already collect `EngineStateBridge` directly; mirroring an unchanged value
            // only re-emits the state flow and rebuilds every list row bound to it.
            if (mirrored[name] != value) changed[name] = value
        }
        if (changed.isNotEmpty()) CardVariables.putAll(changed)
    }

    fun release() {
        if (ownsCardSink && CardVariableSink.rawWriter === cardRawWriter) {
            CardVariableSink.rawWriter = null
            CardVariableSink.valueWriter = null
        }
        actionHandler.release()
        view.cleanup()
    }

    private companion object {
        const val TAG = "apex-card"
    }
}

/**
 * Applies one pushed value to a variable the card already declared.
 *
 * DivKit refuses [Variable.setValue] across types, and the engine pushes the *natural* type for an
 * op — `IntVal` for a row count, a JSON string for `json_list_var` — while the card may declare
 * another (`number`, `array`). [Variable.set] parses into the declared type, so a cross-type
 * update is routed through it instead of being dropped and leaving the card on its seed value.
 */
internal fun applyVariableUpdate(current: Variable, next: Variable) {
    val value = next.getValue()
    if (current.javaClass == next.javaClass) {
        if (!sameValue(current.getValue(), value)) current.setValue(next)
        return
    }
    current.set(value?.toString() ?: "")
}

private fun sameValue(a: Any?, b: Any?): Boolean = when {
    a == null || b == null -> a == b
    a is JSONArray || a is JSONObject -> a.toString() == b.toString()
    else -> a == b
}

/** Translates the app's platform-neutral values into DivKit's variable model. */
internal fun DivVariableValue.toDivVariable(name: String): Variable = when (this) {
    is DivVariableValue.Str -> Variable.StringVariable(name, value)
    is DivVariableValue.IntVal -> Variable.IntegerVariable(name, value)
    is DivVariableValue.DoubleVal -> Variable.DoubleVariable(name, value)
    is DivVariableValue.Bool -> Variable.BooleanVariable(name, value)
    is DivVariableValue.ArrayVal -> Variable.ArrayVariable(name, values.toJsonArray())
    is DivVariableValue.DictVal -> Variable.DictVariable(name, values.toJsonObject())
}

internal fun DivVariableValue.toJsonValue(): Any = when (this) {
    is DivVariableValue.Str -> value
    is DivVariableValue.IntVal -> value
    is DivVariableValue.DoubleVal -> value
    is DivVariableValue.Bool -> value
    is DivVariableValue.ArrayVal -> values.toJsonArray()
    is DivVariableValue.DictVal -> values.toJsonObject()
}

private fun List<DivVariableValue>.toJsonArray(): JSONArray =
    JSONArray().also { array -> forEach { array.put(it.toJsonValue()) } }

private fun Map<String, DivVariableValue>.toJsonObject(): JSONObject =
    JSONObject().also { obj -> forEach { (key, value) -> obj.put(key, value.toJsonValue()) } }

/** Reads a variable back out of DivKit's controller, which stores `org.json` for composites. */
internal fun variableValueToAppValue(value: Any?): DivVariableValue = when (value) {
    null -> DivVariableValue.Str("")
    is String -> DivVariableValue.Str(value)
    is Boolean -> DivVariableValue.Bool(value)
    is Int -> DivVariableValue.IntVal(value.toLong())
    is Long -> DivVariableValue.IntVal(value)
    is Double -> DivVariableValue.DoubleVal(value)
    is Float -> DivVariableValue.DoubleVal(value.toDouble())
    is JSONArray -> DivVariableValue.ArrayVal((0 until value.length()).map { variableValueToAppValue(value.opt(it)) })
    is JSONObject -> DivVariableValue.DictVal(
        value.keys().asSequence().associateWith { variableValueToAppValue(value.opt(it)) }
    )
    is List<*> -> DivVariableValue.ArrayVal(value.map { variableValueToAppValue(it) })
    is Map<*, *> -> DivVariableValue.DictVal(
        value.entries.associate { it.key.toString() to variableValueToAppValue(it.value) }
    )
    else -> DivVariableValue.Str(value.toString())
}
