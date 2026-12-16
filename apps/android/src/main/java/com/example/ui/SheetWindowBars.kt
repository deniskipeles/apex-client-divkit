package com.example.ui

import android.os.Build
import android.view.Window
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat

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
        WindowCompat.setDecorFitsSystemWindows(window, false)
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
