package com.example

import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import com.example.ui.theme.SduiDarkColorScheme
import com.example.ui.theme.SduiLightColorScheme
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The schemes must fill the Material 3 roles the app actually paints with. A role left unset
 * silently falls back to the M3 baseline palette, which is how the navigation bar ended up with
 * the lavender `#E8DEF8` indicator while `primary` was blue.
 */
class ThemeTokensTest {

    /** M3 baseline `secondaryContainer` (the navigation indicator) and `surfaceVariant`. */
    private val baseline = lightColorScheme()

    private fun contrast(a: Color, b: Color): Float {
        val hi = maxOf(a.luminance(), b.luminance()) + 0.05f
        val lo = minOf(a.luminance(), b.luminance()) + 0.05f
        return hi / lo
    }

    @Test
    fun `light scheme overrides every container role`() {
        assertNotEquals(baseline.primaryContainer, SduiLightColorScheme.primaryContainer)
        assertNotEquals(baseline.secondaryContainer, SduiLightColorScheme.secondaryContainer)
        assertNotEquals(baseline.surfaceContainerLow, SduiLightColorScheme.surfaceContainerLow)
        assertNotEquals(baseline.outlineVariant, SduiLightColorScheme.outlineVariant)
        assertNotEquals(Color(0xFFE8DEF8), SduiLightColorScheme.secondaryContainer)
    }

    @Test
    fun `dark scheme keeps the baseline purple out of the navigation pill`() {
        assertNotEquals(Color(0xFFE8DEF8), SduiDarkColorScheme.secondaryContainer)
        assertNotEquals(baseline.secondaryContainer, SduiDarkColorScheme.secondaryContainer)
    }

    @Test
    fun `light surfaces separate a card from the page behind it`() {
        // A surfaceVariant within a hair of white made every card outline the only cue.
        assertTrue(
            contrast(SduiLightColorScheme.surface, SduiLightColorScheme.surfaceVariant) > 1.1f
        )
        assertTrue(
            contrast(SduiLightColorScheme.surface, SduiLightColorScheme.background) > 1.05f
        )
        assertTrue(contrast(SduiLightColorScheme.onSurface, SduiLightColorScheme.surface) > 7f)
    }

    @Test
    fun `dark scheme is legible text on its own containers`() {
        assertTrue(contrast(SduiDarkColorScheme.onSurface, SduiDarkColorScheme.surface) > 7f)
        assertTrue(
            contrast(SduiDarkColorScheme.onPrimaryContainer, SduiDarkColorScheme.primaryContainer) > 4.5f
        )
    }
}
