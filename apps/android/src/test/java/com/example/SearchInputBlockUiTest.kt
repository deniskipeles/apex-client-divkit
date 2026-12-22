package com.example

import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import engine.ui.SduiLayoutBlocks
import engine.ui.WorkspaceTheme
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The search field is a `custom` block, so it renders inside the host's dark `WorkspaceTheme`
 * rather than inside the card's own colours. Two consequences shipped as bugs: a long placeholder
 * wrapped to a second row (growing the field) and the typed text inherited near-white ink on a
 * white card.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w411dp-h891dp-xhdpi")
class SearchInputBlockUiTest {

    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun aLongPlaceholderStaysOnOneRow() {
        val placeholder = "Search member, ref or notes"
        composeRule.setContent {
            WorkspaceTheme {
                SduiLayoutBlocks.SearchInputBlock(
                    variable = "chama.tx_search",
                    placeholder = placeholder,
                    // Narrow enough that the hint cannot fit: the old `Text(placeholder)` wrapped.
                    modifier = Modifier.width(180.dp),
                    onSearch = {},
                    onClear = {},
                )
            }
        }

        val height = composeRule.onNodeWithText(placeholder, useUnmergedTree = true)
            .getUnclippedBoundsInRoot()
            .height
        // One line of 16sp body text is ~24dp; a wrapped second row doubles it.
        assertTrue("placeholder rendered $height tall", height < 32.dp)
    }

    @Test
    fun theFieldsInkIsDarkOnALightSurface() {
        assertTrue("text ink is not dark", SduiLayoutBlocks.BlockColors.text.luminance() < 0.25f)
        assertTrue("surface is not light", SduiLayoutBlocks.BlockColors.surface.luminance() > 0.8f)
        assertTrue("placeholder ink is unreadable", SduiLayoutBlocks.BlockColors.placeholder.luminance() < 0.6f)
    }
}
