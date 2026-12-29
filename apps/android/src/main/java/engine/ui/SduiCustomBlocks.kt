package engine.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Inbox
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.yandex.divkit.multiplatform.actionListOf
import com.yandex.divkit.multiplatform.dispatchAllActions
import com.yandex.divkit.multiplatform.evalExpr
import com.yandex.divkit.multiplatform.extractActions
import com.yandex.divkit.multiplatform.parseHexColor
import com.yandex.divkit.multiplatform.parseJsonListVariable
import com.yandex.divkit.multiplatform.resolveIcon
import com.yandex.divkit.multiplatform.resolveVariable
import com.yandex.divkit.multiplatform.RenderDivChartBlock
import engine.state.CardVariables
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import org.json.JSONArray
import org.json.JSONObject

/**
 * The `custom` blocks a DivKit document cannot express.
 *
 * Everything else on a card is DivKit's job — this is the residue: layout the DivKit vocabulary
 * has no primitive for (a pinned footer, a sheet, a modal), blocks that need a variable-driven
 * child list, and the charts. Each block is presentation only; copy, values and actions come from
 * `custom_props`, so a new workspace needs no Kotlin.
 */
object SduiCustomBlocks {

    val NAMES: Set<String> = setOf(
        "button",
        "inline_banner",
        "json_list",
        "sticky_footer",
        "segmented",
        "bottom_tabs",
        "progress_ring",
        "text_field",
        "scan_chips",
        "qr_controls",
        "fab",
        "toast",
        "form_modal",
        "bottom_sheet",
        "camera_viewfinder",
        "sdui_nav",
        "date_input",
        "search_input",
    )

    fun supports(customType: String): Boolean =
        customType in NAMES || DivChartParser.isChartCustomType(customType)

