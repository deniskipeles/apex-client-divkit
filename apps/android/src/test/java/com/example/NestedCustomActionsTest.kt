package com.example

import engine.divkit.DivDocument
import engine.workspace.WorkspaceRepository
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * `DivCustom` hands a block its `custom_props` only, so a node-level `actions` has to be mirrored
 * into them. Cards nest documents (a `sdui_nav` page, a `json_list` row card, a sheet body), and
 * the shim used to stop at the outer block — a viewfinder inside a nav page then scanned, beeped
 * and dropped every chunk because its `doc.append` chain never reached it.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class NestedCustomActionsTest {

    @Test
    fun actionsInsideANavPageReachTheNestedBlock() {
        val normalized = DivDocument.normalizeDocument(cardWithNestedActions())

        val page = nestedBlock(normalized, "cards")
        val props = page.getJSONObject("custom_props")
        assertTrue("actions must be mirrored into custom_props", props.has("actions"))
        assertEquals(
            "local-db://op/doc.append",
            props.getJSONArray("actions").getJSONObject(0).getString("url"),
        )
    }

    @Test
    fun actionsInsideAJsonListRowCardAreMirroredToo() {
        val card = JSONObject(
            """
            {
              "type": "custom",
              "custom_type": "json_list",
              "custom_props": {
                "row_card": {
                  "type": "custom",
                  "custom_type": "numpad",
                  "action": { "url": "app://noop" }
                }
              }
            }
            """.trimIndent()
        )

        val row = DivDocument.normalizeDocument(card)
            .getJSONArray("states").getJSONObject(0).getJSONObject("div")
            .getJSONObject("custom_props").getJSONObject("row_card")

        assertEquals("app://noop", row.getJSONObject("custom_props").getJSONObject("action").getString("url"))
    }

    @Test
    fun aBlockThatDeclaresItsOwnActionsKeepsThem() {
        val card = JSONObject(
            """
            {
              "type": "custom",
              "custom_type": "camera_viewfinder",
              "custom_props": { "actions": [ { "url": "local-db://op/doc.unpack" } ] },
              "actions": [ { "url": "tools://beeper/beep" } ]
            }
            """.trimIndent()
        )

        val props = DivDocument.normalizeDocument(card)
            .getJSONArray("states").getJSONObject(0).getJSONObject("div")
            .getJSONObject("custom_props")

        assertEquals(
            "local-db://op/doc.unpack",
            props.getJSONArray("actions").getJSONObject(0).getString("url"),
        )
    }

    @Test
    fun normalizingTwiceDoesNotDuplicateTheMirror() {
        val twice = DivDocument.normalizeDocument(DivDocument.normalizeDocument(cardWithNestedActions()))

        val props = nestedBlock(twice, "cards").getJSONObject("custom_props")
        assertEquals(1, props.getJSONArray("actions").length())
        assertEquals(
            "local-db://op/doc.append",
            props.getJSONArray("actions").getJSONObject(0).getString("url"),
        )
    }

    @Test
    fun thePackagedCustomerReceiptsViewfinderCarriesItsChunkChain() {
        val bundle = WorkspaceRepository.loadAll(filesDir = null).bundles
            .first { it.id == "customer_pos" }
        val card = bundle.cards.first { it.name == "cust_receipts" }.body
        val document = requireNotNull(DivDocument.parseCard(card.toString()))

        val viewfinder = findCustom(document, "camera_viewfinder")
        val props = viewfinder.getJSONObject("custom_props")
        assertEquals(2, props.getJSONArray("actions").length())
        assertEquals(
            "local-db://op/doc.append",
            props.getJSONArray("actions").getJSONObject(0).getString("url"),
        )
    }

    private fun findCustom(node: Any?, name: String): JSONObject =
        findCustomOrNull(node, name) ?: error("no $name block in the card")

    private fun findCustomOrNull(node: Any?, name: String): JSONObject? = when (node) {
        is JSONObject -> {
            if (node.optString("custom_type") == name) node
            else node.keys().asSequence().mapNotNull { findCustomOrNull(node.opt(it), name) }.firstOrNull()
        }
        is org.json.JSONArray -> (0 until node.length()).asSequence()
            .mapNotNull { findCustomOrNull(node.opt(it), name) }.firstOrNull()
        else -> null
    }

    private fun cardWithNestedActions(): JSONObject = JSONObject(
        """
        {
          "type": "custom",
          "custom_type": "sdui_nav",
          "custom_props": {
            "cards": [
              {
                "title": "Receipts",
                "div": {
                  "type": "custom",
                  "custom_type": "camera_viewfinder",
                  "custom_props": { "hint": "Scan the receipt QR" },
                  "actions": [ { "url": "local-db://op/doc.append" } ]
                }
              }
            ]
          }
        }
        """.trimIndent()
    )

    private fun nestedBlock(document: JSONObject, key: String): JSONObject =
        document.getJSONArray("states").getJSONObject(0).getJSONObject("div")
            .getJSONObject("custom_props").getJSONArray(key).getJSONObject(0)
            .getJSONObject("div")
}
