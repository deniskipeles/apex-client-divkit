package engine.router

import engine.config.EngineConfig
import engine.db.EngineRegistry
import engine.db.OpResult
import engine.db.WorkspaceManager
import engine.icons.NativeIconCatalog
import engine.divkit.DivActionUrl
import engine.state.CardVariableSink
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import engine.state.WorkspaceVariableScope
import engine.tools.NativeToolsSuite.ToolExecutionOutcome
import engine.tools.WorkspacePermissionGate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.*

/**
 * Routes DivKit actions to the engine. Intercepts only the URL schemes this
 * engine owns; everything else falls through to DivKit's default handling.
 *
 * Schemes:
 *  - `local-db://op/<name>` → engine registry (database operations)
 *  - `hardware://<capability>` → host-provided capability handlers
 *  - `icons://native/<name>` → bundled native POS icon catalog (resolves to a `user.*` variable)
 *  - `date://<op>?…` → date arithmetic and the native picker (publishes `user.date_*`)
 *  - `workspace://clear_all` → nuclear workspace reset
 *  - `https://` → left to DivKit's built-in network action
 */
class EngineRouter(
    private val config: EngineConfig,
    private val workspaceManager: WorkspaceManager,
    private val registry: EngineRegistry,
    private val activeWorkspace: () -> String = { config.tenantId },
    private val hardwareDispatcher: (suspend (capability: String, url: String, payload: JsonObject?) -> Boolean)? = null,
    private val navigationDispatcher: ((url: String) -> Boolean)? = null,
    /**
     * The workspace's live Workspace Settings switches. Defaults to allow: a caller that has no
     * permissions to consult (a unit test, a headless dispatch) keeps the un-gated behaviour.
     */
    private val isToolAllowed: (workspaceId: String, toolOrCapability: String) -> Boolean = { _, _ -> true }
) {
    companion object {
        private const val OP_TIMEOUT_MS = 5_000L
    }

    sealed class ActionOutcome {
        object Handled : ActionOutcome()
        object Unhandled : ActionOutcome()

        /** The action's payload guard (`when`) was false, so nothing ran. */
        object Skipped : ActionOutcome()
        data class Error(val message: String) : ActionOutcome()
    }

    /**
     * Entry point invoked by the platform DivKit action handler adapter.
     * All engine work runs on Dispatchers.Default / IO inside the caller.
     *
     * A payload-level `when` is honoured here rather than in the card as DivKit's `is_enabled`:
     * DivKit checks that before it calls the handler, so it cannot see a value an earlier action
     * in the same chain produced. See [ActionGuard].
     */
    suspend fun handle(url: String, payload: JsonObject?): ActionOutcome {
        val body = if (payload == null) null else ActionGuard.gate(payload) ?: return ActionOutcome.Skipped
        return when {
            url.startsWith("div-action://") -> handleDivAction(url, body)
            url.startsWith("local-db://op/") -> handleLocalDb(url, body ?: JsonObject(emptyMap()))
            url.startsWith("hardware://") -> handleHardware(url, body)
            url.startsWith("tools://") -> handleTools(url, body ?: JsonObject(emptyMap()))
            url.startsWith("icons://") -> handleIcons(url, body)
            url.startsWith("date://") -> handleDate(url, body)
            url.startsWith("nav://") || url.startsWith("sheet://") -> handleNavigation(url)
            url == "workspace://clear_all" -> handleClearAll()
            else -> ActionOutcome.Unhandled
        }
    }

    /**
     * Delegates `nav://` / `sheet://` to the host navigation layer. The dispatcher returns
     * `true` when the URL was owned by the navigation layer — including the silent no-op case
     * where a card id does not resolve — and `false` to fall through.
     */
    private fun handleNavigation(url: String): ActionOutcome {
        val dispatcher = navigationDispatcher ?: return ActionOutcome.Unhandled
        return if (dispatcher.invoke(url)) ActionOutcome.Handled else ActionOutcome.Unhandled
    }

    private suspend fun handleDivAction(url: String, payload: JsonObject?): ActionOutcome {
        // `div-action://set_variable?name=…&value=…` is a card-local write. DivKit handles it for
        // its own views; a Compose block dispatches the same URL through this router, so it lands
        // in the card's controller through the sink.
        DivActionUrl.setVariable(url)?.let { (name, rawValue) ->
            // A literal write into a workspace-scoped name is a `MutableStateFlow` update, so it
            // is safe on the IO dispatcher the card dispatch runs on. DivKit's controller is
            // main-thread only, and it is the renderer that mirrors the bridge back into it.
            if (WorkspaceVariableScope.isValid(name) && !rawValue.contains("@{")) {
                EngineStateBridge.pushUpdate(name, DivVariableValue.Str(rawValue))
                return ActionOutcome.Handled
            }
            val written = withContext(Dispatchers.Main.immediate) {
                CardVariableSink.write(name, rawValue)
            }
            if (written) return ActionOutcome.Handled
        }
        val ws = activeWorkspace()
        DivActionUrl.params(url)["tool"]?.let { invoked ->
            val denied = denial(ws, invoked)
            if (denied != null) {
                emitError(denied, payload ?: JsonObject(emptyMap()))
                return ActionOutcome.Error(denied)
            }
        }
        val ctx = engine.tools.ToolContext(workspaceId = ws)
        val result = engine.tools.TerminalApp.router.handle(
            raw = url,
            provenanceType = engine.tools.Provenance.Publisher,
            ctx = ctx
        )
        return when (result) {
            is engine.tools.ToolResult.Success -> ActionOutcome.Handled
            is engine.tools.ToolResult.Unsupported -> {
                emitError("Unsupported tool: ${result.reason}", payload ?: JsonObject(emptyMap()))
                ActionOutcome.Error("Unsupported tool: ${result.reason}")
            }
            is engine.tools.ToolResult.PermissionDenied -> {
                emitError("Permission denied: ${result.permission}", payload ?: JsonObject(emptyMap()))
                ActionOutcome.Error("Permission denied: ${result.permission}")
            }
            is engine.tools.ToolResult.Failed -> {
                emitError("Tool failed: ${result.message}", payload ?: JsonObject(emptyMap()))
                ActionOutcome.Error("Tool failed: ${result.message}")
            }
            null -> ActionOutcome.Unhandled
        }
    }

    private suspend fun handleTools(url: String, payload: JsonObject): ActionOutcome {
        val ws = activeWorkspace()
        val rawTool = url.removePrefix("tools://").removePrefix("tool://")
            .substringBefore('?')
            .substringBefore('/')
        val optional = DivActionUrl.params(url)["optional"]?.equals("true", ignoreCase = true) == true ||
            payload["optional"]?.jsonPrimitive?.contentOrNull?.equals("true", ignoreCase = true) == true
        val denied = denial(ws, rawTool)
        if (denied != null && optional) {
            // Implicit feedback (the viewfinder's beep and click) must not stop the scan chain:
            // a denied action reports through `user.engine_error`, and the card stops there.
            return ActionOutcome.Handled
        }
        if (denied != null) {
            publishToolOutputs(deniedOutcome(rawTool, url, denied), payload)
            emitError(denied, payload)
            return ActionOutcome.Error(denied)
        }
        return try {
            val outcome = engine.tools.NativeToolsSuite.execute(url, payload, tenantId = ws)
            publishToolOutputs(outcome, payload)
            // A tool may complete without throwing yet report a domain failure
            // (FAILED/UNSUPPORTED/DENIED). Reporting Handled here made those look like
            // successes in the banner and left the operator without the reason.
            if (outcome.success) {
                clearError()
                ActionOutcome.Handled
            } else {
                emitError(outcome.summary, payload)
                ActionOutcome.Error(outcome.summary)
            }
        } catch (e: Exception) {
            val msg = e.message ?: "Tool execution failed"
            emitError(msg, payload)
            ActionOutcome.Error(msg)
        }
    }

    /**
     * Publishes a tool's result into the variables the card asked for.
     *
     * `payload.output` is also honoured inside `NativeToolsSuite`, but only for fields the
     * result carries: a scan that found nothing kept the previous code in `owner.scanned_code`,
     * so the lookup that follows opened the *previous* item. Writing every mapped field from
     * the result (an absent field clears its variable) keeps the card in step with the last
     * call, and routing through [CardVariableSink] reaches card-local names too.
     */
    private fun publishToolOutputs(outcome: ToolExecutionOutcome, payload: JsonObject) {
        val output = payload["output"]?.jsonObject
        // An explicit `output` map owns its targets: `?out=` also writes the tool's primary
        // result, and on a failed call that primary is the status ("NO_INPUT").
        val mapped = output?.values.orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
        outcome.outputVariables.forEach { (name, value) ->
            if (name !in mapped) CardVariableSink.write(name, value)
        }
        if (output == null) return
        val result = outcome.resultData as? JsonObject
        for ((column, varEl) in output) {
            val name = (varEl as? JsonPrimitive)?.contentOrNull ?: continue
            CardVariableSink.write(name, toDivValue(jsonPrimitiveValue(result?.get(column))))
        }
    }

    /** A JSON primitive as the Kotlin value [toDivValue] expects; a structured value stays text. */
    /**
     * The message a disabled switch produces, or `null` when the call may run.
     *
     * A gate that answered `null` for an alias would let `tools://tone/play` beep with the Beeper
     * switch off, which is exactly the report this exists for.
     */
    private fun denial(workspaceId: String, toolOrCapability: String): String? {
        val flag = WorkspacePermissionGate.flagFor(toolOrCapability) ?: return null
        if (isToolAllowed(workspaceId, toolOrCapability)) return null
        return "Permission denied: enable '${flag.label}' in Workspace Settings"
    }

    /** The result a denied call publishes, so a card's status readout says why it stopped. */
    private fun deniedOutcome(rawTool: String, url: String, message: String): ToolExecutionOutcome =
        engine.tools.NativeToolsSuite.deniedOutcome(
            rawTool = rawTool,
            operation = url.removePrefix("tools://").removePrefix("tool://")
                .substringBefore('?')
                .substringAfter('/', "default"),
            message = message,
        )

    private fun jsonPrimitiveValue(element: JsonElement?): Any? = when (element) {
        null, is JsonNull -> null
        is JsonPrimitive -> when {
            element.isString -> element.content
            element.booleanOrNull != null -> element.boolean
            element.longOrNull != null -> element.long
            element.doubleOrNull != null -> element.double
            else -> element.content
        }
        else -> element.toString()
    }

    private suspend fun handleLocalDb(url: String, payload: JsonObject): ActionOutcome {
        val opName = url.removePrefix("local-db://op/")
        val ws = activeWorkspace()

        return try {
            val result = withTimeout(OP_TIMEOUT_MS) {
                workspaceManager.useDatabase(ws) { db ->
                    registry.execute(opName, db, ws, payload)
                }
            }
            emitResult(result, payload)
            clearError()
            ActionOutcome.Handled
        } catch (e: Exception) {
            val msg = e.message ?: "Operation failed"
            emitError(msg, payload)
            ActionOutcome.Error(msg)
        }
    }

    private suspend fun handleHardware(url: String, payload: JsonObject?): ActionOutcome {
        val host = url.removePrefix("hardware://").substringBefore('/')
        if (host !in config.capabilities) {
            emitError("Capability not granted: $host", payload ?: JsonObject(emptyMap()))
            return ActionOutcome.Error("Capability not granted: $host")
        }
        if (hardwareDispatcher != null && hardwareDispatcher.invoke(host, url, payload)) {
            return ActionOutcome.Handled
        }
        // Host app registers capability handlers externally; returning Unhandled
        // lets the platform layer dispatch to them.
        return ActionOutcome.Unhandled
    }

    /**
     * Resolves an `icons://native/<name>` reference and publishes the canonical icon name
     * into a `user.*` variable so DivKit can bind it (e.g. to an `icon` property or a text
     * label). Unknown icons report an error rather than failing silently.
     */
    private fun handleIcons(url: String, payload: JsonObject?): ActionOutcome {
        val key = NativeIconCatalog.normalize(url)
        val icon = key?.let { NativeIconCatalog.find(it) }
        val body = payload ?: JsonObject(emptyMap())
        if (icon == null) {
            val message = "Unknown native icon: $url"
            emitError(message, body)
            return ActionOutcome.Error(message)
        }
        // Default target mirrors other schemes: `output` map, else the icon's own variable.
        val target = body["output"]?.jsonObject?.get("icon")?.jsonPrimitive?.contentOrNull
            ?: body["var"]?.jsonPrimitive?.contentOrNull
            ?: body["result_var"]?.jsonPrimitive?.contentOrNull
            ?: "user.icon_name"
        if (WorkspaceVariableScope.isValid(target)) {
            EngineStateBridge.pushUpdate(target, DivVariableValue.Str(icon.name))
        }
        EngineStateBridge.pushUpdate("user.icon_name", DivVariableValue.Str(icon.name))
        EngineStateBridge.pushUpdate("user.icon_material", DivVariableValue.Str(icon.material))
        EngineStateBridge.pushUpdate("user.icon_category", DivVariableValue.Str(icon.category.label))
        clearError()
        return ActionOutcome.Handled
    }

    /**
     * `date://<op>?…` — the date plane DivKit lacks.
     *
     * Outputs are published as `user.date_<key>` so a card can bind any of them, and the op's
     * primary result also lands in `out=` / `output.<key>` / `var` when the card names one.
     * `pick` suspends on [com.example.date.DatePickerHost], which the host mounts an overlay for.
     */
    private suspend fun handleDate(url: String, payload: JsonObject?): ActionOutcome {
        val body = payload ?: JsonObject(emptyMap())
        val operation = url.removePrefix("date://")
            .substringBefore('?')
            .trim('/')
            .substringBefore('/')
            .ifBlank { "now" }
        val options = linkedMapOf<String, String>()
        DivActionUrl.params(url).forEach { (key, value) -> options[key] = value }
        body["options"]?.jsonObject?.forEach { (key, value) ->
            (value as? JsonPrimitive)?.contentOrNull?.let { options[key] = it }
        }
        body.forEach { (key, value) ->
            if (value is JsonPrimitive) value.contentOrNull?.let { options[key] = it }
        }

        val result = if (operation.equals("pick", ignoreCase = true)) {
            pickDate(options)
        } else {
            engine.date.DateOps.run(operation, options)
        }

        val primaryKey = when (operation.lowercase()) {
            "parse" -> "epoch_ms"
            "diff" -> "diff"
            "compare" -> "relation"
            else -> "date"
        }
        val target = body["output"]?.jsonObject?.get(primaryKey)?.jsonPrimitive?.contentOrNull
            ?: options["out"]
            ?: body["var"]?.jsonPrimitive?.contentOrNull
            ?: body["result_var"]?.jsonPrimitive?.contentOrNull
        val primary = result.outputs[primaryKey]
        if (target != null && primary != null) {
            // Scoped names go straight to the bridge: `handle()` runs on Dispatchers.IO and the
            // bridge is a StateFlow, while DivKit's controller must be touched on the main thread.
            if (WorkspaceVariableScope.isValid(target)) {
                EngineStateBridge.pushUpdate(target, DivVariableValue.Str(primary.toString()))
            } else {
                CardVariableSink.write(target, primary.toString())
            }
        }
        result.outputs.forEach { (key, value) ->
            if (value == null) return@forEach
            val variable = "user.date_$key"
            if (!WorkspaceVariableScope.isValid(variable)) return@forEach
            EngineStateBridge.pushUpdate(variable, DivVariableValue.Str(value.toString()))
        }
        if (!result.ok) {
            val message = result.outputs["error"]?.toString() ?: "date operation $operation failed"
            emitError(message, body)
            return ActionOutcome.Error(message)
        }
        clearError()
        return ActionOutcome.Handled
    }

    private suspend fun pickDate(options: Map<String, String>): engine.date.DateOps.Result {
        val zone = com.example.date.DatePickerHost.zone()
        val mode = options["mode"] ?: "date"
        val picked = com.example.date.DatePickerHost.pick(
            com.example.date.DatePickerHost.Request(
                mode = mode,
                initialMillis = options["value"]?.let { engine.date.DateOps.parseValue(it, zone, options["input_format"]) },
                minMillis = options["min"]?.let { engine.date.DateOps.parseValue(it, zone, null) },
                maxMillis = options["max"]?.let { engine.date.DateOps.parseValue(it, zone, null) }
            )
        )
        if (picked == null || picked.cancelled) {
            return engine.date.DateOps.Result(
                "CANCELLED",
                mapOf("status" to "CANCELLED", "error" to "date picker cancelled")
            )
        }
        val pattern = options["format"] ?: engine.date.DateOps.defaultFormat(mode)
        val at = java.time.Instant.ofEpochMilli(picked.epochMillis).atZone(zone)
        return engine.date.DateOps.Result(
            "PICKED",
            mapOf(
                "date" to engine.date.DateOps.formatAt(at, pattern),
                "iso" to at.toInstant().toString(),
                "epoch_ms" to picked.epochMillis,
                "status" to "PICKED"
            )
        )
    }

    private suspend fun handleClearAll(): ActionOutcome {
        val workspace = activeWorkspace()
        // Realtime channels outlive a card, so clearing the workspace has to close them too.
        engine.tools.NativeToolsSuite.realtimeTool.disconnectWorkspace(workspace)
        workspaceManager.deleteWorkspace(workspace)
        EngineStateBridge.clear()
        return ActionOutcome.Handled
    }

    private fun emitResult(result: OpResult, payload: JsonObject) {
        val output = payload["output"]?.jsonObject
        when (result) {
            is OpResult.Rows -> {
                // Also support `json_list_var` or `output.*` mapping for DivKit json_list block
                val jsonArrayStr = buildJsonArray {
                    result.rows.forEach { row ->
                        addJsonObject {
                            row.forEach { (k, v) ->
                                when (v) {
                                    null -> put(k, JsonNull)
                                    is Long -> put(k, v)
                                    is Int -> put(k, v)
                                    is Double -> put(k, v)
                                    is Boolean -> put(k, v)
                                    else -> put(k, v.toString())
                                }
                            }
                        }
                    }
                }.toString()
                payload["json_list_var"]?.jsonPrimitive?.contentOrNull?.let { listVar ->
                    requireVar(listVar)
                    EngineStateBridge.pushUpdate(listVar, DivVariableValue.Str(jsonArrayStr))
                }
                if (output != null) {
                    for ((column, varEl) in output) {
                        val varName = varEl.jsonPrimitive.contentOrNull ?: continue
                        requireVar(varName)
                        if (column == "_count") {
                            EngineStateBridge.pushUpdate(varName, DivVariableValue.IntVal(result.rows.size.toLong()))
                            continue
                        }
                        if (column == "*" || column == "_json") {
                            EngineStateBridge.pushUpdate(varName, DivVariableValue.Str(jsonArrayStr))
                        } else {
                            val values = result.rows.map { row ->
                                val v = row[column]
                                DivVariableValue.Str(v?.toString() ?: "")
                            }
                            EngineStateBridge.pushUpdate(varName, DivVariableValue.ArrayVal(values))
                        }
                    }
                }
            }
            is OpResult.Row -> {
                rowOutputValues(result.row, output).forEach { (varName, value) ->
                    requireVar(varName)
                    EngineStateBridge.pushUpdate(varName, value)
                }
            }
            is OpResult.RowId -> output?.get("id")?.jsonPrimitive?.contentOrNull?.let { v ->
                requireVar(v)
                EngineStateBridge.pushUpdate(v, DivVariableValue.Str(result.id))
            }
            is OpResult.Count -> output?.get("count")?.jsonPrimitive?.contentOrNull?.let { v ->
                requireVar(v)
                EngineStateBridge.pushUpdate(v, DivVariableValue.IntVal(result.n))
            }
            is OpResult.Scalar -> output?.get("value")?.jsonPrimitive?.contentOrNull?.let { v ->
                requireVar(v)
                EngineStateBridge.pushUpdate(v, toDivValue(result.value))
            }
            is OpResult.SchemaImported -> output?.get("collections")?.jsonPrimitive?.contentOrNull?.let { v ->
                requireVar(v)
                EngineStateBridge.pushUpdate(v, DivVariableValue.IntVal(result.collectionsCount.toLong()))
            }
            OpResult.Empty -> Unit
        }
    }

    /** A successful action clears the last failure so cards never show a stale error banner. */
    private fun clearError() {
        EngineStateBridge.pushUpdate("user.engine_error", DivVariableValue.Str(""))
    }

    private fun emitError(message: String, payload: JsonObject) {
        EngineStateBridge.pushUpdate("user.engine_error", DivVariableValue.Str(message))
        payload["error_variable"]?.jsonPrimitive?.contentOrNull?.let { v ->
            if (WorkspaceVariableScope.isValid(v)) {
                EngineStateBridge.pushUpdate(v, DivVariableValue.Str(message))
            }
        }
    }

    private fun requireVar(name: String) {
        WorkspaceVariableScope.requireValid(name)
    }

}

