package engine.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import com.example.ui.theme.Typography

/**
 * The palette the workspace surface is authored against.
 *
 * A workspace is its own app: a card is a self-contained DivKit document with its own colours, so
 * a `custom` block must not follow the terminal's light/dark setting — a dark-authored card would
 * otherwise flip to the light palette and stop matching the DivKit playground. Blocks read these
 * colours; a card overrides them through its own `custom_props`.
 */
/** The canvas behind a card. A card paints its own background; this fills transparent areas. */
val WorkspaceCanvas = Color(0xFF0B1120)

private val WorkspaceColorScheme = darkColorScheme(
    primary = Color(0xFF38BDF8),
    onPrimary = Color(0xFF0F172A),
    secondary = Color(0xFF818CF8),
    onSecondary = Color(0xFF0F172A),
    tertiary = Color(0xFF34D399),
    background = WorkspaceCanvas,
    onBackground = Color(0xFFF8FAFC),
    surface = Color(0xFF152033),
    onSurface = Color(0xFFF8FAFC),
    surfaceVariant = Color(0xFF1E293B),
    onSurfaceVariant = Color(0xFF94A3B8),
    outline = Color(0xFF334155),
)

@Composable
fun WorkspaceTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = WorkspaceColorScheme, typography = Typography, content = content)
}
