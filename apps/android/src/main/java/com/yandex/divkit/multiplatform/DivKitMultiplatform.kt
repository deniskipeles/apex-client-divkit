package com.yandex.divkit.multiplatform

import android.content.Context
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LocalLifecycleOwner
import engine.divkit.DivKitRenderer
import org.json.JSONArray
import org.json.JSONObject
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import engine.ui.SduiLayoutBlocks
import engine.ui.flag
import engine.ui.items
import engine.ui.number
import engine.ui.text
import androidx.compose.ui.unit.sp
import engine.icons.NativeIconCatalog
import engine.icons.NativeIconVectors
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import engine.state.WorkspaceVariableScope
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.coroutines.launch
import kotlinx.serialization.json.*

class DivKitDependencies(val context: Context?)

class DivKitEnvironment private constructor(val dependencies: DivKitDependencies) {
    class Builder(private val baseContext: Context) {
        fun build(): DivKitEnvironment = DivKitEnvironment(DivKitDependencies(baseContext))
    }
}

private val LocalDivKitDependencies = staticCompositionLocalOf<DivKitDependencies?> { null }

private fun divValueFromJson(element: JsonElement): DivVariableValue = when (element) {
    is JsonPrimitive -> when {
        element.booleanOrNull != null -> DivVariableValue.Bool(element.boolean)
        element.longOrNull != null -> DivVariableValue.IntVal(element.long)
        element.doubleOrNull != null -> DivVariableValue.DoubleVal(element.double)
        else -> DivVariableValue.Str(element.content)
    }
    is JsonArray -> DivVariableValue.ArrayVal(element.map { divValueFromJson(it) })
    is JsonObject -> DivVariableValue.DictVal(element.mapValues { divValueFromJson(it.value) })
    else -> DivVariableValue.Str(element.toString())
}

@Composable
fun DivKit(
    dependencies: DivKitDependencies,
    content: @Composable () -> Unit
) {
    CompositionLocalProvider(LocalDivKitDependencies provides dependencies) {
        content()
    }
}

/**
 * Renders a workspace card.
 *
 * The card is a DivKit document, so DivKit draws it: [engine.divkit.DivKitRenderer] owns the
 * view, the variable controller and the custom blocks. This composable only keeps the
 * `AndroidView` in step with the app's state.
 */
@Composable
fun DivView(
    cardId: String,
    jsonData: String,
    modifier: Modifier = Modifier,
    onAction: suspend (url: String, payload: String?) -> Unit = { _, _ -> }
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val isDark = MaterialTheme.colorScheme.background.luminance() < 0.5f
    val action = rememberUpdatedState(onAction)

    val parsed = remember(jsonData) { runCatching { JSONObject(jsonData) }.getOrNull() }
    LaunchedEffect(parsed) { parsed?.let(::seedCardVariables) }

    val renderer = remember(cardId) {
        DivKitRenderer(context, lifecycleOwner) { url, payload ->
            action.value(url, payload)
        }
    }
    DisposableEffect(renderer) { onDispose { renderer.release() } }

    if (parsed == null) {
        DivJsonError(modifier)
        return
    }

    val bridgeState by EngineStateBridge.state.collectAsState()
    AndroidView(
        factory = { renderer.view },
        modifier = modifier
            .fillMaxWidth()
            .testTag("divkit_root_$cardId")
    )
    LaunchedEffect(jsonData, isDark) { renderer.setCardJson(jsonData, isDark) }
    LaunchedEffect(bridgeState) { renderer.pushVariables(bridgeState) }
}

/**
 * Seeds the variables a card declares into [EngineStateBridge].
 *
 * DivKit declares them for rendering, but tools and the Compose blocks read the bridge, so a
 * card-declared default has to exist there too. Workspace-scoped names win: a card may not
 * invent a variable the workspace does not own.
 */
private fun seedCardVariables(root: JSONObject) {
    val card = root.optJSONObject("card") ?: root
    val variables = card.optJSONArray("variables") ?: return
    val current = EngineStateBridge.state.value
    val batch = mutableMapOf<String, DivVariableValue>()
    for (index in 0 until variables.length()) {
        val declaration = variables.optJSONObject(index) ?: continue
        val name = declaration.optString("name")
        if (name.isBlank() || !WorkspaceVariableScope.isValid(name) || name in current) continue
        batch[name] = declaration.opt("value").toAppValue(declaration.optString("type", "string"))
    }
    if (batch.isNotEmpty()) EngineStateBridge.pushBatch(batch)
}

