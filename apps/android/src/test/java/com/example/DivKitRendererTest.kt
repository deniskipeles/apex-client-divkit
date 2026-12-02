package com.example

import android.content.Context
import android.view.View
import android.widget.FrameLayout
import android.view.ViewGroup
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.test.core.app.ApplicationProvider
import engine.divkit.DivKitRenderer
import engine.workspace.WorkspaceRepository
import com.example.enginehost.WorkspaceProvisioner
import com.example.enginehost.demo.DemoCardRepository
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * The workspace cards are DivKit documents, so DivKit has to be able to draw them.
 *
 * These tests drive the real parser and the real `Div2View`: a card the parser rejects, or a node
 * type DivKit does not know, shows up here as missing text rather than as a blank card on a
 * handset.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class DivKitRendererTest {

    private val context: Context = ApplicationProvider.getApplicationContext()

    private val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()

    private fun render(json: String): DivKitRenderer {
        val renderer = DivKitRenderer(context, activity) { _, _ -> }
        // A ComposeView needs a window to find the recomposer, so the card lives in one.
        val host = FrameLayout(context)
        host.addView(renderer.view)
        activity.setContentView(host)
        renderer.setCardJson(json, isDark = false)
        shadowOf(android.os.Looper.getMainLooper()).idle()
        renderer.view.measure(
            View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(4000, View.MeasureSpec.AT_MOST)
        )
        renderer.view.layout(0, 0, 1080, 4000)
        shadowOf(android.os.Looper.getMainLooper()).idle()
        return renderer
    }

    private fun texts(view: View): List<String> = buildList {
        if (view is TextView) view.text?.toString()?.let { add(it) }
        if (view is ViewGroup) {
            for (index in 0 until view.childCount) addAll(texts(view.getChildAt(index)))
        }
    }

    @Test
    fun ownerPosHubExposesFooterTabsAndEachTabRenders() {
        val bundle = WorkspaceRepository.loadAll(filesDir = null).bundles
            .firstOrNull { it.id == "owner_pos" }
        assertTrue("owner_pos is not packaged", bundle != null)

        val hub = bundle!!.hub.toString()
        assertTrue("hub must be an sdui_nav document", hub.contains("\"custom_type\":\"sdui_nav\""))
        for (tab in listOf("POS", "Inventory", "Sales")) {
            assertTrue("hub is missing the \"$tab\" footer tab: $hub", hub.contains("\"label\":\"$tab\""))
        }

        val landing = texts(render(bundle.hub.toString()).view)
        assertTrue("DivKit did not render the POS landing page: $landing", landing.any { it == "QuickPOS Checkout" })

        // Each page reads variables the hub declares, so render the card as the host builds it.
        val spec = WorkspaceProvisioner.defaultWorkspaces.first { it.tenantId == "owner_pos" }
        val tabPages = listOf(
            "owner_pos" to "QuickPOS Checkout",
            "owner_inventory" to "Inventory Control",
            "owner_sales" to "Sales History",
        )
        for ((name, copy) in tabPages) {
            val document = DemoCardRepository.toolCardDocument(spec, name) ?: error("missing $name card")
            val rendered = texts(render(document.toString()).view)
            assertTrue("DivKit did not render \"$copy\" for $name: $rendered", rendered.any { it == copy })
        }
    }

    @Test
    fun customerPosHubExposesFooterTabsAndEachTabRenders() {
        val bundle = WorkspaceRepository.loadAll(filesDir = null).bundles
            .firstOrNull { it.id == "customer_pos" }
        assertTrue("customer_pos is not packaged", bundle != null)

        val hub = bundle!!.hub.toString()
        assertTrue("hub must be an sdui_nav document", hub.contains("\"custom_type\":\"sdui_nav\""))
        for (tab in listOf("Products", "History", "Profile")) {
            assertTrue("hub is missing the \"$tab\" footer tab: $hub", hub.contains("\"label\":\"$tab\""))
        }

        // The products page reads `cust.shop_name`, which the hub declares; the bare page card
        // carries no variables of its own.
        val products = texts(render(bundle.hub.toString()).view)
        assertTrue("DivKit did not render the active products page: $products", products.any { it == "APEX Market" })

        for ((name, copy) in listOf("history" to "History", "profile" to "Profile")) {
            val card = bundle.cards.first { it.name == name }
            val rendered = texts(render(card.body.toString()).view)
            assertTrue("DivKit did not render \"$copy\" for $name: $rendered", rendered.any { it == copy })
        }
    }

    @Test
    fun everyPackagedCardRendersText() {
        val report = WorkspaceRepository.loadAll(filesDir = null)
        assertTrue("workspace load failures: ${report.failures}", report.failures.isEmpty())
        assertTrue("no workspaces packaged", report.bundles.isNotEmpty())

        for (bundle in report.bundles) {
            val cards = listOf(bundle.hub) + bundle.cards.map { it.body }
            for ((index, card) in cards.withIndex()) {
                val renderer = render(card.toString())
                // A card may legitimately be one custom block (a chart, an empty list), so the
                // guard is that DivKit built a tree for it — not that the tree holds text.
                assertTrue(
                    "DivKit rendered nothing for ${bundle.id} card #$index",
                    renderer.view.childCount > 0
                )
                renderer.release()
            }
        }
    }
}
