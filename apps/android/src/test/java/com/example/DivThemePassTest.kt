package com.example

import engine.divkit.DivDocument
import engine.divkit.DivThemePass
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * DivKit 33 has no `button` node and a `DivCustom` only receives `custom_props`, so both shapes
 * have to be rewritten before the document reaches `Div2View`. These are the rewrites that made
 * cards render but every button inert.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class DivThemePassTest {

    private fun document(vararg items: JSONObject): JSONObject {
        val list = JSONArray()
        items.forEach { list.put(it) }
        return JSONObject().put(
            "states",
            JSONArray().put(
                JSONObject()
                    .put("state_id", 0)
                    .put("div", JSONObject().put("type", "container").put("items", list))
            )
        )
    }

    private fun firstItem(card: JSONObject): JSONObject =
        card.getJSONArray("states").getJSONObject(0).getJSONObject("div")
            .getJSONArray("items").getJSONObject(0)

    @Test
    fun `button shorthand becomes the Compose button block`() {
        val button = JSONObject()
            .put("type", "button")
            .put("id", "nav_scanner")
            .put("text", "Scanner")
            .put("subtitle", "Scan a code")
            .put("background_color", "#10B981")
            .put("corner_radius", 10)
            .put("action", JSONObject().put("url", "nav://push?id=tool_scanner"))

        val node = firstItem(DivDocument.normalizeDocument(document(button)))

        assertEquals("custom", node.getString("type"))
        assertEquals("button", node.getString("custom_type"))
        assertEquals("nav_scanner", node.getString("id"))
        val props = node.getJSONObject("custom_props")
        assertEquals("Scanner", props.getString("text"))
        assertEquals("Scan a code", props.getString("subtitle"))
        assertEquals("nav://push?id=tool_scanner", props.getJSONObject("action").getString("url"))
        assertFalse("the block reads text from custom_props", node.has("text"))
        assertFalse("the block paints its own surface", node.has("background"))
    }

    @Test
    fun `custom block actions reach the block through custom_props`() {
        val actions = JSONArray().put(JSONObject().put("url", "local-db://op/db.query"))
        val custom = JSONObject()
            .put("type", "custom")
            .put("custom_type", "fab")
            .put("actions", actions)

        val props = firstItem(DivDocument.normalizeDocument(document(custom))).getJSONObject("custom_props")

        assertEquals(
            "local-db://op/db.query",
            props.getJSONArray("actions").getJSONObject(0).getString("url")
        )
    }

    @Test
    fun `light theme maps hex literals inside a text colour expression`() {
        val text = JSONObject()
            .put("type", "text")
            .put("text", "STATUS")
            .put("text_color", "@{active ? '#F8FAFC' : '#38BDF8'}")

        val card = DivThemePass.apply(DivDocument.normalizeDocument(document(text)), isDark = false)
        val color = firstItem(card).getString("text_color")

        // Every literal is palette-mapped, not just a leading colour: an unmapped near-white
        // branch painted white text on the light surface.
        assertFalse("unmapped near-white literal in $color", color.contains("#F8FAFC"))
        assertFalse("unmapped accent literal in $color", color.contains("#38BDF8"))
        assertTrue("the expression is still an expression: $color", color.startsWith("@{active ?"))
    }
}
