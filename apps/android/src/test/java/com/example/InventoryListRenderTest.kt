package com.example

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.test.core.app.ApplicationProvider
import engine.divkit.DivKitRenderer
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import engine.workspace.WorkspaceRepository
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** The owner inventory card lists every row the query pushed, not just the first one. */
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
    fun inventoryCardRendersEveryRow() {
        val card = WorkspaceRepository.loadAll(filesDir = null).bundles
            .first { it.id == "owner_pos" }
            .cards.first { it.name == "owner_inventory" }

        val rows = """
            [{"id":"1","name":"Blueberry Muffin","sku":"MUF-01","barcode":"0123456789036","price":2.8,"stock":8},
             {"id":"2","name":"Croissant","sku":"CRO-01","barcode":"0123456789050","price":3.6,"stock":14},
             {"id":"3","name":"Green Tea","sku":"TEA-01","barcode":"0123456789029","price":3.2,"stock":18},
             {"id":"4","name":"Latte","sku":"LAT-01","barcode":"0123456789012","price":4.5,"stock":24},
             {"id":"5","name":"Mineral Water","sku":"WAT-01","barcode":"0123456789043","price":1.5,"stock":30}]
        """.trimIndent()

        EngineStateBridge.pushBatch(
            mapOf(
                "owner.inv_items" to DivVariableValue.Str(rows),
                "owner.inv_count" to DivVariableValue.IntVal(5),
            ),
        )

        val renderer = DivKitRenderer(context, activity) { _, _ -> }
        val host = FrameLayout(context)
        host.addView(renderer.view)
        activity.setContentView(host)
        renderer.setCardJson(card.body.toString(), isDark = false)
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
    }
}
