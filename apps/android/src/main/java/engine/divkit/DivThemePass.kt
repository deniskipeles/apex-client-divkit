package engine.divkit

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import com.yandex.divkit.multiplatform.adaptBorderColorForTheme
import com.yandex.divkit.multiplatform.adaptSurfaceColorForTheme
import com.yandex.divkit.multiplatform.adaptTextColorForTheme
import org.json.JSONArray
import org.json.JSONObject

/** Turns the workspace bundle's card JSON into the DivKit document DivKit renders. */
internal object DivDocument {

    /** Fields the `button` Compose block reads; none of them is a DivKit node property. */
    private val BUTTON_PROP_KEYS = listOf(
        "text",
        "subtitle",
        "icon",
        "background_color",
        "text_color",
        "corner_radius",
        "font_size",
        "text_alignment_horizontal",
        "action",
        "actions",
    )

    /**
     * A bundle entry is either the `{"card": …}` envelope or a bare document. Returns null when
     * the payload is not JSON at all, so the caller keeps the card already on screen.
     */
    fun parseCard(json: String, isDark: Boolean): JSONObject? {
        val root = runCatching { JSONObject(json) }.getOrNull() ?: return null
        val card = root.optJSONObject("card") ?: root
        return DivThemePass.apply(normalizeDocument(card), isDark)
    }

    /**
     * Fills in the card envelope and rewrites kit shorthands. Custom blocks host their own
     * DivKit content (nav pages, `json_list` row cards), so those documents pass through here
     * too — the top-level parse cannot see inside `custom_props`.
     */
    fun normalizeDocument(card: JSONObject): JSONObject =
        normalizeTree(normalize(card), parentOrientation = null) as JSONObject

    /**
     * DivKit wants a card: a `log_id` and a `states` list. Bundles ship the envelope, tool cards
     * ship a bare node, and neither always carries a `log_id`, so the shape is filled in here
     * instead of in every authored file.
     */
    private fun normalize(card: JSONObject): JSONObject {
        if (card.has("states")) {
            return JSONObject(card.toString()).apply { if (!has("log_id")) put("log_id", "apex_card") }
        }
        val node = JSONObject(card.toString())
        val variables = node.remove("variables")
        return JSONObject()
            .put("log_id", "apex_card")
            .apply { if (variables != null) put("variables", variables) }
            .put("states", JSONArray().put(JSONObject().put("state_id", 0).put("div", node)))
    }

    /**
     * Converts shorthand properties emitted by older generators (`background_color`,
     * `corner_radius`, `item_spacing` on containers, top-level `weight`, `image.size`/`tint`)
     * into standard DivKit 33 schema properties so `Div2View` renders every card cleanly.
     */
    private fun normalizeTree(value: Any?, parentOrientation: String?): Any? = when (value) {
        is JSONArray -> JSONArray().also { out ->
            for (i in 0 until value.length()) out.put(normalizeTree(value.opt(i), parentOrientation))
        }
        is JSONObject -> normalizeNode(value, parentOrientation)
        else -> value
    }

