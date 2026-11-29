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

    /**
     * A bundle entry is either the `{"card": …}` envelope or a bare document. Returns null when
     * the payload is not JSON at all, so the caller keeps the card already on screen.
     */
    fun parseCard(json: String, isDark: Boolean): JSONObject? {
        val root = runCatching { JSONObject(json) }.getOrNull() ?: return null
        val card = root.optJSONObject("card") ?: root
        return DivThemePass.apply(normalize(card), isDark)
    }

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
        val ownSurface = adaptedSurface(node, isDark) ?: inheritedSurface

        for (key in node.keys()) {
            val child = node.opt(key)
            out.put(
                key,
                when (key) {
                    "custom_props" -> child
                    "background" -> adaptBackgrounds(child, isDark)
                    "border" -> adaptBorder(child, isDark)
                    "text_color", "hint_color" -> adaptColor(child, isDark, ownSurface, text = true)
                    "placeholder_color" -> adaptColor(child, isDark, ownSurface, text = false)
                    "delimiter_style" -> adaptDelimiter(child, isDark)
                    else -> adapt(child, isDark, ownSurface)
                },
            )
        }
        return out
    }

    private fun adaptedSurface(node: JSONObject, isDark: Boolean): String? {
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
        // An expression resolves to a colour at render time; DivKit owns it from there.
        if (raw.startsWith("@{") || !raw.startsWith("#")) return value
        val adapted = when {
            border -> adaptBorderColorForTheme(raw, isDark)
            text -> adaptTextColorForTheme(raw, isDark, surfaceHex)
            else -> adaptSurfaceColorForTheme(raw, isDark)
        }
        return adapted.toHex()
    }

    private fun Color.toHex(): String = String.format("#%06X", 0xFFFFFF and toArgb())
}
