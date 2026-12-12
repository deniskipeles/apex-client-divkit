package engine.divkit

import org.json.JSONArray
import org.json.JSONObject

/**
 * The only edit made to a card before DivKit renders it: the envelope.
 *
 * A bundle entry is either `{"card": …}` or a bare document, and DivKit requires a `log_id` plus a
 * `states` list. Everything else — colours, spacing, layout, node types — is the author's and goes
 * to `Div2View` untouched, so a card renders here exactly as it does in the DivKit playground.
 */
internal object DivDocument {

    fun parseCard(json: String): JSONObject? {
        val root = runCatching { JSONObject(json) }.getOrNull() ?: return null
        return normalizeDocument(root.optJSONObject("card") ?: root)
    }

    /** Fills in the card envelope and mirrors node actions into `custom_props` for blocks. */
    fun normalizeDocument(card: JSONObject): JSONObject {
        val document = if (card.has("states")) {
            JSONObject(card.toString()).apply { if (!has("log_id")) put("log_id", LOG_ID) }
        } else {
            val node = JSONObject(card.toString())
            val variables = node.remove("variables")
            JSONObject()
                .put("log_id", LOG_ID)
                .apply { if (variables != null) put("variables", variables) }
                .put("states", JSONArray().put(JSONObject().put("state_id", 0).put("div", node)))
        }
        mirrorCustomActions(document)
        return document
    }

    /**
     * `DivCustom` hands a block its `custom_props` and nothing else, so an `action` sitting on the
     * node would never reach the block. This is a dispatch shim, not a visual rewrite: the node
     * keeps its own `action`/`actions` and DivKit still owns everything else.
     */
    private fun mirrorCustomActions(value: Any?) {
        when (value) {
            is JSONArray -> for (i in 0 until value.length()) mirrorCustomActions(value.opt(i))
            is JSONObject -> {
                val isCustom = value.optString("type") == "custom"
                if (isCustom) {
                    val props = value.optJSONObject("custom_props")?.let { JSONObject(it.toString()) }
                        ?: JSONObject()
                    if (!props.has("actions") && value.has("actions")) props.put("actions", value.opt("actions"))
                    if (!props.has("action") && value.has("action")) props.put("action", value.opt("action"))
                    value.put("custom_props", props)
                }
                for (key in value.keys()) {
                    // A custom block's own action props were just mirrored; walking them again
                    // only re-reads the copy. Everything else is a child node or a nested
                    // document — `sdui_nav` pages, `json_list` row cards, sheet bodies — and its
                    // custom blocks need the same shim.
                    if (isCustom && (key == "action" || key == "actions")) continue
                    mirrorCustomActions(value.opt(key))
                }
            }
        }
    }

    private const val LOG_ID = "apex_card"
}
