package com.example.ui

import android.os.Build
import android.view.Window
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat

/**
 * The tallest a sheet body may grow: ⅞ of the window, leaving the ⅛ gap a bottom sheet keeps
 * above itself.
 *
 * This caps the sheet *content*, not the sheet: a `Modifier.fillMaxHeight(…)` on the
 * `ModalBottomSheet` sizes the container, and a sized container has no smaller anchor to open at,
 * so every sheet appeared fully expanded with no drag handle to pull. With the content capped the
 * sheet opens partially and drags up to ⅞.
 */
@Composable
fun rememberMaxSheetHeight(): Dp =
    (LocalConfiguration.current.screenHeightDp * 0.875f).dp

/**
 * Aligns a ModalBottomSheet's Dialog window with the sheet surface so 3-button
 * navigation does not paint a mismatched contrast bar under dark sheets.
 */
@Composable
fun SyncSheetDialogBars(surfaceColor: Color) {
    val view = LocalView.current
    SideEffect {
        val window: Window = (view.parent as? DialogWindowProvider)?.window ?: return@SideEffect
        val lightSurface = surfaceColor.luminance() > 0.5f
        window.navigationBarColor = surfaceColor.toArgb()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }
        WindowCompat.getInsetsController(window, view).apply {
            isAppearanceLightNavigationBars = lightSurface
            isAppearanceLightStatusBars = lightSurface
        }
    }
}
