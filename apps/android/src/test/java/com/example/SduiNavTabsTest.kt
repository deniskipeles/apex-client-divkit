package com.example

import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.example.ui.theme.MyApplicationTheme
import engine.ui.SduiCustomBlocks
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A card's tab bar. Every visited tab stays mounted, so switching back to one must show it again
 * rather than leaving the user on the last tab they opened.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class SduiNavTabsTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun page(id: String, label: String): JsonObject = buildJsonObject {
        put("id", id)
        putJsonObject("div") {
            put("type", "container")
            putJsonObject("height") { put("type", "match_parent") }
            putJsonArray("items") {
                addJsonObject {
                    put("type", "text")
                    put("text", "$label page")
                }
            }
        }
    }

    private fun navProps(): JsonObject = buildJsonObject {
        put("initial", "pos")
        putJsonArray("cards") {
            add(page("pos", "POS"))
            add(page("inventory", "Inventory"))
            add(page("sales", "Sales"))
        }
        putJsonArray("tabs") {
            for ((id, label) in listOf("pos" to "POS", "inventory" to "Inventory", "sales" to "Sales")) {
                addJsonObject {
                    put("id", id)
                    put("label", label)
                }
            }
        }
    }

    private fun visibleTexts(): List<String> {
        val texts = mutableListOf<String>()
        collectVisible(compose.activity.window.decorView, true, texts)
        return texts
    }

    private fun collectVisible(view: View, parentVisible: Boolean, texts: MutableList<String>) {
        val shown = parentVisible && view.visibility == View.VISIBLE
        if (view is TextView && shown) view.text?.toString()?.let { texts.add(it) }
        if (view is ViewGroup) for (index in 0 until view.childCount) {
            collectVisible(view.getChildAt(index), shown, texts)
        }
    }

    private fun clickTab(id: String) {
        compose.onNodeWithTag("sdui_nav_tab_$id").performClick()
        compose.waitForIdle()
    }

    @Test
    fun backReturnsToTheStartTab() {
        compose.setContent {
            MyApplicationTheme {
                SduiCustomBlocks.Content(
                    customType = "sdui_nav",
                    props = navProps(),
                    variables = emptyMap(),
                    dispatch = { _, _ -> },
                )
            }
        }
        compose.waitForIdle()
        clickTab("sales")
        assertTrue("sales did not open: ${visibleTexts()}", visibleTexts().contains("Sales page"))

        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
        assertTrue("back did not return to the start tab: ${visibleTexts()}", visibleTexts().contains("POS page"))
    }

    @Test
    fun revisitingAVisitedTabShowsItAgain() {
        compose.setContent {
            MyApplicationTheme {
                SduiCustomBlocks.Content(
                    customType = "sdui_nav",
                    props = navProps(),
                    variables = emptyMap(),
                    dispatch = { _, _ -> },
                )
            }
        }
        compose.waitForIdle()
        assertTrue("start page missing: ${visibleTexts()}", visibleTexts().contains("POS page"))

        clickTab("inventory")
        assertTrue("inventory did not open: ${visibleTexts()}", visibleTexts().contains("Inventory page"))

        clickTab("sales")
        assertTrue("sales did not open: ${visibleTexts()}", visibleTexts().contains("Sales page"))

        // The reported bug: a page that had already been visited could not be shown again.
        clickTab("pos")
        assertTrue("pos was unreachable: ${visibleTexts()}", visibleTexts().contains("POS page"))

        clickTab("inventory")
        assertTrue("inventory was unreachable: ${visibleTexts()}", visibleTexts().contains("Inventory page"))

        assertEquals(
            "more than one page is on screen: ${visibleTexts()}",
            1,
            visibleTexts().count { it.endsWith(" page") },
        )
    }
}
