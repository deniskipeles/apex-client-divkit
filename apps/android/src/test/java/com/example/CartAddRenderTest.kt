package com.example

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.test.core.app.ApplicationProvider
import engine.divkit.DivKitRenderer
import engine.state.CardVariables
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

/**
 * The cart the operator is looking at must show the line `db.append_child` just wrote.
 *
 * Both add paths (`+ Add` on a catalogue row and the scanned-item banner) end in the same op:
 * `db.append_child` maps `lines_json` / `count` / `total` back onto the card's variables, and the
 * cart's `json_list` renders whatever `owner.cart_lines_json` holds. A later state push that
 * leaves the list stale drops the row the operator just added, which is what made an item appear
 * and then vanish until the Quick Items / Cart toggle forced a re-mount.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class CartAddRenderTest {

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
        CardVariables.clear()
        EngineStateBridge.clear()
        activity.finish()
    }

    private fun idle() = shadowOf(android.os.Looper.getMainLooper()).idle()

    private fun texts(root: View): List<String> = buildList {
        if (root is TextView) root.text?.toString()?.let { add(it) }
        if (root is ViewGroup) for (index in 0 until root.childCount) addAll(texts(root.getChildAt(index)))
    }

    /** Mirrors the host: every bridge tick is pushed into the controller (`DivView`'s effect). */
    private fun push(renderer: DivKitRenderer, updates: Map<String, DivVariableValue>) {
        EngineStateBridge.pushBatch(updates)
        renderer.pushVariables(EngineStateBridge.state.value)
        idle()
        // Compose adds the row subtree during recomposition; Robolectric needs the frame back.
        renderer.view.measure(
            View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(6000, View.MeasureSpec.AT_MOST),
        )
        renderer.view.layout(0, 0, 1080, 6000)
        idle()
    }

    private fun render(json: String): DivKitRenderer {
        val renderer = DivKitRenderer(context, activity) { _, _ -> }
        val host = FrameLayout(context)
        host.addView(renderer.view)
        activity.setContentView(host)
        renderer.setCardJson(json)
        idle()
        renderer.view.measure(
            View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(6000, View.MeasureSpec.AT_MOST),
        )
        renderer.view.layout(0, 0, 1080, 6000)
        idle()
        return renderer
    }

    private fun posCard() = WorkspaceRepository.loadAll(filesDir = null).bundles
        .first { it.id == "client_1_pos" }
        .cards.first { it.name == "owner_pos" }

    private val line =
        """[{"id":"l1","sku":"MUF-01","item_name":"Blueberry Muffin","quantity":1,""" +
            """"unit_price_display":"2.80","line_total_display":"2.80","total_display":"2.80"}]"""

    @Test
    fun aLineAppendedWhileTheCartIsOpenStaysVisible() {
        EngineStateBridge.pushBatch(
            mapOf(
                "owner.pos_view" to DivVariableValue.Str("cart"),
                "owner.cart_id" to DivVariableValue.Str("order_1"),
                "owner.cart_status" to DivVariableValue.Str("draft"),
                "owner.cart_items" to DivVariableValue.IntVal(0),
                "owner.cart_lines_json" to DivVariableValue.Str("[]"),
                "owner.cart_total" to DivVariableValue.Str("0.00"),
            ),
        )

        val renderer = render(posCard().body.toString())
        assertTrue(
            "the empty cart did not render: ${texts(renderer.view)}",
            texts(renderer.view).any { it.contains("Your Cart is Empty") },
        )

        // What `db.append_child` maps back onto the card.
        push(
            renderer,
            mapOf(
                "owner.cart_lines_json" to DivVariableValue.Str(line),
                "owner.cart_items" to DivVariableValue.IntVal(1),
                "owner.cart_total" to DivVariableValue.Str("2.80"),
            ),
        )

        val afterAppend = texts(renderer.view)
        assertTrue(
            "the bridge did not take the append: ${EngineStateBridge.state.value["owner.cart_lines_json"]}",
            EngineStateBridge.state.value["owner.cart_lines_json"]?.toString()?.contains("MUF-01") == true,
        )
        assertTrue("the appended line did not render: $afterAppend", afterAppend.any { it.contains("Blueberry Muffin") })

        // The pushes that follow a tool call in the app: the scan banner's own variables and the
        // telemetry refresh. None of them touch the cart, so the row must still be there.
        push(
            renderer,
            mapOf(
                "user.orders_count" to DivVariableValue.IntVal(1),
                "user.sales_count" to DivVariableValue.IntVal(0),
                "owner.sale_status" to DivVariableValue.Str("Added Blueberry Muffin"),
                "owner.scan_state" to DivVariableValue.Str("idle"),
                "owner.scan_found" to DivVariableValue.Bool(false),
            ),
        )

        val settled = texts(renderer.view)
        assertTrue("the line vanished after the next state push: $settled", settled.any { it.contains("Blueberry Muffin") })
        assertTrue("the cart total went back to zero: $settled", settled.any { it.contains("2.80") })
    }
}
