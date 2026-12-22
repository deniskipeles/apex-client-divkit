package engine.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.BottomSheetDefaults
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.example.ui.SyncSheetDialogBars
import com.example.ui.rememberMaxSheetHeight
import engine.state.CardVariableSink
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import engine.state.WorkspaceVariableScope
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * True when the block is already inside a host `ModalBottomSheet` (`PosTerminalTab`,
 * `DivNavigationHost`). A sheet block must then render inline instead of opening a second,
 * floating surface over the first.
 */
val LocalInsideModalSheet = staticCompositionLocalOf { false }

/**
 * Neutral layout blocks used by workspace cards.
 *
 * Each block is geometry and tone only: copy, values and actions come from the card, so one
 * block serves any workspace and the app stays a generic interpreter.
 */
object SduiLayoutBlocks {

    const val GUTTER = 20
    const val STEP = 4

    fun gap(steps: Int) = (steps * STEP).dp

    fun props(node: JsonObject): JsonObject = node["custom_props"]?.jsonObject ?: node


    @Composable
    fun Label(text: String, modifier: Modifier = Modifier) {
        Text(
            text = text,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = modifier
        )
    }

    @Composable
    fun Title(text: String, modifier: Modifier = Modifier) {
        Text(
            text = text,
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = modifier
        )
    }

    @Composable
    fun Banner(text: String, tone: String, modifier: Modifier = Modifier) {
        if (text.isBlank()) return
        val scheme = MaterialTheme.colorScheme
        val background: Color
        val foreground: Color
        when (tone.lowercase()) {
            "success" -> { background = scheme.secondaryContainer; foreground = scheme.onSecondaryContainer }
            "warn", "warning" -> { background = scheme.tertiaryContainer; foreground = scheme.onTertiaryContainer }
            "error", "danger" -> { background = scheme.errorContainer; foreground = scheme.onErrorContainer }
            else -> { background = scheme.surfaceVariant; foreground = scheme.onSurfaceVariant }
        }
        Surface(color = background, shape = RoundedCornerShape(12.dp), modifier = modifier.fillMaxWidth()) {
            Text(
                text = text,
                style = MaterialTheme.typography.bodyMedium,
                color = foreground,
                modifier = Modifier.padding(horizontal = gap(4), vertical = gap(3))
            )
        }
    }

    @Composable
    fun Ring(fraction: Double, label: String, caption: String, modifier: Modifier = Modifier) {
        val clamped = fraction.coerceIn(0.0, 1.0)
        val track = MaterialTheme.colorScheme.surfaceVariant
        val accent = MaterialTheme.colorScheme.primary
        Row(modifier = modifier, verticalAlignment = Alignment.CenterVertically) {
            Box(contentAlignment = Alignment.Center) {
                Canvas(Modifier.size(56.dp)) {
                    val stroke = Stroke(width = 6.dp.toPx())
                    drawArc(track, -90f, 360f, false, style = stroke)
                    drawArc(accent, -90f, (360 * clamped).toFloat(), false, style = stroke)
                }
                Text(
                    text = "${(clamped * 100).toInt()}%",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurface
                )
            }
            Spacer(Modifier.width(gap(4)))
            Column {
                Title(label)
                if (caption.isNotBlank()) Label(caption)
            }
        }
    }