private fun Any?.toAppValue(type: String): DivVariableValue = when (type) {
    "integer" -> DivVariableValue.IntVal((this as? Number)?.toLong() ?: 0L)
    "number" -> DivVariableValue.DoubleVal((this as? Number)?.toDouble() ?: 0.0)
    "boolean" -> DivVariableValue.Bool(this as? Boolean ?: false)
    "array" -> DivVariableValue.ArrayVal(
        (this as? JSONArray)?.let { array -> (0 until array.length()).map { array.opt(it).toAppValue("") } }
            ?: emptyList()
    )
    "dict", "object" -> DivVariableValue.DictVal(
        (this as? JSONObject)?.let { obj ->
            obj.keys().asSequence().associateWith { obj.opt(it).toAppValue("") }
        } ?: emptyMap()
    )
    else -> when (this) {
        is JSONObject -> DivVariableValue.DictVal(keys().asSequence().associateWith { opt(it).toAppValue("") })
        is JSONArray -> DivVariableValue.ArrayVal((0 until length()).map { opt(it).toAppValue("") })
        JSONObject.NULL, null -> DivVariableValue.Str("")
        else -> DivVariableValue.Str(toString())
    }
}

@Composable
private fun DivJsonError(modifier: Modifier) {
    Surface(
        color = MaterialTheme.colorScheme.errorContainer,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.error),
        modifier = modifier.fillMaxWidth().padding(8.dp)
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Text(
                "DivKit JSON Parse Error",
                color = MaterialTheme.colorScheme.onErrorContainer,
                fontWeight = FontWeight.Bold,
                fontSize = 15.sp
            )
            Spacer(Modifier.height(4.dp))
            Text(
                "Ensure the SDUI payload is valid JSON.",
                color = MaterialTheme.colorScheme.onErrorContainer,
                fontSize = 13.sp
            )
        }
    }
}

private fun handleDivSetVariable(url: String) {
    val query = url.substringAfter("?", "")
    val params = query.split("&").mapNotNull { part ->
        val idx = part.indexOf("=")
        if (idx > 0) part.substring(0, idx) to java.net.URLDecoder.decode(part.substring(idx + 1), "UTF-8")
        else null
    }.toMap()
    val name = params["name"] ?: return
    val value = params["value"] ?: ""
    // Only card-declared variables are writable: the workspace owns the vocabulary.
    if (name.contains('.')) {
        EngineStateBridge.pushUpdate(name, DivVariableValue.Str(value))
    }
}

/** True for `#00000000`-style fills, which paint nothing and must not set the surface tone. */
internal fun isTransparentFill(hex: String): Boolean {
    val clean = hex.trim().removePrefix("#")
    return clean.length == 8 && clean.startsWith("00")
}

internal fun adaptSurfaceColorForTheme(hexStr: String, isDark: Boolean): Color {
    if (isDark) return parseHexColor(hexStr)
    return when (hexStr.trim().uppercase()) {
        "#1E293B", "#152033", "#111C2E", "#0F2744", "#111827", "#1F2937", "#1C1917" -> Color(0xFFFFFFFF)
        "#0F172A", "#0B1120", "#071221", "#0B1220", "#0D0D0D", "#0C1F14", "#0A1A0F",
        "#071B10", "#1A1200", "#0D0900", "#0C2B3A", "#1E1B4B", "#142834", "#1E1B2E",
        "#0F291E", "#0B1F2A", "#2A1A2E", "#1A0A0A" -> Color(0xFFF8FAFC)
        // Tool cards paint their data panels this slate. Leaving it dark while
        // adaptTextColorForTheme maps the captions to light-theme greys renders
        // #475569 on #334155 (~1.5:1) - effectively invisible.
        "#334155", "#16233A", "#0C1F3A" -> Color(0xFFF1F5F9)
        else -> parseHexColor(hexStr)
    }
}

internal fun adaptBorderColorForTheme(hexStr: String, isDark: Boolean): Color {
    if (isDark) return parseHexColor(hexStr)
    return when (hexStr.trim().uppercase()) {
        "#334155", "#1E293B" -> Color(0xFFCBD5E1)
        "#38BDF8" -> Color(0xFF93C5FD)
        else -> parseHexColor(hexStr)
    }
}