    private fun normalizeNode(raw: JSONObject, parentOrientation: String?): JSONObject {
        val type = raw.optString("type")
        val out = JSONObject()
        val ownOrientation = raw.optString("orientation").ifBlank { "vertical" }

        for (key in raw.keys()) {
            val child = raw.opt(key)
            // Never rewrite inside custom_props; Compose blocks consume their own props.
            if (key == "custom_props") {
                out.put(key, child)
                continue
            }
            out.put(
                key,
                when (key) {
                    "items" -> normalizeItems(
                        child as? JSONArray,
                        if (type == "container") ownOrientation else null,
                        if (type == "container") raw.optInt("item_spacing", 0) else 0
                    )
                    "div" -> normalizeTree(child, null)
                    else -> normalizeTree(child, null)
                }
            )
        }

        // background_color -> background: [{ type: "solid", color }]
        val bgColor = out.optString("background_color").takeIf { it.isNotBlank() }
        if (bgColor != null && !out.has("background")) {
            out.put("background", JSONArray().put(JSONObject().put("type", "solid").put("color", bgColor)))
        }

        // corner_radius -> border.corner_radius
        if (out.has("corner_radius")) {
            val radius = out.optInt("corner_radius", -1)
            if (radius >= 0) {
                val border = out.optJSONObject("border")?.let { JSONObject(it.toString()) } ?: JSONObject()
                if (!border.has("corner_radius")) border.put("corner_radius", radius)
                out.put("border", border)
            }
        }

        // Top-level `weight` on container children -> weighted match_parent dimension
        if (out.has("weight") && parentOrientation != null && type.isNotBlank()) {
            val w = out.optDouble("weight", 1.0)
            if (w > 0.0) {
                val axis = if (parentOrientation == "horizontal") "width" else "height"
                if (!out.has(axis)) {
                    out.put(axis, JSONObject().put("type", "match_parent").put("weight", w))
                }
            }
        }

        // `type: "button"` is a kit shorthand; DivKit has no such node and drops it, which
        // silently removes every generated button. It becomes the Compose `button` block:
        // DivBase layout stays on the outer node, the block's own fields move into custom_props.
        if (out.optString("type") == "button") {
            val props = JSONObject()
            for (key in BUTTON_PROP_KEYS) {
                if (out.has(key)) props.put(key, out.remove(key))
            }
            // The block sizes itself from custom_props, so the node's dimensions travel with it.
            for (key in listOf("width", "height")) {
                if (out.has(key)) props.put(key, out.opt(key))
            }
            // The surface is painted by the block; a DivKit background behind it would square
            // off the block's rounded corners.
            if (bgColor != null) out.remove("background")
            out.put("type", "custom")
            out.put("custom_type", "button")
            out.put("custom_props", props)
        }

        // DivCustom ignores `action`/`actions`; the adapter only forwards custom_props, so a
        // block whose actions sit on the node would never fire. Mirror them inward.
        if (out.optString("type") == "custom") {
            val props = out.optJSONObject("custom_props")?.let { JSONObject(it.toString()) } ?: JSONObject()
            if (!props.has("actions") && out.has("actions")) props.put("actions", out.opt("actions"))
            if (!props.has("action") && out.has("action")) props.put("action", out.opt("action"))
            out.put("custom_props", props)
        }

        // DivImage shorthands: size, preview_height, tint
        if (type == "image") {
            val size = out.optInt("size", 0)
            if (size > 0) {
                if (!out.has("width")) out.put("width", JSONObject().put("type", "fixed").put("value", size))
                if (!out.has("height")) out.put("height", JSONObject().put("type", "fixed").put("value", size))
            }
            val previewH = out.optInt("preview_height", 0)
            if (previewH > 0 && !out.has("height")) {
                out.put("height", JSONObject().put("type", "fixed").put("value", previewH))
            }
            val tint = out.optString("tint").takeIf { it.isNotBlank() }
            if (tint != null && !out.has("tint_color")) {
                out.put("tint_color", tint)
            }
        }

        return out
    }

    private fun normalizeItems(items: JSONArray?, orientation: String?, itemSpacing: Int): JSONArray? {
        items ?: return null
        val out = JSONArray()
        for (i in 0 until items.length()) {
            val item = normalizeTree(items.opt(i), orientation)
            if (item is JSONObject && itemSpacing > 0 && i > 0) {
                val margins = item.optJSONObject("margins")?.let { JSONObject(it.toString()) } ?: JSONObject()
                val edge = if (orientation == "horizontal") "left" else "top"
                if (!margins.has(edge)) margins.put(edge, itemSpacing)
                item.put("margins", margins)
            }
            out.put(item)
        }
        return out
    }
}

/**
 * Applies the light/dark palette to a card.
 *
 * DivKit paints the colours a document declares. The cards are authored once, for a slate
 * surface, so the same mapping the Compose renderer used is applied to the document instead —
 * one place, every node type, and no per-node theming in the renderer.
 */
internal object DivThemePass {

    fun apply(card: JSONObject, isDark: Boolean): JSONObject =
        adapt(card, isDark, surfaceHex = null) as JSONObject

    private fun adapt(value: Any?, isDark: Boolean, surfaceHex: String?): Any? = when (value) {
        is JSONObject -> adaptObject(value, isDark, surfaceHex)
        is JSONArray -> JSONArray().also { out ->
            for (i in 0 until value.length()) out.put(adapt(value.opt(i), isDark, surfaceHex))
        }
        else -> value
    }

