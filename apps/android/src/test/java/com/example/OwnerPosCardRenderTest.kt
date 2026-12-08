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
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * The kiosk cards' operator-facing surfaces, rendered through DivKit.
 *
 * The scanned-item banner is the one place a scan reports back, so it must appear for a code the
 * catalogue knows *and* for one it does not: `owner.scan_found` alone left an unknown code with
 * no card at all, which is indistinguishable from a dead scan button.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class OwnerPosCardRenderTest {

    private val context: Context = ApplicationProvider.getApplicationContext()
    private lateinit var activity: ComponentActivity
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

    private fun render(cardName: String): DivKitRenderer {
        val card = DemoCardRepository.toolCardDocument(kioskSpec, cardName)
            ?: error("missing $cardName card")
        val renderer = DivKitRenderer(context, activity) { _, _ -> }
        val host = FrameLayout(context)
        host.addView(renderer.view)
        activity.setContentView(host)
        renderer.setCardJson(DemoCardRepository.encode(card))
        settle(renderer)
        return renderer
    }

    private fun settle(renderer: DivKitRenderer) {
        shadowOf(android.os.Looper.getMainLooper()).idle()
        renderer.view.measure(
            View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(6000, View.MeasureSpec.AT_MOST)
        )
        renderer.view.layout(0, 0, 1080, 6000)
        shadowOf(android.os.Looper.getMainLooper()).idle()
    }

    /** Text the operator can see: DivKit keeps `gone` nodes, so visibility has to be followed. */
    private fun shownTexts(root: View): List<String> = buildList {
        fun walk(view: View) {
            if (!isShown(view)) return
            if (view is TextView) view.text?.toString()?.let { add(it) }
            if (view is ViewGroup) for (index in 0 until view.childCount) walk(view.getChildAt(index))
        }
        walk(root)
    }

    private fun isShown(view: View): Boolean {
        var current: View? = view
        while (current != null) {
            if (current.visibility != View.VISIBLE) return false
            current = current.parent as? View
        }
        return true
    }

    @Test
    fun scanBannerStaysHiddenUntilACodeIsRead() {
        val renderer = render("owner_pos")
        val texts = shownTexts(renderer.view)
        assertFalse("the banner shows before any scan: $texts", texts.any { it.startsWith("Scanned:") })
        assertFalse("the banner shows before any scan: $texts", texts.contains("Not in catalog"))
        renderer.release()
    }

    @Test
    fun matchedScanShowsTheGreenCardWithAdd() {
        EngineStateBridge.pushBatch(
            mapOf(
                "owner.scan_state" to DivVariableValue.Str("found"),
                "owner.scan_found" to DivVariableValue.Bool(true),
                "owner.scan_name" to DivVariableValue.Str("Latte"),
                "owner.scan_sku" to DivVariableValue.Str("LAT-01"),
                "owner.scan_price" to DivVariableValue.IntVal(4),
            )
        )
        val renderer = render("owner_pos")
        val texts = shownTexts(renderer.view)
        assertTrue("the matched banner is missing: $texts", texts.contains("Scanned: Latte"))
        assertTrue("the matched banner lost its price line: $texts", texts.any { it.startsWith("LAT-01 • KES 4") })
        assertTrue("the matched banner lost + Add: $texts", texts.contains("+ Add"))
        renderer.release()
    }

    @Test
    fun unmatchedScanNamesTheCodeInsteadOfDisappearing() {
        EngineStateBridge.pushBatch(
            mapOf(
                "owner.scan_state" to DivVariableValue.Str("missing"),
                "owner.scan_found" to DivVariableValue.Bool(false),
                "owner.scanned_code" to DivVariableValue.Str("6001234567890"),
            )
        )
        val renderer = render("owner_pos")
        val texts = shownTexts(renderer.view)
        assertTrue("an unknown code rendered no card: $texts", texts.contains("Not in catalog"))
        assertTrue("the card does not name the code: $texts", texts.any { it.startsWith("6001234567890") })
        assertFalse("an unknown code offered + Add: $texts", texts.contains("+ Add"))
        renderer.release()
    }

    @Test
    fun quickItemWithANumericSkuOffersAddAndNeverRemove() {
        // A row whose `sku` is a JSON number (every 13-digit barcode, and every row written before
        // the schema coerced types). Flattening it to a string made `'...' + item.sku` a DivKit
        // type error, so the whole row card failed and the item could not be added at all.
        EngineStateBridge.pushBatch(
            mapOf(
                "owner.catalog_json" to DivVariableValue.Str(
                    """[{"id":"inv-1","sku":6161113781843,"name":"Green Tea","price":120,"stock":7}]"""
                ),
                "owner.cart_lines_json" to DivVariableValue.Str("[]"),
                "owner.cart_items" to DivVariableValue.IntVal(0),
                "owner.pos_view" to DivVariableValue.Str("quick_items"),
            )
        )
        val renderer = render("owner_pos")
        val texts = shownTexts(renderer.view)
        assertTrue("the quick item lost its add button: $texts", texts.contains("+ Add"))
        assertTrue("the quick item lost its price: $texts", texts.any { it.startsWith("KES 120") })
        assertFalse("an empty cart offered Remove: $texts", texts.contains("Remove"))
        renderer.release()
    }

    @Test
    fun salesFooterBindsThePerMethodTotals() {
        EngineStateBridge.pushBatch(
            mapOf(
                "owner.total_mpesa" to DivVariableValue.DoubleVal(12.4),
                "owner.count_mpesa" to DivVariableValue.IntVal(1),
                "owner.total_card" to DivVariableValue.DoubleVal(7.2),
                "owner.count_card" to DivVariableValue.IntVal(1),
                "owner.total_cash" to DivVariableValue.IntVal(0),
            )
        )
        val renderer = render("owner_sales")
        val texts = shownTexts(renderer.view)
        assertTrue("the footer lost the M-Pesa total: $texts", texts.any { it.startsWith("KES 12.4") })
        assertTrue("the footer lost the Card total: $texts", texts.any { it.startsWith("KES 7.2") })
        assertTrue("the footer lost the Cash total: $texts", texts.any { it.startsWith("KES 0") })
        assertTrue("the footer lost its caption: $texts", texts.contains("SETTLED TOTALS"))
        renderer.release()
    }
}
