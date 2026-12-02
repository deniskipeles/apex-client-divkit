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
import engine.divkit.DivKitRenderer
import engine.state.EngineStateBridge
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
    fun inventoryCardRendersEveryRow() {
        val spec = WorkspaceProvisioner.defaultWorkspaces.first { it.tenantId == "owner_pos" }
        val document = DemoCardRepository.toolCardDocument(spec, "owner_inventory")
            ?: error("missing owner_inventory card")

        val renderer = DivKitRenderer(context, activity) { _, _ -> }
        val host = FrameLayout(context)
        host.addView(renderer.view)
        activity.setContentView(host)
        renderer.setCardJson(document.toString(), isDark = false)
        idle()
        renderer.view.measure(
            View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(6000, View.MeasureSpec.AT_MOST),
        )
        renderer.view.layout(0, 0, 1080, 6000)
        idle()

        val rendered = texts(renderer.view)
        for (name in listOf("Espresso Blend 250g", "Oat Milk 1L", "Filter Papers 100ct", "Coffee Grinder")) {
            assertTrue("row '$name' missing: $rendered", rendered.any { it.contains(name) })
        }
        // stock_1 is 14 in the hub declarations, stock_2 is 3: the badge is derived, not static.
        assertTrue("stock badge missing: $rendered", rendered.any { it == "IN STOCK" })
        assertTrue("low-stock badge missing: $rendered", rendered.any { it == "LOW STOCK" })
    }
}
