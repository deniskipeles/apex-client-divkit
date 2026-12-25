package com.example

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.test.core.app.ApplicationProvider
import com.example.enginehost.demo.DemoCardRepository
import engine.divkit.DivKitRenderer
import engine.state.CardVariableSink
import engine.state.CardVariables
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * A block's `custom_props` are evaluated against `CardVariables`, which wins over
 * `EngineStateBridge` in the adapter. DivKit applies a card's typed `set_variable` itself and
 * never reports it, so `mirror()` has to record it in both: the customer card opens its scan
 * modal exactly that way, and a stale mirror left the camera viewfinder on `active == false`
 * while the modal around it was open.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class TypedSetVariableActivationTest {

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

    private fun views(root: View): List<View> = buildList {
        add(root)
        if (root is ViewGroup) for (index in 0 until root.childCount) addAll(views(root.getChildAt(index)))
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

    /** The nearest clickable ancestor: a card puts the action on the container, not the label. */
    private fun clickableFor(root: View, label: String): View? {
        val text = views(root)
            .filterIsInstance<TextView>()
            .firstOrNull { it.text?.toString()?.contains(label) == true }
            ?: return null
        var node: View? = text
        while (node != null && !node.isClickable) node = node.parent as? View
        return node
    }

    /** The variable a block's `@{…}` resolves against: the mirror first, then the bridge. */
    private fun resolved(name: String): DivVariableValue? =
        CardVariables.snapshot()[name] ?: EngineStateBridge.state.value[name]

    /** A card whose block only starts once the card's own variable says so. */
    private fun card(openAction: String) = """
        {"card":{"log_id":"t","variables":[
          {"name":"cust.show_scan_modal","type":"string","value":"closed"},
          {"name":"cust.scan_ok","type":"boolean","value":false}
        ],"states":[{"state_id":0,"div":{"type":"container","orientation":"vertical","items":[
          {"type":"text","text":"OPEN","actions":[$openAction]},
          {"type":"custom","custom_type":"camera_viewfinder","custom_props":{
            "mode":"qr",
            "active":"@{cust.show_scan_modal == 'open' && !cust.scan_ok}",
            "hint":"HINT-MARKER",
            "unavailable_copy":"UNAVAILABLE-MARKER"
          }}
        ]}}]}}
    """.trimIndent()

    private fun assertModalIsOpen(renderer: DivKitRenderer) {
        clickableFor(renderer.view, "OPEN")?.performClick()
        idle()
        assertEquals(
            "the block still reads the authoring seed, so it stays inactive",
            DivVariableValue.Str("open"),
            resolved("cust.show_scan_modal"),
        )
    }

    @Test
    fun typedSetVariableStartsTheBlock() {
        val renderer = render(
            card(
                """
                {"log_id":"open","typed":{"type":"set_variable","variable_name":"cust.show_scan_modal",
                 "value":{"type":"string","value":"open"}}}
                """.trimIndent(),
            ),
        )
        assertModalIsOpen(renderer)
        renderer.release()
    }

    @Test
    fun setVariableUrlStartsTheBlock() {
        val renderer = render(
            card("""{"log_id":"open","url":"div-action://set_variable?name=cust.show_scan_modal&value=open"}"""),
        )
        assertModalIsOpen(renderer)
        renderer.release()
    }

    @Test
    fun theShippedCustomerScanButtonOpensItsViewfinder() {
        val json = DemoCardRepository.rawAsset("demo/customer_pos/card.json")
        assertNotNull("the customer bundle is missing from the dev resources", json)
        val renderer = render(json!!)

        val button = clickableFor(renderer.view, "Scan QR")
        assertNotNull("the customer card has no Scan QR button", button)
        button!!.performClick()
        idle()

        assertEquals(DivVariableValue.Bool(false), resolved("cust.scan_ok"))
        assertEquals(DivVariableValue.Str("open"), resolved("cust.show_scan_modal"))
        renderer.release()
    }
}
