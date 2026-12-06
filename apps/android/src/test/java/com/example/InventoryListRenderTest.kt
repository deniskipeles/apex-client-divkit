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
import engine.db.EngineRegistry
import engine.db.WorkspaceDriverFactory
import engine.db.WorkspaceManager
import engine.divkit.DivKitRenderer
import engine.state.EngineStateBridge
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** The owner inventory page draws every SKU row, not just the first one. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class InventoryListRenderTest {

    private val context: Context = ApplicationProvider.getApplicationContext()
    private lateinit var activity: ComponentActivity

    @Before
    fun setUp() {
        activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        EngineStateBridge.clear()
    }

    @After
    fun tearDown() {
        EngineStateBridge.clear()
        activity.finish()
    }

    private fun texts(root: View): List<String> = buildList {
        if (root is TextView) root.text?.toString()?.let { add(it) }
        if (root is ViewGroup) for (index in 0 until root.childCount) addAll(texts(root.getChildAt(index)))
    }

    private fun idle() = shadowOf(android.os.Looper.getMainLooper()).idle()

    @Test
    fun inventoryCardRendersEveryRow() = runBlocking {
        val spec = WorkspaceProvisioner.defaultWorkspaces.first { it.tenantId == "owner_pos" }
        val document = DemoCardRepository.toolCardDocument(spec, "owner_inventory")
            ?: error("missing owner_inventory card")

        // The rows are the collection's, so the card renders what the engine query produced.
        // `EngineRouter` binds `output` to `user.*` variables on a device; the test stands in for
        // that binding so the card sees the same `owner.inventory_json` a live query writes.
        val manager = WorkspaceManager(WorkspaceDriverFactory(context))
        val registry = EngineRegistry()
        manager.useDatabase(spec.tenantId) { db ->
            WorkspaceProvisioner.ensureTenantSchemaAndSeed(db, spec, registry)
            val result = registry.execute(
                "db.query",
                db,
                spec.tenantId,
                Json.parseToJsonElement("""{"table":"inventory","order_by":"name","limit":100}""").jsonObject,
            ) as engine.db.OpResult.Rows
            val rows = kotlinx.serialization.json.JsonArray(
                result.rows.map { row ->
                    kotlinx.serialization.json.JsonObject(
                        row.mapValues { (_, value) ->
                            when (value) {
                                null -> kotlinx.serialization.json.JsonNull
                                is Number -> kotlinx.serialization.json.JsonPrimitive(value)
                                is Boolean -> kotlinx.serialization.json.JsonPrimitive(value)
                                else -> kotlinx.serialization.json.JsonPrimitive(value.toString())
                            }
                        }
                    )
                }
            )
            EngineStateBridge.pushBatch(
                mapOf(
                    "owner.inventory_json" to engine.state.DivVariableValue.Str(rows.toString()),
                    "owner.inventory_count" to engine.state.DivVariableValue.IntVal(result.rows.size.toLong()),
                )
            )
        }

        val renderer = DivKitRenderer(context, activity) { _, _ -> }
        val host = FrameLayout(context)
        host.addView(renderer.view)
        activity.setContentView(host)
        renderer.setCardJson(document.toString())
        idle()
        renderer.view.measure(
            View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(6000, View.MeasureSpec.AT_MOST),
        )
        renderer.view.layout(0, 0, 1080, 6000)
        idle()

        val rendered = texts(renderer.view)
        for (name in listOf("Blueberry Muffin", "Croissant", "Green Tea", "Latte", "Mineral Water")) {
            assertTrue("row '$name' missing: $rendered", rendered.any { it.contains(name) })
        }
        // Latte has 24 in stock and Croissant 2: the badge is derived from the row, not static.
        assertTrue("stock badge missing: $rendered", rendered.any { it == "IN STOCK" })
        assertTrue("low-stock badge missing: $rendered", rendered.any { it == "LOW STOCK" })
    }
}