internal fun adaptTextColorForTheme(hexStr: String, isDark: Boolean, surfaceHex: String? = null): Color {
    val declared = parseHexColor(hexStr)
    if (!isDark && surfaceHex != null && adaptSurfaceColorForTheme(surfaceHex, false).luminance() < 0.5f) {
        // The panel keeps its dark fill in light theme (e.g. the Kiosk catalog rows), so flipping a
        // light caption to ink paints dark-on-dark. Keep light captions light and lift the greys.
        return when (hexStr.trim().uppercase()) {
            "#64748B", "#94A3B8", "#475569" -> Color(0xFFCBD5E1)
            else -> if (declared.luminance() < 0.35f) Color(0xFFF8FAFC) else declared
        }
    }
    if (isDark) {
        // #64748B is only ever a caption on a slate surface, where it is 3:1.
        return when (hexStr.trim().uppercase()) {
            "#64748B", "#94A3B8" -> Color(0xFFCBD5E1)
            else -> parseHexColor(hexStr)
        }
    }
    val mapped = when (hexStr.trim().uppercase()) {
        "#F8FAFC", "#E2E8F0", "#FFFFFF" -> Color(0xFF0F172A)
        "#94A3B8", "#CBD5E1", "#64748B" -> Color(0xFF475569)
        "#38BDF8" -> Color(0xFF1D4ED8)
        "#0284C7" -> Color(0xFF0369A1)
        "#34D399" -> Color(0xFF047857)
        "#10B981" -> Color(0xFF047857)
        "#FBBF24" -> Color(0xFFB45309)
        "#F87171", "#FCA5A5" -> Color(0xFFB91C1C)
        else -> null
    }
    if (mapped != null) return mapped
    // Pastel accents (#C4B5FD totals, #67E8F9 telemetry) are authored for a dark panel. On a light
    // surface they wash out to ~1.5:1, so keep the hue and drop the tone instead.
    return if (declared.luminance() > 0.5f) {
        Color(declared.red * 0.25f, declared.green * 0.25f, declared.blue * 0.25f)
    } else {
        declared
    }
}

internal fun adaptButtonBgForTheme(hexStr: String, isDark: Boolean): Color {
    if (isDark) return parseHexColor(hexStr)
    return when (hexStr.trim().uppercase()) {
        "#334155", "#1E293B" -> Color(0xFFF1F5F9)
        "#3F1D24" -> Color(0xFFFEE2E2)
        // Mid-tone brand fills only reach ~3.2-4.2:1 against a white label. The light theme drops
        // each one a step darker so the same white label clears 4.5:1.
        "#0EA5E9" -> Color(0xFF1D4ED8)
        "#0284C7" -> Color(0xFF0369A1)
        "#0891B2" -> Color(0xFF0E7490)
        "#0D9488" -> Color(0xFF0F766E)
        "#059669" -> Color(0xFF047857)
        "#D97706" -> Color(0xFFB45309)
        "#8B5CF6" -> Color(0xFF6D28D9)
        "#DB2777" -> Color(0xFFBE123C)
        else -> parseHexColor(hexStr)
    }
}

internal fun adaptButtonTextForTheme(textHex: String, bgHex: String, isDark: Boolean): Color {
    if (isDark) return parseHexColor(textHex)
    val upperBg = bgHex.trim().uppercase()
    if (upperBg in setOf("#334155", "#1E293B")) {
        return when (textHex.trim().uppercase()) {
            "#38BDF8" -> Color(0xFF1D4ED8)
            "#A78BFA" -> Color(0xFF6D28D9)
            "#34D399" -> Color(0xFF047857)
            else -> Color(0xFF0F172A)
        }
    }
    if (upperBg == "#3F1D24") return Color(0xFFB91C1C)
    if (upperBg == "#0EA5E9") return Color(0xFFFFFFFF)
    return parseHexColor(textHex)
}

internal fun resolveVariable(variables: Map<String, DivVariableValue>, name: String): DivVariableValue? {
    variables[name]?.let { return it }
    var dot = name.lastIndexOf('.')
    while (dot > 0) {
        val base = variables[name.substring(0, dot)]
        if (base is DivVariableValue.DictVal) {
            var value: DivVariableValue? = base
            for (part in name.substring(dot + 1).split('.')) {
                value = (value as? DivVariableValue.DictVal)?.values?.get(part)
            }
            return value
        }
        dot = name.lastIndexOf('.', dot - 1)
    }
    return null
}