    private fun adaptObject(node: JSONObject, isDark: Boolean, inheritedSurface: String?): JSONObject {
        // `custom_props` belongs to a Compose block, which themes itself. Adapting here too would
        // apply the palette twice and darken an already-darkened colour.
        val out = JSONObject()
        val ownSurface = adaptedSurface(node) ?: inheritedSurface

        for (key in node.keys()) {
            val child = node.opt(key)
            out.put(
                key,
                when (key) {
                    "custom_props" -> child
                    "background" -> adaptBackgrounds(child, isDark)
                    "background_color" -> adaptColor(child, isDark, null, text = false)
                    "border" -> adaptBorder(child, isDark)
                    "text_color", "hint_color", "tint_color" -> adaptColor(child, isDark, ownSurface, text = true)
                    "placeholder_color" -> adaptColor(child, isDark, ownSurface, text = false)
                    "delimiter_style" -> adaptDelimiter(child, isDark)
                    else -> adapt(child, isDark, ownSurface)
                },
            )
        }
        return out
    }

    private fun adaptedSurface(node: JSONObject): String? {
        node.optString("background_color").takeIf { it.isNotBlank() }?.let { return it }
        val background = node.optJSONArray("background") ?: return null
        for (i in 0 until background.length()) {
            val entry = background.optJSONObject(i) ?: continue
            if (entry.optString("type") == "solid" && entry.has("color")) return entry.optString("color")
        }
        return null
    }

    private fun adaptBackgrounds(value: Any?, isDark: Boolean): Any? {
        val array = value as? JSONArray ?: return value
        return JSONArray().also { out ->
            for (i in 0 until array.length()) {
                val entry = array.optJSONObject(i)
                if (entry == null || entry.optString("type") != "solid" || !entry.has("color")) {
                    out.put(adapt(array.opt(i), isDark, null))
                    continue
                }
                val adapted = JSONObject(entry.toString())
                adapted.put("color", adaptColor(entry.opt("color"), isDark, null, text = false))
                out.put(adapted)
            }
        }
    }

    private fun adaptBorder(value: Any?, isDark: Boolean): Any? {
        val border = value as? JSONObject ?: return value
        val out = JSONObject(border.toString())
        border.optJSONObject("stroke")?.let { stroke ->
            if (stroke.has("color")) {
                val adaptedStroke = JSONObject(stroke.toString())
                adaptedStroke.put("color", adaptColor(stroke.opt("color"), isDark, null, text = false, border = true))
                out.put("stroke", adaptedStroke)
            }
        }
        return out
    }

    private fun adaptDelimiter(value: Any?, isDark: Boolean): Any? {
        val style = value as? JSONObject ?: return value
        if (!style.has("color")) return value
        val out = JSONObject(style.toString())
        out.put("color", adaptColor(style.opt("color"), isDark, null, text = false, border = true))
        return out
    }

    private fun adaptColor(
        value: Any?,
        isDark: Boolean,
        surfaceHex: String?,
        text: Boolean,
        border: Boolean = false,
    ): Any? {
        val raw = value as? String ?: return value
        // An expression resolves to a colour at render time; DivKit owns it from there. A text
        // colour picked inside one (`@{active ? '#F8FAFC' : '#38BDF8'}`) still has to survive a
        // light surface, so each quoted hex literal is adapted in place.
        if (raw.startsWith("@{")) {
            if (isDark || !text) return value
            return EXPR_HEX_LITERAL.replace(raw) { match ->
                val hex = match.groupValues[1]
                "'" + adaptTextColorForTheme(hex, isDark = false, surfaceHex = surfaceHex).toHex() + "'"
            }
        }
        if (!raw.startsWith("#")) return value
        val adapted = when {
            border -> adaptBorderColorForTheme(raw, isDark)
            text -> adaptTextColorForTheme(raw, isDark, surfaceHex)
            else -> adaptSurfaceColorForTheme(raw, isDark)
        }
        return adapted.toHex()
    }

    private val EXPR_HEX_LITERAL = Regex("'(#[0-9A-Fa-f]{6})'")

    private fun Color.toHex(): String = String.format("#%06X", 0xFFFFFF and toArgb())
}