    @Composable
    fun Chip(text: String, active: Boolean, onClick: () -> Unit) {
        val scheme = MaterialTheme.colorScheme
        Surface(
            color = if (active) scheme.primary else scheme.surfaceVariant,
            shape = RoundedCornerShape(50),
            modifier = Modifier.clickable(onClick = onClick)
        ) {
            Text(
                text = text,
                style = MaterialTheme.typography.labelLarge,
                color = if (active) scheme.onPrimary else scheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = gap(4), vertical = gap(2))
            )
        }
    }

    @Composable
    fun Segmented(
        items: List<JsonObject>,
        activeValue: String,
        modifier: Modifier = Modifier,
        onSelect: (JsonObject) -> Unit
    ) {
        Row(modifier = modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(gap(2))) {
            items.forEach { item ->
                val value = item.text("value")
                Chip(item.text("label", value), activeValue == value) { onSelect(item) }
            }
        }
    }

    @Composable
    fun BottomTabs(
        items: List<JsonObject>,
        activeValue: String,
        modifier: Modifier = Modifier,
        onSelect: (JsonObject) -> Unit
    ) {
        Surface(color = MaterialTheme.colorScheme.surface, tonalElevation = 2.dp, modifier = modifier.fillMaxWidth()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = gap(2)),
                horizontalArrangement = Arrangement.SpaceEvenly
            ) {
                items.forEach { item ->
                    val value = item.text("value")
                    val active = value == activeValue
                    TextButton(onClick = { onSelect(item) }, modifier = Modifier.height(48.dp)) {
                        Text(
                            text = item.text("label", value),
                            style = MaterialTheme.typography.labelLarge,
                            color = if (active) MaterialTheme.colorScheme.primary
                            else MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        }
    }

    @Composable
    fun StickyFooter(body: @Composable () -> Unit, footer: @Composable () -> Unit, modifier: Modifier = Modifier) {
        Column(modifier = modifier.fillMaxSize()) {
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
            ) { body() }
            Surface(
                color = MaterialTheme.colorScheme.surface,
                tonalElevation = 3.dp,
                modifier = Modifier.fillMaxWidth()
            ) {
                Box(Modifier.padding(horizontal = gap(GUTTER / STEP), vertical = gap(3))) { footer() }
            }
        }
    }

    @Composable
    fun TextFieldBlock(
        label: String,
        variable: String,
        placeholder: String,
        modifier: Modifier = Modifier
    ) {
        val current = EngineStateBridge.getVariable(variable)?.asDisplayString().orEmpty()
        var value by remember(variable) { mutableStateOf(current) }
        OutlinedTextField(
            value = value,
            onValueChange = { next ->
                value = next
                if (WorkspaceVariableScope.isValid(variable)) {
                    EngineStateBridge.pushUpdate(variable, DivVariableValue.Str(next))
                }
            },
            label = { Text(label) },
            placeholder = { if (placeholder.isNotBlank()) Text(placeholder) },
            singleLine = true,
            shape = RoundedCornerShape(12.dp),
            modifier = modifier.fillMaxWidth()
        )
    }

    /**
     * Default ink for the card-authored blocks. A custom block renders inside the host's dark
     * `WorkspaceTheme`, so an unstyled field drew near-white text on a white card; a card may
     * override any of these from `custom_props`, and these are what it gets when it does not.
     */
    object BlockColors {
        val text: Color = Color(0xFF0F172A)
        val placeholder: Color = Color(0xFF94A3B8)
        val surface: Color = Color(0xFFFFFFFF)
        val border: Color = Color(0xFFCBD5E1)
        val icon: Color = Color(0xFF64748B)
    }

    /**
     * A native date/time picker. DivKit 33 has only a text `input`, so the block renders the
     * chosen value and hands the tap to `date://pick`, which suspends on `DatePickerHost`.
     */
    @Composable
    fun DateInputBlock(
        label: String,
        variable: String,
        placeholder: String,
        modifier: Modifier = Modifier,
        currentValue: String = "",
        textColor: Color = BlockColors.text,
        placeholderColor: Color = BlockColors.icon,
        containerColor: Color = BlockColors.surface,
        borderColor: Color = BlockColors.border,
        onPick: () -> Unit
    ) {
        val current = currentValue.ifBlank {
            EngineStateBridge.getVariable(variable)?.asDisplayString().orEmpty()
        }
        // The card owns its colours: a custom block renders inside the host's dark
        // `WorkspaceTheme`, so an unstyled button drew light cyan text on a white card.
        Column(modifier = modifier.fillMaxWidth()) {
            if (label.isNotBlank()) {
                Text(
                    text = label,
                    style = MaterialTheme.typography.labelMedium,
                    color = placeholderColor,
                    modifier = Modifier.padding(bottom = gap(1))
                )
            }
            OutlinedButton(
                onClick = onPick,
                shape = RoundedCornerShape(12.dp),
                border = BorderStroke(1.dp, borderColor),
                colors = ButtonDefaults.outlinedButtonColors(
                    containerColor = containerColor,
                    contentColor = if (current.isBlank()) placeholderColor else textColor,
                ),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(
                    text = current.ifBlank { placeholder.ifBlank { "Select date" } },
                    color = if (current.isBlank()) placeholderColor else textColor,
                    maxLines = 1,
                    softWrap = false,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }

    /** Search field with an inline clear button; DivKit's `input` has no clear affordance. */
    @Composable
    fun SearchInputBlock(
        variable: String,
        placeholder: String,
        modifier: Modifier = Modifier,
        initialValue: String = "",
        debounceMs: Int = 0,
        textColor: Color = BlockColors.text,
        placeholderColor: Color = BlockColors.placeholder,
        containerColor: Color = BlockColors.surface,
        borderColor: Color = BlockColors.border,
        focusedBorderColor: Color = BlockColors.text,
        iconColor: Color = BlockColors.icon,
        onSearch: () -> Unit,
        onClear: () -> Unit
    ) {
        var value by remember(variable) {
            mutableStateOf(
                initialValue.ifBlank {
                    EngineStateBridge.getVariable(variable)?.asDisplayString().orEmpty()
                }
            )
        }
        var armed by remember(variable) { mutableStateOf(false) }
        val currentSearch by rememberUpdatedState(onSearch)

        LaunchedEffect(value, debounceMs) {
            if (debounceMs > 0 && armed) {
                delay(debounceMs.toLong())
                currentSearch()
            }
        }

        OutlinedTextField(
            value = value,
            onValueChange = { next ->
                value = next
                CardVariableSink.write(variable, DivVariableValue.Str(next))
                armed = true
            },
            // `singleLine` constrains what the operator types, not the placeholder: a long hint
            // wrapped to two rows and grew the field.
            placeholder = {
                Text(
                    text = placeholder,
                    maxLines = 1,
                    softWrap = false,
                    overflow = TextOverflow.Ellipsis,
                )
            },
            singleLine = true,
            maxLines = 1,
            shape = RoundedCornerShape(12.dp),
            colors = OutlinedTextFieldDefaults.colors(
                focusedTextColor = textColor,
                unfocusedTextColor = textColor,
                cursorColor = focusedBorderColor,
                focusedContainerColor = containerColor,
                unfocusedContainerColor = containerColor,
                focusedBorderColor = focusedBorderColor,
                unfocusedBorderColor = borderColor,
                focusedPlaceholderColor = placeholderColor,
                unfocusedPlaceholderColor = placeholderColor,
                focusedLeadingIconColor = iconColor,
                unfocusedLeadingIconColor = iconColor,
                focusedTrailingIconColor = iconColor,
                unfocusedTrailingIconColor = iconColor,
            ),
            leadingIcon = {
                Icon(Icons.Default.Search, contentDescription = null)
            },
            trailingIcon = {
                if (value.isNotEmpty()) {
                    IconButton(onClick = {
                        value = ""
                        CardVariableSink.write(variable, DivVariableValue.Str(""))
                        onClear()
                    }) {
                        Icon(Icons.Default.Clear, contentDescription = "Clear search")
                    }
                }
            },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { onSearch() }),
            modifier = modifier.fillMaxWidth()
        )
    }

    @Composable
    fun ScanChips(chunks: List<String>, expected: Int, modifier: Modifier = Modifier) {
        Row(modifier = modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(gap(2))) {
            val total = if (expected > 0) expected else maxOf(chunks.size, 1)
            repeat(total) { index ->
                val filled = index < chunks.size
                Surface(
                    color = if (filled) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant,
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier
                        .weight(1f)
                        .height(8.dp)
                ) {}
            }
        }
    }

    @Composable
    fun QrControls(
        index: Int,
        count: Int,
        modifier: Modifier = Modifier,
        onPrev: () -> Unit,
        onNext: () -> Unit
    ) {
        Row(
            modifier = modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(gap(2))
        ) {
            TextButton(onClick = onPrev, enabled = index > 1, modifier = Modifier.height(48.dp)) { Text("Previous") }
            Text(
                text = "${index.coerceAtLeast(1)} of ${count.coerceAtLeast(1)}",
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.weight(1f),
                textAlign = TextAlign.Center
            )
            TextButton(onClick = onNext, enabled = index < count, modifier = Modifier.height(48.dp)) { Text("Next") }
        }
    }

    @Composable
    fun FloatingAction(label: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
        ExtendedFloatingActionButton(
            onClick = onClick,
            modifier = modifier.height(48.dp),
            containerColor = MaterialTheme.colorScheme.primary,
            contentColor = MaterialTheme.colorScheme.onPrimary
        ) { Text(label, style = MaterialTheme.typography.labelLarge) }
    }

    @Composable
    fun Modal(
        visible: Boolean,
        title: String,
        body: @Composable () -> Unit,
        primaryLabel: String?,
        onPrimary: (() -> Unit)?,
        secondaryLabel: String?,
        onSecondary: (() -> Unit)?
    ) {
        if (!visible) return
        Dialog(onDismissRequest = { onSecondary?.invoke() }) {
            Surface(shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surface) {
                // Long forms (a product, a cart line) exceed the dialog. Bound the sheet and let
                // the body scroll so the action row stays reachable.
                Column(Modifier.padding(gap(GUTTER / STEP)).fillMaxHeight(0.90f)) {
                    Title(title)
                    Spacer(Modifier.height(gap(4)))
                    Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) { body() }
                    Spacer(Modifier.height(gap(4)))
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                        if (secondaryLabel != null) {
                            TextButton(onClick = { onSecondary?.invoke() }, modifier = Modifier.height(48.dp)) {
                                Text(secondaryLabel)
                            }
                        }
                        if (primaryLabel != null) {
                            Button(
                                onClick = { onPrimary?.invoke() },
                                modifier = Modifier.height(48.dp)
                            ) { Text(primaryLabel) }
                        }
                    }
                }
            }
        }
    }

    /**
     * A bottom sheet, in whichever surface is already open.
     *
     * A card's root block may itself be a sheet: when a host `ModalBottomSheet` is already
     * showing this card, the block contributes only its header and body. Opened standalone it
     * brings its own sheet. It never opens a `Dialog` — a centred dialog over a dimmed sheet
     * reads as a floating panel, not a sheet.
     */
    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    fun SheetShell(visible: Boolean, title: String, body: @Composable () -> Unit, onDismiss: () -> Unit) {
        if (!visible) return
        if (LocalInsideModalSheet.current) {
            SheetShellContent(title, body, onDismiss)
            return
        }
        ModalBottomSheet(
            onDismissRequest = onDismiss,
            sheetState = rememberModalBottomSheetState(),
            contentWindowInsets = { BottomSheetDefaults.windowInsets },
            shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
            containerColor = MaterialTheme.colorScheme.surface,
        ) {
            SyncSheetDialogBars(MaterialTheme.colorScheme.surface)
            SheetShellContent(title, body, onDismiss)
        }
    }

    @Composable
    private fun SheetShellContent(title: String, body: @Composable () -> Unit, onDismiss: () -> Unit) {
        Column(
            Modifier
                .fillMaxWidth()
                .heightIn(max = rememberMaxSheetHeight())
                .padding(gap(GUTTER / STEP))
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Title(title, Modifier.weight(1f))
                IconButton(onClick = onDismiss, modifier = Modifier.height(48.dp)) {
                    Icon(Icons.Default.Close, contentDescription = "Close")
                }
            }
            Spacer(Modifier.height(gap(4)))
            Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) { body() }
        }
    }

    @Composable
    fun Toast(text: String, modifier: Modifier = Modifier) {
        if (text.isBlank()) return
        Surface(
            color = MaterialTheme.colorScheme.inverseSurface,
            shape = RoundedCornerShape(50),
            modifier = modifier
        ) {
            Text(
                text = text,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.inverseOnSurface,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = gap(4), vertical = gap(2))
            )
        }
    }

    /**
     * A camera frame, not a blank panel: a live preview when the permission and hardware allow
     * it, otherwise the card's `unavailable_copy` plus a way to reach the full-screen camera.
     */
    @Composable
    fun Viewfinder(
        hint: String,
        mode: String = "both",
        unavailableCopy: String = "",
        modifier: Modifier = Modifier,
        active: Boolean = true,
        onScanned: (String) -> Unit = {},
        onFallback: () -> Unit = {},
    ) {
        CameraViewfinder(
            mode = mode,
            hint = hint,
            unavailableCopy = unavailableCopy,
            modifier = modifier,
            active = active,
            onScanned = onScanned,
            onFallback = onFallback,
        )
    }

    @Composable
    fun Spinner(caption: String, modifier: Modifier = Modifier) {
        Row(modifier = modifier, verticalAlignment = Alignment.CenterVertically) {
            CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
            Spacer(Modifier.width(gap(3)))
            Label(caption)
        }
    }
}

fun JsonObject.items(key: String = "items"): List<JsonObject> =
    this[key]?.let { runCatching { it.jsonArray }.getOrNull() }?.mapNotNull { it as? JsonObject } ?: emptyList()

fun JsonObject.text(key: String, fallback: String = ""): String =
    this[key]?.jsonPrimitive?.contentOrNull ?: fallback

fun JsonObject.number(key: String, fallback: Double = 0.0): Double =
    this[key]?.jsonPrimitive?.contentOrNull?.toDoubleOrNull() ?: fallback

fun JsonObject.flag(key: String, fallback: Boolean = false): Boolean =
    this[key]?.jsonPrimitive?.contentOrNull?.toBooleanStrictOrNull() ?: fallback
