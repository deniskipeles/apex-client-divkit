package com.example

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.test.core.app.ApplicationProvider
import com.yandex.divkit.multiplatform.dispatchAllActions
import engine.divkit.DivKitRenderer
import engine.state.CardVariableSink
import engine.state.CardVariables
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.yield
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * A card's `actions` list is a program: a scan writes a code, a lookup reads it, a label shows the
 * result. DivKit runs the actions of one node concurrently, so the ordering has to come from the
 * engine — for `custom` blocks (which dispatch through their own handler) and for typed
 * `set_variable` actions (which DivKit would otherwise run during the tap itself).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ActionOrderingTest {

    private val context: Context = ApplicationProvider.getApplicationContext()
    private lateinit var activity: ComponentActivity

    @Before
    fun setUp() {
        activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        EngineStateBridge.clear()
        CardVariables.clear()
    }

    @After
    fun tearDown() {
        CardVariableSink.rawWriter = null
        CardVariableSink.valueWriter = null
        CardVariables.clear()
        EngineStateBridge.clear()
        activity.finish()
    }

    private fun idle() = shadowOf(android.os.Looper.getMainLooper()).idle()

    private fun texts(root: View): List<String> = buildList {
        if (root is TextView) root.text?.toString()?.let { add(it) }
        if (root is ViewGroup) for (index in 0 until root.childCount) addAll(texts(root.getChildAt(index)))
    }

    private fun views(root: View): List<View> = buildList {
        add(root)
        if (root is ViewGroup) for (index in 0 until root.childCount) addAll(views(root.getChildAt(index)))
    }

    private fun layout(renderer: DivKitRenderer) {
        renderer.view.measure(
            View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(6000, View.MeasureSpec.AT_MOST),
        )
        renderer.view.layout(0, 0, 1080, 6000)
        idle()
    }

    @Test
    fun blockActionsSeeEachOthersWrites() = kotlinx.coroutines.runBlocking {
        // The block's `send` is suspending now, so action 2 resolves `@{owner.code}` only after
        // action 1 wrote it — the scan-then-lookup chain a `sdui_nav` page runs.
        val lookups = mutableListOf<JsonObject>()
        val actions = listOf(
            buildJsonObject { put("url", "tools://scan/scan") },
            buildJsonObject {
                put("url", "local-db://op/lookup.resolve")
                putJsonObject("payload") { put("code", "@{owner.code}") }
            },
            buildJsonObject {
                put("type", "set_variable")
                put("variable_name", "owner.feedback")
                putJsonObject("value") {
                    put("type", "string")
                    put("value", "@{owner.name}")
                }
            },
        )

        dispatchAllActions(actions, emptyMap(), emptyMap()) { url, payload ->
            when (url) {
                "tools://scan/scan" -> {
                    yield()
                    EngineStateBridge.pushUpdate("owner.code", DivVariableValue.Str("SKU-9"))
                }
                "local-db://op/lookup.resolve" -> {
                    lookups += Json.parseToJsonElement(payload ?: "{}").jsonObject
                    EngineStateBridge.pushUpdate("owner.name", DivVariableValue.Str("Latte"))
                }
            }
        }

        assertEquals("SKU-9", lookups.single()["code"]?.jsonPrimitive?.content)
        assertEquals(
            DivVariableValue.Str("Latte"),
            EngineStateBridge.state.value["owner.feedback"],
        )
    }

    @Test
    fun typedActionAfterAToolWaitsForTheTool() {
        // `pos_scan_feedback` reads the scan's result; running it during the tap showed the
        // *previous* scan's item.
        val gate = CompletableDeferred<Unit>()
        val renderer = DivKitRenderer(context, activity) { _, _ ->
            gate.await()
            EngineStateBridge.pushUpdate("user.scanned", DivVariableValue.Str("SKU-9"))
        }
        val host = FrameLayout(context)
        host.addView(renderer.view)
        activity.setContentView(host)
        renderer.setCardJson(
            """
            {"card":{"log_id":"order","variables":[
              {"name":"owner.note","type":"string","value":"idle"}
            ],"states":[{"state_id":0,"div":{"type":"container","orientation":"vertical","items":[
              {"type":"text","text":"note=@{owner.note}"},
              {"type":"text","text":"Go","actions":[
                {"url":"tools://scan/scan"},
                {"typed":{"type":"set_variable","variable_name":"owner.note",
                          "value":{"type":"string","value":"@{user.scanned}"}}}
              ]}
            ]}}]}}
            """.trimIndent(),
        )
        idle()
        layout(renderer)

        views(renderer.view).filter { it.isClickable }.forEach { it.performClick() }
        idle()
        assertTrue("the label ran before the tool: ${texts(renderer.view)}", texts(renderer.view).contains("note=idle"))

        gate.complete(Unit)
        idle()
        idle()
        assertTrue(
            "the label did not pick up the tool's result: ${texts(renderer.view)}",
            texts(renderer.view).contains("note=SKU-9"),
        )
        renderer.release()
    }

    @Test
    fun unrelatedVariableUpdatesKeepTheListRowsMounted() {
        // A list keyed on the whole variable map rebuilt its rows on every status/total push,
        // which is why a tap could land on a view that had just been replaced.
        val rows = """
            [{"id":"1","name":"Espresso Blend 250g","sku":"ESP-1","price":9.5,"stock":14,"photo_url":""},
             {"id":"2","name":"Oat Milk 1L","sku":"OAT-1","price":3.2,"stock":3,"photo_url":""}]
        """.trimIndent()
        EngineStateBridge.pushBatch(
            mapOf(
                "owner.inventory_json" to DivVariableValue.Str(rows),
                "owner.inventory_count" to DivVariableValue.IntVal(2),
            ),
        )

        val renderer = DivKitRenderer(context, activity) { _, _ -> }
        val host = FrameLayout(context)
        host.addView(renderer.view)
        activity.setContentView(host)
        renderer.setCardJson(
            """
            {"card":{"log_id":"list","variables":[],"states":[{"state_id":0,"div":{
              "type":"container","orientation":"vertical","items":[
                {"type":"text","text":"status=@{owner.sale_status}"},
                {"type":"custom","custom_type":"json_list","custom_props":{
                  "data_var":"owner.inventory_json",
                  "row_card":{"type":"container","orientation":"vertical","items":[
                    {"type":"text","text":"@{item.name}"}
                  ]}
                }}
              ]}}]}}
            """.trimIndent(),
        )
        idle()
        layout(renderer)

        val before = views(renderer.view).filterIsInstance<TextView>().filter { it.text.contains("Espresso") }
        assertTrue("the row did not render: ${texts(renderer.view)}", before.isNotEmpty())

        renderer.pushVariables(mapOf("owner.sale_status" to DivVariableValue.Str("Updated")))
        idle()

        val after = views(renderer.view).filterIsInstance<TextView>().filter { it.text.contains("Espresso") }
        assertTrue("the row disappeared on an unrelated push: ${texts(renderer.view)}", after.isNotEmpty())
        assertSame("the row was rebuilt by an unrelated push", before.first(), after.first())
        renderer.release()
    }

    @Test
    fun readyFiresOnlyAfterTheDocumentIsLaidOut() {
        // Hosts hold the outgoing card until this fires; firing early would swap back to a blank
        // `Div2View`, which is the black flash between cards.
        val renderer = DivKitRenderer(context, activity) { _, _ -> }
        val host = FrameLayout(context)
        host.addView(renderer.view)
        activity.setContentView(host)

        var fired = 0
        renderer.setCardJson(
            """{"card":{"log_id":"r","variables":[],"states":[{"state_id":0,"div":
               {"type":"text","text":"hello"}}]}}"""
        ) { fired++ }
        // A host flips to the incoming card on this callback, so it must never run inline:
        // that would swap to a view that has not been laid out yet.
        assertEquals("ready fired synchronously", 0, fired)

        idle()
        layout(renderer)
        assertEquals("ready did not fire after layout", 1, fired)
        assertTrue("the card was not drawn by the time it was ready", texts(renderer.view).contains("hello"))

        // A second document reports readiness again, and only once per document.
        renderer.setCardJson(
            """{"card":{"log_id":"r","variables":[],"states":[{"state_id":0,"div":
               {"type":"text","text":"again"}}]}}"""
        ) { fired++ }
        layout(renderer)
        assertEquals(2, fired)
        renderer.release()
    }
}