internal fun parseJsonListVariable(valObj: DivVariableValue?): List<Map<String, Any?>> {
    if (valObj == null) return emptyList()
    return when (valObj) {
        is DivVariableValue.Str -> {
            val raw = valObj.value.trim()
            if (!raw.startsWith("[")) return emptyList()
            try {
                val arr = Json.parseToJsonElement(raw).jsonArray
                arr.mapNotNull { el ->
                    (el as? JsonObject)?.mapValues { (_, v) ->
                        when (v) {
                            is JsonNull -> null
                            is JsonPrimitive -> v.content
                            else -> v.toString()
                        }
                    }
                }
            } catch (_: Exception) {
                emptyList()
            }
        }
        is DivVariableValue.ArrayVal -> {
            valObj.values.mapIndexed { idx, v ->
                mapOf("index" to idx, "value" to v.asDisplayString(), "title" to v.asDisplayString())
            }
        }
        else -> emptyList()
    }
}

/** DivKit width/height sizing: `fixed` sets the box, `match_parent` fills, `wrap_content` hugs content. */
internal fun extractActions(node: JsonObject): List<JsonObject> {
    val list = mutableListOf<JsonObject>()
    node["action"]?.jsonObject?.let { list.add(it) }
    node["actions"]?.jsonArray?.forEach { el ->
        (el as? JsonObject)?.let { list.add(it) }
    }
    return list
}

/**
 * Actions held by a Compose block prop.
 *
 * A block prop carries them in either shape: the node wrapper the kit emits for `primary` /
 * `dismiss` (`{actions: [...]}`) or the action itself (`{url, payload}`), which is what
 * `custom_props.action` and the generators' button shorthand use. Reading only the wrapper
 * shape leaves a single `action` with no actions at all, so the block renders inert.
 */
internal fun actionListOf(element: JsonElement?): List<JsonObject> = when (element) {
    is JsonArray -> element.mapNotNull { it as? JsonObject }
    is JsonObject -> extractActions(element).ifEmpty {
        // `type` alone is enough: `set_variable` and the array ops carry no url.
        if (element["url"] != null || element["type"] != null) listOf(element) else emptyList()
    }
    else -> emptyList()
}

internal suspend fun dispatchAllActions(
    actions: List<JsonObject>,
    variables: Map<String, DivVariableValue>,
    rowContext: Map<String, Any?>,
    onDispatchAction: suspend (url: String, payload: String?) -> Unit
) {
    // A chain that dismisses the surface it was launched from (a sheet's Delete → pop → pop)
    // must finish: disposal of that composition would otherwise cancel the remaining actions.
    withContext(NonCancellable) {
        runActionChain(actions, variables, rowContext, onDispatchAction)
    }
}

private suspend fun runActionChain(
    actions: List<JsonObject>,
    variables: Map<String, DivVariableValue>,
    rowContext: Map<String, Any?>,
    onDispatchAction: suspend (url: String, payload: String?) -> Unit
) {
    var current = variables
    for (act in actions) {
        val type = act["type"]?.jsonPrimitive?.contentOrNull
        val variableName = act["variable_name"]?.jsonPrimitive?.contentOrNull
        if (type == "set_variable" && variableName != null) {
            current = current + (variableName to variableValueFromAction(act["value"], current, rowContext))
            EngineStateBridge.pushUpdate(variableName, current.getValue(variableName))
            continue
        }
        if (type != null && type in ARRAY_ACTION_TYPES && variableName != null) {
            val updated = applyArrayAction(type, act, current[variableName], current, rowContext)
            current = current + (variableName to updated)
            EngineStateBridge.pushUpdate(variableName, updated)
            continue
        }
        val rawUrl = act["url"]?.jsonPrimitive?.contentOrNull ?: continue
        val resolvedUrl = evalExpr(rawUrl, current, rowContext)
        val payloadObj = act["payload"]?.jsonObject
        val resolvedPayload = payloadObj?.let { resolveJsonExpressions(it, current, rowContext).toString() }
        onDispatchAction(resolvedUrl, resolvedPayload)
        // Actions run sequentially: a later action may reference a variable an earlier
        // one produced (e.g. an inserted record id), so fold in the bridge's latest state.
        current = current + EngineStateBridge.state.value
    }
}

private val ARRAY_ACTION_TYPES = setOf(
    "array_insert_value",
    "array_remove_value",
    "array_set_value",
    "array_delete_value"
)