/**
 * Resolves an `output` map against a write result.
 *
 * A column the row does not carry is skipped rather than published as `""`: write results
 * are partial projections, so blanking on absence wiped state the write never touched (a
 * kiosk `append_child` result carries the totals but not the order `status`, which hid
 * every state-gated control). Failures still clear a field by returning it explicitly.
 */
internal fun rowOutputValues(
    row: Map<String, Any?>?,
    output: JsonObject?
): Map<String, DivVariableValue> {
    if (output == null) return emptyMap()
    val values = LinkedHashMap<String, DivVariableValue>()
    for ((column, varEl) in output) {
        val varName = varEl.jsonPrimitive.contentOrNull ?: continue
        if (row == null || !row.containsKey(column)) continue
        values[varName] = toDivValue(row[column])
    }
    return values
}

internal fun toDivValue(v: Any?): DivVariableValue = when (v) {
    null -> DivVariableValue.Str("")
    is Boolean -> DivVariableValue.Bool(v)
    is Int -> DivVariableValue.IntVal(v.toLong())
    is Long -> DivVariableValue.IntVal(v)
    is Double -> DivVariableValue.DoubleVal(v)
    // Tool results carry lists (missing chunk indexes, chunk sets). Publishing them as
    // `Str("[00, 01]")` broke `len()` and every list expression the cards use.
    is List<*> -> DivVariableValue.ArrayVal(v.map { toDivValue(it) })
    else -> DivVariableValue.Str(v.toString())
}