    @Composable
    fun Content(
        customType: String,
        props: JsonObject,
        variables: Map<String, DivVariableValue>,
        dispatch: suspend (url: String, payload: String?) -> Unit,
        modifier: Modifier = Modifier,
    ) {
        val scope = rememberCoroutineScope()
        val send: suspend (url: String, payload: String?) -> Unit = dispatch
        val rowContext = emptyMap<String, Any?>()
        // A block's own writes (a keystroke, a picked day) land after this composition, so an
        // action that reads the variable must not close over the snapshot it was built with.
        val latestVariables by rememberUpdatedState(variables)

        fun text(key: String, fallback: String = "") =
            evalExpr(props.text(key, fallback), variables, rowContext)

        /** The freshest variables available, so an action after a write reads the new value. */
        fun freshVariables(): Map<String, DivVariableValue> =
            blockVariables(latestVariables + EngineStateBridge.state.value, CardVariables.snapshot())

        fun run(actions: List<JsonObject>) {
            if (actions.isEmpty()) return
            scope.launch { dispatchAllActions(actions, freshVariables(), rowContext, send) }
        }

        fun actionsOf(key: String): List<JsonObject> = actionListOf(props[key])

        /** A card-authored colour, or the light-surface default the bundles expect. */
        fun colorProp(key: String, fallback: Color): Color =
            props.text(key).takeIf { it.isNotBlank() }
                ?.let { runCatching { parseHexColor(it) }.getOrNull() }
                ?: fallback

        val sized = modifier.then(props.sizeModifier())

        if (DivChartParser.isChartCustomType(customType)) {
            RenderDivChartBlock(
                node = JsonObject(props + ("custom_props" to props)),
                variables = variables,
                modifier = sized,
            )
            return
        }

        when (customType) {
            "button" -> {
                val bgHex = text("background_color", "#2563EB")
                val bg = parseHexColor(bgHex)
                val fg = parseHexColor(text("text_color", "#FFFFFF"))
                val radius = props.text("corner_radius").toIntOrNull() ?: 10
                val label = text("text", "Action")
                val subtitle = text("subtitle")
                val icon = props.text("icon").takeIf { it.isNotBlank() }
                val buttonActions = actionsOf("actions").ifEmpty { actionsOf("action") }
                val widthModifier = if (props.containsKey("width")) sized else sized.fillMaxWidth()
                val alignStart = props.text("text_alignment_horizontal").lowercase() in setOf("left", "start")
                Surface(
                    color = bg,
                    shape = RoundedCornerShape(radius.dp),
                    modifier = widthModifier
                        .defaultMinSize(minHeight = 48.dp)
                        .let { if (buttonActions.isNotEmpty()) it.clickable { run(buttonActions) } else it }
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = if (alignStart) Arrangement.Start else Arrangement.Center
                    ) {
                        if (icon != null) {
                            Icon(
                                imageVector = resolveIcon(icon),
                                contentDescription = label,
                                tint = fg,
                                modifier = Modifier.size(18.dp)
                            )
                            Spacer(Modifier.width(8.dp))
                        }
                        Column(horizontalAlignment = if (alignStart) Alignment.Start else Alignment.CenterHorizontally) {
                            Text(
                                text = label,
                                color = fg,
                                fontWeight = FontWeight.Bold,
                                fontSize = (props.text("font_size").toIntOrNull() ?: 14).sp,
                                // Two columns on a phone are narrow; wrapping beats clipping
                                // "Image classifier" mid-word.
                                maxLines = 2,
                                textAlign = if (alignStart) TextAlign.Start else TextAlign.Center,
                                overflow = TextOverflow.Ellipsis
                            )
                            if (subtitle.isNotBlank()) {
                                Text(
                                    text = subtitle,
                                    color = fg.copy(alpha = 0.85f),
                                    fontSize = 11.sp,
                                    maxLines = 1,
                                    textAlign = if (alignStart) TextAlign.Start else TextAlign.Center,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }
                }
            }

            "inline_banner" -> SduiLayoutBlocks.Banner(
                text = text("text"),
                tone = text("tone", "info"),
                modifier = sized,
            )

            "json_list" -> JsonListBlock(props, variables, dispatch, sized)

            "sticky_footer" -> SduiLayoutBlocks.StickyFooter(
                body = { NestedDiv(props.items("body"), dispatch) },
                footer = { NestedDiv(props.items("footer"), dispatch) },
                modifier = sized,
            )

            "segmented" -> SduiLayoutBlocks.Segmented(
                items = props.items("items"),
                activeValue = text("active_value"),
                modifier = sized,
                onSelect = { item -> run(extractActions(item)) }
            )

            "bottom_tabs" -> SduiLayoutBlocks.BottomTabs(
                items = props.items("items"),
                activeValue = text("active_value"),
                modifier = sized,
                onSelect = { item -> run(extractActions(item)) }
            )

            "progress_ring" -> SduiLayoutBlocks.Ring(
                fraction = text("value", "0").toDoubleOrNull() ?: 0.0,
                label = text("label"),
                caption = text("caption"),
                modifier = sized,
            )

            "text_field" -> SduiLayoutBlocks.TextFieldBlock(
                label = text("label"),
                variable = props.text("variable").ifBlank { props.text("text_variable", "user.input_text") },
                placeholder = text("placeholder"),
                modifier = sized,
            )

            "date_input" -> {
                SduiLayoutBlocks.DateInputBlock(
                    label = text("label"),
                    variable = props.text("variable"),
                    placeholder = text("placeholder"),
                    modifier = sized,
                    currentValue = resolveVariable(variables, props.text("variable"))?.asDisplayString().orEmpty(),
                    textColor = colorProp("text_color", Color(0xFF0F172A)),
                    placeholderColor = colorProp("placeholder_color", Color(0xFF64748B)),
                    containerColor = colorProp("background_color", Color(0xFFFFFFFF)),
                    borderColor = colorProp("border_color", Color(0xFFCBD5E1)),
                    onPick = {
                        // `date://pick` parks the request in DatePickerHost and writes the result
                        // back to `out`, so the block never owns dialog state.
                        val mode = props.text("mode").ifBlank { "date" }
                        val format = text("format")
                        val target = props.text("variable")
                        val initial = text("initial").ifBlank {
                            resolveVariable(latestVariables, target)?.asDisplayString().orEmpty()
                        }
                        val min = text("min_date")
                        val max = text("max_date")
                        val query = buildString {
                            append("date://pick?mode=").append(mode)
                            if (format.isNotBlank()) append("&format=").append(encodeArg(format))
                            if (target.isNotBlank()) append("&out=").append(encodeArg(target))
                            if (initial.isNotBlank()) append("&value=").append(encodeArg(initial))
                            if (min.isNotBlank()) append("&min=").append(encodeArg(min))
                            if (max.isNotBlank()) append("&max=").append(encodeArg(max))
                        }
                        scope.launch {
                            send(query, null)
                            val status = EngineStateBridge.getVariable("user.date_status")?.asDisplayString()
                            if (status == "PICKED") {
                                val onChange = actionsOf("on_change")
                                if (onChange.isNotEmpty()) {
                                    // The `variables` captured by this composition predate the
                                    // dialog; `on_change` formats `@{<variable>}`, so it needs the
                                    // value the picker just wrote.
                                    dispatchAllActions(onChange, freshVariables(), rowContext, send)
                                }
                            }
                        }
                    }
                )
            }

            "search_input" -> {
                fun runFresh(actions: List<JsonObject>) {
                    if (actions.isEmpty()) return
                    // The list must narrow on what is typed now, not on the composition's copy.
                    scope.launch { dispatchAllActions(actions, freshVariables(), rowContext, send) }
                }
                SduiLayoutBlocks.SearchInputBlock(
                    variable = props.text("variable"),
                    placeholder = text("placeholder").ifBlank { "Search..." },
                    modifier = sized,
                    initialValue = resolveVariable(variables, props.text("variable"))?.asDisplayString().orEmpty(),
                    debounceMs = props.text("debounce_ms").toIntOrNull() ?: 0,
                    textColor = colorProp("text_color", Color(0xFF0F172A)),
                    placeholderColor = colorProp("placeholder_color", Color(0xFF94A3B8)),
                    containerColor = colorProp("background_color", Color(0xFFFFFFFF)),
                    borderColor = colorProp("border_color", Color(0xFFCBD5E1)),
                    focusedBorderColor = colorProp("focused_border_color", Color(0xFF0F172A)),
                    iconColor = colorProp("icon_color", Color(0xFF64748B)),
                    onSearch = { runFresh(actionsOf("on_search")) },
                    onClear = {
                        val clear = actionsOf("on_clear")
                        runFresh(if (clear.isNotEmpty()) clear else actionsOf("on_search"))
                    },
                )
            }

            "scan_chips" -> SduiLayoutBlocks.ScanChips(
                chunks = chunkList(variables, props.text("chunks_var")),
                expected = text("expected", "0").toIntOrNull() ?: 0,
                modifier = sized,
            )

            "qr_controls" -> SduiLayoutBlocks.QrControls(
                index = text("index", "1").toIntOrNull() ?: 1,
                count = text("count", "1").toIntOrNull() ?: 1,
                modifier = sized,
                onPrev = { run(actionsOf("prev")) },
                onNext = { run(actionsOf("next")) },
            )

            "fab" -> SduiLayoutBlocks.FloatingAction(
                label = text("label"),
                modifier = sized,
                onClick = { run(actionsOf("actions")) },
            )

            "toast" -> SduiLayoutBlocks.Toast(text = text("text"), modifier = sized)

            "camera_viewfinder" -> {
                val active = text("active", "true").toBooleanStrictOrNull() ?: true
                // Animated QR chunks arrive every few hundred milliseconds; one scan at a time so
                // the chunk list a card reads is never a stale copy of `cust.scan_chunks_json`.
                val scanMutex = remember { Mutex() }
                val latestVars by rememberUpdatedState(variables)
                val modeVar = props.text("mode_var")
                val mode = if (modeVar.isNotBlank()) {
                    resolveVariable(variables, modeVar)?.asDisplayString().orEmpty()
                } else {
                    props.text("mode")
                }.ifBlank { "both" }
                val wantsOcr = mode.trim().lowercase() in setOf("ocr", "text", "read-text")
                val onScanOp = props.text("on_scan_op")
                val onScanArgs = props.text("on_scan_args")
                val scanActions = actionsOf("actions").ifEmpty { actionsOf("action") }
                SduiLayoutBlocks.Viewfinder(
                    hint = text("hint"),
                    mode = mode,
                    unavailableCopy = text("unavailable_copy"),
                    modifier = sized,
                    active = active,
                    onFallback = {
                        // Inline binding is not available everywhere; the full-screen host runs
                        // the same tool and the card's `actions` still fire on its result.
                        scope.launch {
                            dispatch(if (wantsOcr) "tools://scan/ocr" else "tools://scan/scan", null)
                        }
                    },
                    onScanned = { raw ->
                        scope.launch {
                            scanMutex.withLock {
                                EngineStateBridge.pushUpdate("user.scanned_code", DivVariableValue.Str(raw))
                                // Implicit feedback: a workspace with Beeper or Haptics switched
                                // off must stay silent here without failing the scan chain, so
                                // these two carry `optional=true` and the router swallows the
                                // denial instead of raising `user.engine_error`.
                                dispatch("tools://beeper/beep?optional=true", null)
                                dispatch("tools://haptics/click?optional=true", null)
                                if (onScanOp.isNotBlank()) {
                                    dispatch("local-db://op/$onScanOp", substituteScanRaw(onScanArgs, raw))
                                }
                                if (scanActions.isNotEmpty()) {
                                    dispatchAllActions(
                                        rewriteScanActions(scanActions, raw),
                                        latestVars + EngineStateBridge.state.value,
                                        rowContext,
                                        send,
                                    )
                                }
                            }
                        }
                    },
                )
            }

            "form_modal" -> SduiLayoutBlocks.Modal(
                visible = text("visible", "false").toBooleanStrictOrNull() ?: false,
                title = text("title"),
                body = { NestedDiv(props.items("body"), dispatch) },
                primaryLabel = props.text("primary_label").takeIf { it.isNotBlank() }?.let { text("primary_label") },
                onPrimary = { run(actionsOf("primary")) },
                secondaryLabel = props.text("secondary_label").takeIf { it.isNotBlank() }?.let { text("secondary_label") },
                onSecondary = { run(actionsOf("secondary")) },
            )

            "bottom_sheet" -> SduiLayoutBlocks.SheetShell(
                visible = text("visible", "false").toBooleanStrictOrNull() ?: false,
                title = text("title"),
                body = { NestedDiv(props.items("body"), dispatch) },
                onDismiss = { run(actionsOf("dismiss")) },
            )

            "sdui_nav" -> SduiNavBlock(props, dispatch, sized)
        }
    }
}

/**
 * The variables a block renders against: the engine's bridge over the card-local mirror.
 *
 * Both maps carry a workspace-scoped name (the card declares it, so `EngineStateBridge` holds it
 * too). The bridge is the engine's own write; the mirror only follows through
 * `ControllerBridgeSync`, so between a `local-db://` result and the next controller sync the mirror
 * still holds the authoring value — which is how a cart list kept rendering the rows from before
 * the scan that had just added one.
 */
internal fun blockVariables(
    bridge: Map<String, DivVariableValue>,
    card: Map<String, DivVariableValue>,
): Map<String, DivVariableValue> = card + bridge

/**
 * A list whose rows come from a variable.
 *
 * Rows are card JSON, so they render through DivKit: each row is wrapped in a container that
 * declares the row's fields as the `item` dict, which is the scope the row card's expressions
 * were authored against.
 */
@Composable
private fun JsonListBlock(
    props: JsonObject,
    variables: Map<String, DivVariableValue>,
    dispatch: suspend (url: String, payload: String?) -> Unit,
    modifier: Modifier,
) {
    val dataVar = props.text("data_var", "user.items")
    val emptyText = props.text("empty_text", "No records")
    val itemSpacing = props.text("item_spacing").toIntOrNull() ?: 8
    val rowCard = props["row_card"]?.let { runCatching { it.jsonObject }.getOrNull() }
    // Keyed on the list's own variable, never on the whole map: a status or cart-total update
    // used to rebuild the rows, which tore down the Android views mid-tap.
    val listValue = resolveVariable(variables, dataVar)
    val rows = remember(listValue) { parseJsonListVariable(listValue) }
    val document = remember(dataVar, rows, rowCard, itemSpacing) {
        rowCard?.let { jsonListDocument(dataVar, rows, it, itemSpacing) }
    }

    Column(modifier = modifier) {
        when {
            rows.isEmpty() && emptyText.isNotBlank() -> EmptyListRow(emptyText)
            document != null -> NestedDivDocument(
                document = document,
                dispatch = dispatch,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

@Composable
private fun EmptyListRow(text: String) {
    Surface(
        color = MaterialTheme.colorScheme.surfaceVariant,
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            modifier = Modifier.padding(16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center
        ) {
            Icon(
                imageVector = Icons.Default.Inbox,
                contentDescription = text,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(18.dp)
            )
            Spacer(Modifier.width(8.dp))
            Text(text = text, color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp)
        }
    }
}

/** A card stack inside a card: `nav://` lands on the local stack before the host sees it. */
@Composable
private fun SduiNavBlock(
    props: JsonObject,
    dispatch: suspend (url: String, payload: String?) -> Unit,
    modifier: Modifier,
) {
    val scope = rememberCoroutineScope()
    val pages = remember(props) { props.items("cards").associateBy { it.text("id") } }
    val tabs = remember(props) { props.items("tabs") }
    val tabIds = remember(tabs) { tabs.map { it.text("id") }.toSet() }
    val initialId = props.text("initial").ifBlank { pages.keys.firstOrNull().orEmpty() }
    var stack by remember(initialId) { mutableStateOf(listOf(initialId)) }
    val currentId = stack.lastOrNull().orEmpty()
    val activeDiv = pages[currentId]?.get("div")?.let { runCatching { it.jsonObject }.getOrNull() }

    // Visited pages stay mounted: the outgoing one keeps painting until the incoming one has been
    // laid out, so a tab switch never exposes the canvas behind the card.
    val nav = remember(initialId) { NavPageStack(MAX_MOUNTED_PAGES).also { it.start(initialId) } }

    LaunchedEffect(currentId) {
        if (nav.open(currentId)) {
            // A page that never lays out (no window, zero size) must not strand the user on the
            // page they just left.
            delay(READY_TIMEOUT_MS)
            nav.ready(currentId, currentId)
        }
    }

    // Back walks the page stack; a tab that is not the start tab returns to it, and anything
    // shallower belongs to the host (which asks for a second press before exiting).
    BackHandler(enabled = stack.size > 1 || (currentId != initialId && currentId in tabIds)) {
        stack = if (stack.size > 1) stack.dropLast(1) else listOf(initialId)
    }

    val navDispatch: suspend (String, String?) -> Unit = { url, payload ->
        val parsed = engine.navigation.NavigationUrlParser.parse(url)
        when (parsed) {
            is engine.navigation.NavOp.Push -> if (pages.containsKey(parsed.cardId)) {
                stack = stack + parsed.cardId
            } else dispatch(url, payload)
            engine.navigation.NavOp.Pop -> if (stack.size > 1) {
                stack = stack.dropLast(1)
            } else dispatch(url, payload)
            is engine.navigation.NavOp.Replace -> if (pages.containsKey(parsed.cardId)) {
                stack = stack.dropLast(1) + parsed.cardId
            } else dispatch(url, payload)
            is engine.navigation.NavOp.Reset -> if (pages.containsKey(parsed.cardId)) {
                stack = listOf(parsed.cardId)
            } else dispatch(url, payload)
            else -> dispatch(url, payload)
        }
    }

    // The bar is part of the card, so it takes the page's own surface unless the card styles it:
    // a light page under the shell's dark palette otherwise gets a dark strip pinned to it.
    // Every colour below is overridable from `custom_props`, so a workspace can own its chrome.
    val pageSurface = remember(activeDiv) { pageSurfaceColor(activeDiv) }
    val barSurface = colorProp(props, "background_color") ?: pageSurface ?: MaterialTheme.colorScheme.surface
    val onLightBar = barSurface.luminance() > 0.5f
    val barSelected = colorProp(props, "tab_active_color")
        ?: if (onLightBar) Color(0xFF0F172A) else Color(0xFF38BDF8)
    val barUnselected = colorProp(props, "tab_inactive_color")
        ?: if (onLightBar) Color(0xFF64748B) else Color(0xFF94A3B8)
    val barIndicator = colorProp(props, "tab_indicator_color")
        ?: if (onLightBar) Color(0xFFE2E8F0) else Color(0xFF38BDF8).copy(alpha = 0.16f)
    val barElevation = props.text("tab_bar_elevation").toIntOrNull()?.dp ?: if (onLightBar) 0.dp else 4.dp
    val tabLabelSize = props.text("tab_label_size").toIntOrNull()?.sp ?: 11.sp

    Column(modifier = modifier.fillMaxSize()) {
        if (activeDiv != null) {
            Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                nav.mounted.forEach { id ->
                    val div = pages[id]?.get("div")?.let { runCatching { it.jsonObject }.getOrNull() }
                        ?: return@forEach
                    key(id) {
                        NavPageHost(
                            div = div,
                            dispatch = navDispatch,
                            isVisible = id == nav.visible,
                            onReady = { nav.ready(id, currentId) },
                        )
                    }
                }
            }
        }

        // Tabs are the card's: a block that declares none renders none, and a pushed sub-page
        // (a detail or modal on top of a tab) keeps the viewport for the card.
        if (currentId in tabIds) {
            NavigationBar(
                containerColor = barSurface,
                tonalElevation = barElevation,
                // The host already sits under the system bar; a second inset would double it.
                windowInsets = WindowInsets(0, 0, 0, 0),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("sdui_nav_footer_tabs")
            ) {
                tabs.forEach { tab ->
                    val id = tab.text("id")
                    val label = tab.text("label", id)
                    val icon = tab.text("icon", "home")
                    val selected = currentId == id
                    NavigationBarItem(
                        selected = selected,
                        onClick = {
                            stack = listOf(id)
                            val actions = extractActions(tab)
                            if (actions.isNotEmpty()) {
                                val vars = engine.state.EngineStateBridge.state.value
                                scope.launch { dispatchAllActions(actions, vars, emptyMap(), dispatch) }
                            }
                        },
                        icon = { Icon(imageVector = resolveIcon(icon), contentDescription = label) },
                        label = {
                            Text(label, fontSize = tabLabelSize, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = barSelected,
                            selectedTextColor = barSelected,
                            unselectedIconColor = barUnselected,
                            unselectedTextColor = barUnselected,
                            indicatorColor = barIndicator,
                        ),
                        modifier = Modifier.testTag("sdui_nav_tab_$id")
                    )
                }
            }
        }
    }
}

/** Keeps a page's own scroll offset, and its `Div2View`, alive while it is not the visible one. */
@Composable
private fun NavPageHost(
    div: JsonObject,
    dispatch: suspend (String, String?) -> Unit,
    isVisible: Boolean,
    onReady: () -> Unit,
) {
    val isMatchParent =
        div["height"]?.let { runCatching { it.jsonObject.text("type") }.getOrNull() } == "match_parent"
    if (isMatchParent) {
        NestedDiv(
            items = listOf(div),
            dispatch = dispatch,
            modifier = Modifier.fillMaxSize(),
            matchParentHeight = true,
            isVisible = isVisible,
            onReady = onReady,
        )
        return
    }
    // A page without an explicit match_parent height still has to scroll:
    // A workspace hub can be a plain column of tiles.
    val pageScroll = rememberScrollState()
    LaunchedEffect(isVisible) { if (isVisible) pageScroll.scrollTo(0) }
    Box(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(pageScroll)
    ) {
        NestedDiv(
            items = listOf(div),
            dispatch = dispatch,
            modifier = Modifier.fillMaxWidth(),
            matchParentHeight = false,
            isVisible = isVisible,
            onReady = onReady,
        )
    }
}

private const val MAX_MOUNTED_PAGES = NavPageStack.DEFAULT_MAX_MOUNTED

/** How long a first-render page may take to lay out before it is shown anyway. */
private const val READY_TIMEOUT_MS = 400L

/**
 * The surface a page paints, looking into its children: most pages wrap their content in a
 * container that carries the background, so the page root alone is not enough.
 */
private fun pageSurfaceColor(div: JsonObject?, depth: Int = 0): Color? {
    if (div == null || depth > 3) return null
    val declared = div["background"]?.let { background ->
        runCatching {
            background.jsonArray.firstOrNull()?.jsonObject?.get("color")?.jsonPrimitive?.contentOrNull
        }.getOrNull()
    } ?: div["background_color"]?.let { runCatching { it.jsonPrimitive.contentOrNull }.getOrNull() }
    if (!declared.isNullOrBlank()) return parseHexColor(declared)
    val items = div["items"]?.let { runCatching { it.jsonArray }.getOrNull() } ?: return null
    for (child in items) {
        pageSurfaceColor(child.jsonObject, depth + 1)?.let { return it }
    }
    return null
}

/** A `custom_props` colour, or null when the card does not set one. */
private fun colorProp(props: JsonObject, key: String): Color? =
    props.text(key).takeIf { it.isNotBlank() }?.let { runCatching { parseHexColor(it) }.getOrNull() }

private fun chunkList(variables: Map<String, DivVariableValue>, name: String): List<String> {
    if (name.isBlank()) return emptyList()
    return when (val value = resolveVariable(variables, name)) {
        is DivVariableValue.ArrayVal -> value.values.map { it.asDisplayString() }
        is DivVariableValue.Str -> runCatching {
            JSONArray(value.value).let { array -> (0 until array.length()).map { array.optString(it) } }
        }.getOrNull() ?: emptyList()
        null -> emptyList()
        else -> listOf(value.asDisplayString())
    }
}

/**
 * Builds the list's document: one container per row, each carrying that row's fields.
 *
 * DivKit resolves a flat variable but not a `dict.field` access, so a row's fields are declared as
 * `<list>_<row>_<field>` strings and the row card's `item.<field>` references are pointed at them.
 * The list's own variable scopes the names: every row container shares one controller, so a
 * receipt modal rendering three lines used to overwrite `item_0_*`…`item_2_*` of the sales list
 * behind it.
 */
private fun jsonListDocument(
    dataVar: String,
    rows: List<Map<String, Any?>>,
    rowCard: JsonObject,
    itemSpacing: Int = 8,
): JSONObject {
    val items = JSONArray()
    // Derived from the variable name, never a counter: the controller outlives a recomposition
    // and a changing scope would leave the previous rows' variables behind.
    val varScope = dataVar.replace(Regex("[^A-Za-z0-9_]"), "_")
    for ((rowIndex, row) in rows.withIndex()) {
        val prefix = "${varScope}_${rowIndex}_"
        val variables = JSONArray()
        for ((field, value) in row) variables.put(rowVariable(prefix + field, value))
        val rowContainer = JSONObject()
            .put("type", "container")
            .put("variables", variables)
            .put("items", JSONArray().put(flattenRowRefs(rowCard, prefix)))
        if (itemSpacing > 0 && rowIndex > 0) {
            rowContainer.put("margins", JSONObject().put("top", itemSpacing))
        }
        items.put(rowContainer)
    }
    return containerDocument(items)
}

/**
 * A row field's DivKit type is the type it already has: `parseJsonListVariable` keeps JSON
 * numbers as numbers and JSON strings as strings, so a numeric SKU stays a string (and
 * `'...' + item.sku` stays a string concatenation) while `stock`/`price` stay arithmetic.
 * Re-guessing from the text form turned every digit-only field into an integer, and DivKit 33
 * then failed the row card's string concatenation at runtime.
 *
 * Preformatted fields (`*_display`, money) stay strings: coercing `"2.80"` to `2.8` strips the
 * trailing zero and turns `'$' + item.line_total_display` into a numeric add.
 */
private fun rowVariable(name: String, value: Any?): JSONObject {
    if (name.endsWith("_display")) {
        return JSONObject().put("name", name).put("type", "string").put("value", value?.toString().orEmpty())
    }
    return when (value) {
        is Int -> JSONObject().put("name", name).put("type", "integer").put("value", value.toLong())
        is Long -> JSONObject().put("name", name).put("type", "integer").put("value", value)
        is Float -> JSONObject().put("name", name).put("type", "number").put("value", value.toDouble())
        is Double -> JSONObject().put("name", name).put("type", "number").put("value", value)
        is Boolean -> JSONObject().put("name", name).put("type", "boolean").put("value", value)
        else -> JSONObject().put("name", name).put("type", "string").put("value", value?.toString().orEmpty())
    }
}

private fun flattenRowRefs(rowCard: JsonObject, prefix: String): JSONObject = runCatching {
    val rewritten = Regex("item\\.([A-Za-z_][A-Za-z0-9_]*)")
        .replace(rowCard.toString()) { match -> prefix + match.groupValues[1] }
    JSONObject(rewritten)
}.getOrDefault(JSONObject(rowCard.toString()))

/** `custom_props` carries the block's own size, because DivKit does not see it as a node size. */
private fun JsonObject.sizeModifier(): Modifier {
    var modifier: Modifier = Modifier
    (this["width"] as? JsonObject)?.let { size ->
        when (size.text("type")) {
            "match_parent" -> modifier = modifier.fillMaxWidth()
            "fixed" -> size["value"]?.jsonPrimitive?.intOrNull?.let { modifier = modifier.width(it.dp) }
        }
    }
    (this["height"] as? JsonObject)?.let { size ->
        when (size.text("type")) {
            "fixed" -> size["value"]?.jsonPrimitive?.intOrNull?.let { modifier = modifier.height(it.dp) }
        }
    }
    return modifier
}

private fun JsonObject.without(key: String): JsonObject = JsonObject(filterKeys { it != key })

/**
 * Substitutes the scan payload into a JSON argument string.
 *
 * `"$scan.raw"` is replaced by a JSON-quoted literal (quotes included), so a barcode containing
 * a quote or a newline cannot break the payload the way naive string splicing would.
 */
private fun substituteScanRaw(json: String, raw: String): String {
    if (json.isBlank()) return json
    val quoted = JSONObject.quote(raw)
    val escaped = quoted.substring(1, quoted.length - 1)
    return json.replace("\"\$scan.raw\"", quoted).replace("\$scan.raw", escaped)
}

/** Rewrites a card's actions with the scan payload and parses them back into DivKit JSON. */
private fun rewriteScanActions(actions: List<JsonObject>, raw: String): List<JsonObject> =
    actions.mapNotNull { action ->
        runCatching {
            Json.parseToJsonElement(substituteScanRaw(action.toString(), raw)).jsonObject
        }.getOrNull()
    }


/** Percent-encodes a `date://` argument; `DivActionUrl` decodes `%20` but leaves `+` alone. */
private fun encodeArg(value: String): String =
    java.net.URLEncoder.encode(value, "UTF-8").replace("+", "%20")