private fun applyArrayAction(
    type: String,
    action: JsonObject,
    currentValue: DivVariableValue?,
    variables: Map<String, DivVariableValue>,
    rowContext: Map<String, Any?>
): DivVariableValue {
    val values = (currentValue as? DivVariableValue.ArrayVal)?.values?.toMutableList() ?: mutableListOf()
    fun index(): Int? = action["index"]?.jsonPrimitive?.contentOrNull
        ?.let { evalExpr(it, variables, rowContext) }
        ?.toIntOrNull()

    when (type) {
        "array_insert_value" -> {
            val item = variableValueFromAction(action["value"], variables, rowContext)
            val atStart = action["position"]?.jsonPrimitive?.contentOrNull == "start"
            if (atStart) values.add(0, item) else values.add(item)
        }
        "array_remove_value" -> {
            val target = variableValueFromAction(action["value"], variables, rowContext).asDisplayString()
            values.removeAll { it.asDisplayString() == target }
        }
        "array_set_value" -> {
            val position = index() ?: return DivVariableValue.ArrayVal(values)
            if (position < 0) return DivVariableValue.ArrayVal(values)
            val item = variableValueFromAction(action["value"], variables, rowContext)
            while (values.size <= position) values.add(DivVariableValue.Str(""))
            values[position] = item
        }
        "array_delete_value" -> {
            val position = index() ?: return DivVariableValue.ArrayVal(values)
            if (position in values.indices) values.removeAt(position)
        }
    }
    return DivVariableValue.ArrayVal(values)
}

private fun variableValueFromAction(
    value: JsonElement?,
    variables: Map<String, DivVariableValue>,
    rowContext: Map<String, Any?>
): DivVariableValue {
    val obj = value as? JsonObject
    if (obj == null) {
        return when (value) {
            is JsonPrimitive -> when {
                value.isString -> DivVariableValue.Str(evalExpr(value.content, variables, rowContext))
                value.booleanOrNull != null -> DivVariableValue.Bool(value.boolean)
                value.longOrNull != null -> DivVariableValue.IntVal(value.long)
                value.doubleOrNull != null -> DivVariableValue.DoubleVal(value.double)
                else -> DivVariableValue.Str(value.content)
            }
            is JsonArray -> DivVariableValue.ArrayVal(value.map { actionArrayValue(it, variables, rowContext) })
            is JsonObject -> DivVariableValue.DictVal(value.mapValues { actionArrayValue(it.value, variables, rowContext) })
            else -> DivVariableValue.Str(value?.toString() ?: "")
        }
    }
    val type = obj["type"]?.jsonPrimitive?.contentOrNull ?: "string"
    val raw = obj["value"]
    return when (type) {
        "integer" -> DivVariableValue.IntVal(
            evalExpr(raw?.jsonPrimitive?.contentOrNull ?: "0", variables, rowContext).toLongOrNull() ?: 0L
        )
        "number" -> DivVariableValue.DoubleVal(
            evalExpr(raw?.jsonPrimitive?.contentOrNull ?: "0", variables, rowContext).toDoubleOrNull() ?: 0.0
        )
        "boolean" -> DivVariableValue.Bool(
            evalExpr(raw?.jsonPrimitive?.contentOrNull ?: "false", variables, rowContext).toBoolean()
        )
        "array" -> DivVariableValue.ArrayVal(
            raw?.jsonArray?.map { actionArrayValue(it, variables, rowContext) } ?: emptyList()
        )
        "dict", "object" -> DivVariableValue.DictVal(
            raw?.jsonObject?.mapValues { actionArrayValue(it.value, variables, rowContext) } ?: emptyMap()
        )
        else -> DivVariableValue.Str(
            evalExpr(raw?.jsonPrimitive?.contentOrNull ?: "", variables, rowContext)
        )
    }
}

private fun actionArrayValue(
    element: JsonElement,
    variables: Map<String, DivVariableValue>,
    rowContext: Map<String, Any?>
): DivVariableValue = when (element) {
    is JsonPrimitive ->
        if (element.isString) DivVariableValue.Str(evalExpr(element.content, variables, rowContext))
        else divValueFromJson(element)
    is JsonArray -> DivVariableValue.ArrayVal(element.map { actionArrayValue(it, variables, rowContext) })
    is JsonObject -> DivVariableValue.DictVal(element.mapValues { actionArrayValue(it.value, variables, rowContext) })
    else -> divValueFromJson(element)
}

