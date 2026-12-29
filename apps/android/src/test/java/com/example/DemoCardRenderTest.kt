package com.example

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.test.core.app.ApplicationProvider
import com.example.enginehost.WorkspaceProvisioner
import com.example.enginehost.demo.DemoCardRepository
import com.yandex.divkit.multiplatform.actionListOf
import com.yandex.divkit.multiplatform.extractActions
import com.yandex.divkit.multiplatform.resolveJsonExpressions
import engine.divkit.DivDocument
import engine.divkit.DivKitRenderer
import engine.ui.containerDocument
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * Renders the built-in showcase cards through DivKit and clicks their actions.
 *
 * This is the smoke check that would otherwise need a handset: a card DivKit cannot parse, an
 * unresolvable `@{...}`, or a node whose action never dispatches surfaces here instead of on a
 * device. Assertions run against the Android view tree, because that is what DivKit produces.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class DemoCardRenderTest {

    private val context: Context = ApplicationProvider.getApplicationContext()
    private lateinit var activity: ComponentActivity

    private val spec = WorkspaceProvisioner.defaultWorkspaces.first()
    private val kioskSpec = WorkspaceProvisioner.defaultWorkspaces.first { it.tenantId == "owner_pos" }

    @Before
    fun setUp() {
        activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
    }

    @After
    fun tearDown() {
        EngineStateBridge.clear()
        activity.finish()
    }

    private fun render(json: String, onAction: (String, String?) -> Unit = { _, _ -> }): DivKitRenderer {
        val renderer = DivKitRenderer(context, activity) { url, payload -> onAction(url, payload) }
        val host = FrameLayout(context)
        host.addView(renderer.view)
        activity.setContentView(host)
        renderer.setCardJson(json)
        shadowOf(android.os.Looper.getMainLooper()).idle()
        renderer.view.measure(
            View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(6000, View.MeasureSpec.AT_MOST)
        )
        renderer.view.layout(0, 0, 1080, 6000)
        shadowOf(android.os.Looper.getMainLooper()).idle()
        return renderer
    }

    private fun views(root: View): List<View> = buildList {
        add(root)
        if (root is ViewGroup) for (index in 0 until root.childCount) addAll(views(root.getChildAt(index)))
    }

    /** Text the user can actually see: DivKit keeps `gone` nodes in the tree but hides them. */
    private fun texts(root: View): List<String> = views(root)
        .filterIsInstance<TextView>()
        .filter { isShown(it) }
        .mapNotNull { it.text?.toString() }

    private fun isShown(view: View): Boolean {
        var current: View? = view
        while (current != null) {
            if (current.visibility != View.VISIBLE) return false
            current = current.parent as? View
        }
        return true
    }

    private fun actionCount(card: JsonObject): Int {
        var count = 0
        fun walk(node: JsonElement) {
            when (node) {
                is JsonObject -> {
                    if (node.containsKey("actions") || node.containsKey("action")) count++
                    node.values.forEach(::walk)
                }
                is JsonArray -> node.forEach(::walk)
                else -> Unit
            }
        }
        walk(card)
        return count
    }

    /**
     * The catalog panel is built at runtime, so it never passes through the bundle normaliser.
     * DivKit 33 has no `background_color` / `item_spacing` shorthand: a container that ships
     * them renders as dark canvas with dark header text while its Compose rows still paint.
     */
    @Test
    fun catalogPanelUsesTheExpandedDivKitDialect() {
        val hub = DemoCardRepository.hubCard(spec)
        assertTrue("no hub card built from the bundle", hub != null)
        var panel: JsonObject? = null
        fun walk(node: JsonElement) {
            if (node is JsonObject) {
                val items = (node["items"] as? JsonArray)?.mapNotNull { it as? JsonObject } ?: emptyList()
                // The catalog panel is the container whose rows are buttons *and* long enough to
                // be the catalog: the hub also carries a short quick-actions row of buttons.
                if (items.size > 2 &&
                    items.any { it["custom_type"]?.jsonPrimitive?.contentOrNull == "button" }
                ) {
                    panel = node
                }
                node.values.forEach(::walk)
            } else if (node is JsonArray) {
                node.forEach(::walk)
            }
        }
        walk(hub!!)

        val container = panel ?: error("the hub has no catalog container")
        assertEquals(null, container["background_color"])
        assertEquals(null, container["item_spacing"])
        val solid = container["background"]?.jsonArray?.first()?.jsonObject
        assertEquals("#FFFFFF", solid?.get("color")?.jsonPrimitive?.contentOrNull)
        val items = container["items"]!!.jsonArray
        assertTrue("catalog has no rows", items.size > 2)
        for (item in items.drop(1)) {
            assertEquals(
                "row has no 12pt gap: DivKit drops `item_spacing`",
                12,
                (item as JsonObject)["margins"]?.jsonObject?.get("top")?.jsonPrimitive?.contentOrNull?.toInt()
            )
        }
    }

    @Test
    fun everyToolCardRendersThroughDivKit() {
        val cards = DemoCardRepository.toolCards(spec)
        assertTrue("no tool cards loaded from resources", cards.isNotEmpty())

        for ((index, card) in cards.withIndex()) {
            val renderer = render(DemoCardRepository.encode(card))
            assertTrue("DivKit built no tree for tool card #$index", renderer.view.childCount > 0)
            renderer.release()
        }
    }

    @Test
    fun toolCardsDispatchTheirActions() {
        val dispatched = mutableListOf<String>()
        for (card in DemoCardRepository.toolCards(spec)) {
            if (actionCount(card) == 0) continue
            val renderer = render(DemoCardRepository.encode(card)) { url, _ -> dispatched.add(url) }
            for (target in views(renderer.view).filter { it.isClickable }) {
                target.performClick()
                shadowOf(android.os.Looper.getMainLooper()).idle()
            }
            renderer.release()
        }
        assertTrue("clicking every card's clickable nodes dispatched nothing", dispatched.isNotEmpty())
        assertTrue(
            "a card dispatched a malformed action: $dispatched",
            dispatched.all { it.contains("://") }
        )
    }

    /**
     * A `custom` block is inert unless its actions resolve out of `custom_props`. The hub writes
     * them in both shapes — a lone `action` object for the tool tiles, an `{actions: […]}` wrapper
     * for sheets — so both have to resolve, or tapping a listed tool never pushes its card.
     */
    @Test
    fun everyCustomBlockExposesItsActions() {
        val cards = DemoCardRepository.cardStack(spec).map { it.second } +
            DemoCardRepository.toolCards(spec)
        val urls = mutableListOf<String>()
        var blocks = 0

        for (card in cards) {
            // The renderer normalises before DivKit sees the document, and that pass is what
            // moves a node-level action into `custom_props`; assert on the document it renders.
            val rendered = normalize(card)
            blocks += collectBlockActions(rendered, urls)
        }

        assertTrue("no custom blocks found in the demo cards", blocks > 0)
        assertTrue(
            "no tool tile navigates to a tool card: ${urls.distinct()}",
            urls.any { it.startsWith("nav://push?id=tool_") }
        )
    }

    /**
     * A list block renders its `row_card` as a document of its own, so those buttons are only
     * normalised when the row renders — the local-db delete button lives there.
     */
    @Test
    fun listRowButtonsExposeTheirActions() {
        val card = DemoCardRepository.toolCardDocument(spec, "local_db")
            ?: error("missing local_db tool card")
        val rowCard = findCustomProps(card, "row_card")
            ?: error("local_db card has no row_card")
        val urls = mutableListOf<String>()

        assertTrue(collectBlockActions(normalizeNodes(rowCard), urls) > 0)
        assertTrue(
            "row buttons resolve no delete action: $urls",
            urls.any { it.startsWith("local-db://op/db.delete") }
        )
    }

    private fun normalize(card: JsonObject): JsonElement =
        Json.parseToJsonElement(
            DivDocument.normalizeDocument(org.json.JSONObject(DemoCardRepository.encode(card))).toString()
        )

    private fun normalizeNodes(nodes: JsonElement): JsonElement {
        val items = nodes as? JsonArray ?: JsonArray(listOf(nodes))
        return Json.parseToJsonElement(
            DivDocument.normalizeDocument(containerDocument(org.json.JSONArray(items.toString()))).toString()
        )
    }

    private fun findCustomProps(node: JsonElement, key: String): JsonElement? {
        if (node !is JsonObject) {
            (node as? JsonArray)?.forEach { findCustomProps(it, key)?.let { found -> return found } }
            return null
        }
        (node["custom_props"] as? JsonObject)?.get(key)?.let { return it }
        node.values.forEach { child -> findCustomProps(child, key)?.let { return it } }
        return null
    }

    /** Counts `custom` blocks and asserts each one's actions reach `custom_props`. */
    private fun collectBlockActions(node: JsonElement, urls: MutableList<String>): Int {
        var blocks = 0
        when (node) {
            is JsonObject -> {
                val props = node["custom_props"] as? JsonObject
                if (props != null) {
                    blocks++
                    val declared = extractActions(node) +
                        actionListOf(props["action"]) +
                        actionListOf(props["actions"])
                    val resolved = actionListOf(props["actions"]).ifEmpty {
                        actionListOf(props["action"])
                    }
                    assertTrue(
                        "custom block ${props["text"]} declared $declared but resolved none",
                        declared.isEmpty() || resolved.isNotEmpty()
                    )
                    resolved.forEach { urls += it["url"]?.jsonPrimitive?.contentOrNull.orEmpty() }
                    // Props hold nested documents (row cards, sheet bodies); they are normalised
                    // when the block renders them, so they are not checked here.
                    return blocks
                }
                node.values.forEach { blocks += collectBlockActions(it, urls) }
            }
            is JsonArray -> node.forEach { blocks += collectBlockActions(it, urls) }
            else -> Unit
        }
        return blocks
    }

    @Test
    fun cryptoCardRendersDecryptedPlaintext() {
        val plaintext = "apex-pos handoff · order 4471"
        EngineStateBridge.pushBatch(
            mapOf(
                "user.crypto_status" to DivVariableValue.Str("OK"),
                "user.crypto_ciphertext" to DivVariableValue.Str("9rQ0Y2h4"),
                "user.crypto_plaintext" to DivVariableValue.Str(plaintext)
            )
        )
        val card = DemoCardRepository.toolCardDocument(spec, "crypto")
            ?: error("missing crypto tool card")

        val renderer = render(DemoCardRepository.encode(card))
        val rendered = texts(renderer.view)
        assertTrue("plaintext missing from the rendered card: $rendered", plaintext in rendered)
        renderer.release()
    }

    @Test
    fun cryptoDerivedKeyIsStackedUnderItsLabel() {
        val card = Json.parseToJsonElement(
            javaClass.classLoader!!
                .getResourceAsStream("demo/acme_pos/tools/crypto.json")!!
                .bufferedReader()
                .use { it.readText() }
        ).jsonObject
        // Side by side with a weighted label, the base64 key takes its intrinsic width and the
        // row grows to most of the screen height.
        val holder = containerHolding(card, "Derived key (HKDF · base64)")!!
        assertEquals("vertical", holder["orientation"]?.jsonPrimitive?.contentOrNull)
        val texts = holder["items"]!!.jsonArray.map {
            it.jsonObject["text"]?.jsonPrimitive?.contentOrNull ?: ""
        }
        assertTrue(texts.contains("Derived key (HKDF · base64)"))
        assertTrue(texts.any { it.contains("crypto_key") })
    }

    @Test
    fun cryptoVerifyActionPassesTheSignatureVariable() {
        EngineStateBridge.pushUpdate("user.crypto_signature", DivVariableValue.Str("q83vEjRWeJq83vA="))
        val card = DemoCardRepository.toolCardDocument(spec, "crypto")
            ?: error("missing crypto tool card")

        val verify = Json.parseToJsonElement(DemoCardRepository.encode(card)).toString().replace(" ", "")
        assertTrue(
            "the verify action no longer targets the crypto capability: $verify",
            verify.contains("tools://crypto/verify")
        )
        assertTrue(
            "the verify action no longer passes the signature",
            verify.contains("\"signature\":\"@{user.crypto_signature}\"")
        )
        val probe = """{"type":"container","items":[{"type":"text","text":"@{user.crypto_signature}"}]}"""
        val rendered = texts(render(probe).view)
        assertTrue("signature was not rendered verbatim: $rendered", "q83vEjRWeJq83vA=" in rendered)
    }

    /**
     * A long digit-only identifier must reach the tool as text. Coercing it to a Double rounds
     * it, so a card that displays an id and then acts on it would send a different value.
     */
    @Test
    fun longNumericIdentifierReachesTheActionAsText() {
        val identifier = "133650570450770696718167269354915747401852798198450987416227"
        val payload = Json.parseToJsonElement("""{"key":"@{user.crypto_key}","qty":"@{user.qty}"}""")
        val resolved = resolveJsonExpressions(
            payload,
            mapOf(
                "user.crypto_key" to DivVariableValue.Str(identifier),
                "user.qty" to DivVariableValue.Str("2")
            ),
            emptyMap()
        ).jsonObject

        assertEquals(identifier, resolved["key"]!!.jsonPrimitive.content)
        assertEquals(JsonPrimitive(2), resolved["qty"])
    }

    private fun containerHolding(node: JsonElement, text: String): JsonObject? {
        if (node is JsonObject) {
            val items = node["items"] as? JsonArray
            if (items?.any {
                    (it as? JsonObject)?.get("text")?.jsonPrimitive?.contentOrNull == text
                } == true
            ) {
                return node
            }
        }
        val children = when (node) {
            is JsonObject -> node.values
            is JsonArray -> node
            else -> emptyList()
        }
        children.forEach { child -> containerHolding(child, text)?.let { return it } }
        return null
    }

    @Test
    fun ownerPosLandingRenders() {
        val card = DemoCardRepository.toolCardDocument(kioskSpec, "owner_pos")
            ?: error("missing owner_pos card")
        val renderer = render(DemoCardRepository.encode(card))
        val rendered = texts(renderer.view)
        assertTrue("owner POS card rendered no text", rendered.isNotEmpty())
        assertTrue("owner POS copy missing: $rendered", rendered.any { it.contains("QuickPOS Checkout") })
        renderer.release()
    }

    @Test
    fun visibilityGoneRemovesTheNodeFromTheLayout() {
        val card = Json.parseToJsonElement(
            """
            {
              "type": "container",
              "items": [
                { "type": "text", "text": "Always visible" },
                { "type": "text", "text": "Statically hidden", "visibility": "gone" },
                {
                  "type": "text",
                  "text": "Conditionally hidden",
                  "visibility": "@{user.hide_flag == 'yes' ? 'gone' : 'visible'}"
                }
              ]
            }
            """.trimIndent()
        ).jsonObject
        EngineStateBridge.pushBatch(mapOf("user.hide_flag" to DivVariableValue.Str("yes")))

        val renderer = render(card.toString())
        val rendered = texts(renderer.view)
        assertTrue("visible copy missing: $rendered", "Always visible" in rendered)
        assertTrue("statically hidden node was rendered: $rendered", "Statically hidden" !in rendered)
        assertTrue("conditionally hidden node was rendered: $rendered", "Conditionally hidden" !in rendered)
        renderer.release()
    }

    @Test
    fun imageNodeKeepsContentDescriptionAsAccessibilityLabelOnly() {
        val card = Json.parseToJsonElement(
            """
            {
              "type": "container",
              "items": [
                {
                  "type": "image",
                  "image_url": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
                  "height": { "type": "fixed", "value": 120 },
                  "accessibility": { "description": "Receipt QR code" }
                }
              ]
            }
            """.trimIndent()
        ).jsonObject

        val renderer = render(card.toString())
        val described = views(renderer.view).any { it.contentDescription?.toString() == "Receipt QR code" }
        val dump = views(renderer.view).map { "${it.javaClass.simpleName}(cd=${it.contentDescription})" }
        assertTrue("image lost its accessibility label: $dump", described)
        assertTrue(
            "content description was painted as text: ${texts(renderer.view)}",
            "Receipt QR code" !in texts(renderer.view)
        )
        renderer.release()
    }
}