internal fun resolveJsonExpressions(
    el: JsonElement,
    variables: Map<String, DivVariableValue>,
    rowContext: Map<String, Any?>
): JsonElement {
    return when (el) {
        is JsonNull -> JsonNull
        is JsonPrimitive -> {
            if (el.isString) {
                val raw = el.content
                if (raw.startsWith("@{") && raw.endsWith("}") && !raw.drop(2).dropLast(1).contains("@{")) {
                    val expressionValue = evaluateDivExpression(raw.drop(2).dropLast(1), variables, rowContext)
                    if (expressionValue is List<*>) {
                        return JsonArray(expressionValue.map { expressionValueToJson(it) })
                    }
                }
                val evaluated = evalExpr(raw, variables, rowContext)
                if (raw.startsWith("@{") && raw.endsWith("}") && !raw.drop(2).dropLast(1).contains("@{")) {
                    // Only coerce short, unambiguous literals. A 60-digit Signal safety number
                    // parses as a Double, which rounds it and turns a match into a mismatch.
                    if (isSafeNumericLiteral(evaluated)) {
                        evaluated.toLongOrNull()?.let { return JsonPrimitive(it) }
                        evaluated.toDoubleOrNull()?.let { return JsonPrimitive(it) }
                    }
                    if (evaluated == "true" || evaluated == "false") return JsonPrimitive(evaluated.toBoolean())
                }
                JsonPrimitive(evaluated)
            } else el
        }
        is JsonArray -> JsonArray(el.map { resolveJsonExpressions(it, variables, rowContext) })
        is JsonObject -> JsonObject(el.mapValues { (_, v) -> resolveJsonExpressions(v, variables, rowContext) })
    }
}

private fun expressionValueToJson(value: Any?): JsonElement = when (value) {
    null -> JsonNull
    is Boolean -> JsonPrimitive(value)
    is Int -> JsonPrimitive(value)
    is Long -> JsonPrimitive(value)
    is Double -> JsonPrimitive(value)
    is Float -> JsonPrimitive(value)
    is Number -> JsonPrimitive(value)
    is List<*> -> JsonArray(value.map { expressionValueToJson(it) })
    is Map<*, *> -> JsonObject(
        value.entries.associate { (k, v) -> k.toString() to expressionValueToJson(v) }
    )
    else -> JsonPrimitive(value.toString())
}

/**
 * Numeric action arguments are convenience, not semantics. Coercing a long digit string
 * (a safety number, an account id, a barcode) to Double loses digits, so only short
 * canonical literals are converted.
 */
private fun isSafeNumericLiteral(value: String): Boolean {
    if (value.isEmpty() || value.length > 15) return false
    if (value.length > 1 && value[0] == '0' && value[1].isDigit()) return false
    return value.toLongOrNull() != null || value.toDoubleOrNull() != null
}

private val EXPR_REGEX = Regex("@\\{([^}]+)\\}")

internal fun evalExpr(
    input: String,
    variables: Map<String, DivVariableValue>,
    rowContext: Map<String, Any?>
): String {
    if (!input.contains("@{")) return input
    return EXPR_REGEX.replace(input) { match ->
        divExpressionDisplay(evaluateDivExpression(match.groupValues[1], variables, rowContext))
    }
}

private fun parseHexColor(hexStr: String): Color {
    val clean = hexStr.trim().removePrefix("#")
    return try {
        when (clean.length) {
            6 -> Color(("FF$clean").toLong(16))
            8 -> Color(clean.toLong(16))
            else -> Color(0xFF38BDF8)
        }
    } catch (_: Exception) {
        Color(0xFF38BDF8)
    }
}

/**
 * Resolves a DivKit `icon` name to a vector.
 *
 * Resolution goes through the bundled native POS catalog ([NativeIconCatalog]), which
 * understands `icons://native/<name>`, `icons://<name>`, canonical names, aliases, and
 * Material identifiers. Unknown names fall back to [Icons.Default.FlashOn] so a card
 * always renders something.
 */
internal fun resolveIcon(name: String): ImageVector {
    // Cards may carry either a bare name or the full `icons://native/<name>` scheme.
    val bare = name.removePrefix("icons://native/").removePrefix("icons://")
    NativeIconCatalog.find(bare)
        ?.let { NativeIconVectors.resolve(it.material) }
        ?.let { return it }
    return Icons.Default.FlashOn
}
