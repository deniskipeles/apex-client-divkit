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
import engine.divkit.DivActionUrl
import engine.divkit.DivKitRenderer
import engine.divkit.EngineActionSchemes
import com.yandex.divkit.multiplatform.actionListOf
import com.yandex.divkit.multiplatform.dispatchAllActions
import engine.state.CardVariableSink
import engine.state.CardVariables
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import engine.tools.NativeToolsSuite
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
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
 * A card's own variables are the app's only state for tabs, filters and modals: they live in
 * DivKit's controller and never reach `EngineStateBridge`, whose names are workspace-scoped.
 * These are the paths that made a tapped tab or a closed modal do nothing.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class CardVariablePlumbingTest {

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

    @Test
    fun setVariableUrlParsesItsArguments() {
        assertEquals(
            "pos_view" to "cart",
            DivActionUrl.setVariable("div-action://set_variable?name=pos_view&value=cart"),
        )
        // Cards send unencoded values; `+` must survive, while `%20` is a space.
        assertEquals(
            "note" to "Restocked +5 Coffee Grinder",
            DivActionUrl.setVariable("div-action://set_variable?name=note&value=Restocked%20+5%20Coffee%20Grinder"),
        )
        assertEquals(null, DivActionUrl.setVariable("tools://scan/scan"))
    }

    @Test
    fun terminalLeavesDivKitsOwnActionsAlone() {
        // `set_variable` is DivKit's; swallowing it left every tab, filter and modal inert.
        assertFalse(EngineActionSchemes.owns("div-action://set_variable?name=pos_view&value=cart"))
        assertTrue(EngineActionSchemes.owns("div-action://terminal.tool.invoke?tool=scan"))
        assertTrue(EngineActionSchemes.owns("tools://scan/scan"))
    }

    @Test
    fun inertActionsAreRecognisedBeforeTheyReachTheRouter() {
        // A modal panel claims its own taps with `app://noop`; without the short-circuit the URL
        // is owned by `app://` and would be dispatched as an unknown operation.
        assertTrue(EngineActionSchemes.isNoop("app://noop"))
        assertTrue(EngineActionSchemes.isNoop(" app://noop/ "))
        assertTrue(EngineActionSchemes.owns("app://noop"))
        assertFalse(EngineActionSchemes.isNoop("app://noop2"))
        assertFalse(EngineActionSchemes.isNoop("tools://scan/scan"))
    }

    @Test
    fun setVariableUrlUpdatesTheCardVariable() {
        val renderer = render(
            """
            {"card":{"log_id":"t","variables":[
              {"name":"pos_view","type":"string","value":"home"}
            ],"states":[{"state_id":0,"div":{"type":"container","orientation":"vertical","items":[
              {"type":"text","text":"view=@{pos_view}"},
              {"type":"text","text":"Switch","actions":[
                {"url":"div-action://set_variable?name=pos_view&value=cart"}
              ]}
            ]}}]}}
            """.trimIndent()
        )

        assertTrue("seed value did not render: ${texts(renderer.view)}", texts(renderer.view).contains("view=home"))
        views(renderer.view).filter { it.isClickable }.forEach { it.performClick() }
        idle()

        assertEquals(DivVariableValue.Str("cart"), CardVariables.snapshot()["pos_view"])
        assertTrue(
            "card variable did not reach the view: ${texts(renderer.view)}",
            texts(renderer.view).contains("view=cart"),
        )
        renderer.release()
    }

    @Test
    fun nestedPageSharesTheCardVariables() {
        // The nav page is rendered by a second `Div2View`. With a controller of its own it knew
        // none of the card's variables, so the cart readout came out empty and the page's `+`
        // button could not change it.
        val spec = WorkspaceProvisioner.defaultWorkspaces.first { it.tenantId == "owner_pos" }
        val renderer = render(DemoCardRepository.hubCard(spec).toString())

        assertTrue("cart readout missing: ${texts(renderer.view)}", texts(renderer.view).contains("Cart (0)"))

        // A write into the card's own variable is what the header reads; the shared controller is
        // what makes the nested page see it.
        assertTrue(renderer.writeCardVariable("owner.cart_items", "2"))
        idle()
        assertTrue(
            "nested page did not see the card write: ${texts(renderer.view)}",
            texts(renderer.view).contains("Cart (2)"),
        )
        renderer.release()
    }

    @Test
    fun toolUrlQueryCarriesItsArguments() = runBlocking {
        // `?out=…` used to be read after the tool/operation split, so it became part of the
        // operation and the call fell through to the scanner with no arguments at all.
        val outcome = NativeToolsSuite.execute(
            "tools://code-generate?out=code_uri&format=QR_CODE&data=hi",
            JsonObject(emptyMap()),
        )
        assertEquals("code-generate", outcome.toolId)
        assertEquals("default", outcome.operation)

        val scan = NativeToolsSuite.execute(
            "tools://scan/scan?out=scanned_sku&code=SKU-1&camera=false",
            JsonObject(emptyMap()),
        )
        assertEquals("scan", scan.toolId)
        assertEquals("scan", scan.operation)
        assertEquals("SKU-1", (scan.outputVariables["scanned_sku"] as? DivVariableValue.Str)?.value)
    }

    @Test
    fun aScopedCardWriteSurvivesTheNextStateSync() {
        // The card declares `chama.form_loan_due`, so it exists in the controller *and* in the
        // bridge. The date picker writes it through the sink's String overload; the write landed
        // in the controller only, and the `pushVariables(EngineStateBridge.state.value)` that
        // follows every action put the old `""` straight back — the picked day vanished.
        val renderer = render(
            """
            {"card":{"log_id":"date","variables":[
              {"name":"chama.form_loan_due","type":"string","value":""}
            ],"states":[{"state_id":0,"div":{"type":"container","orientation":"vertical","items":[
              {"type":"text","text":"due=@{chama.form_loan_due}"}
            ]}}]}}
            """.trimIndent()
        )
        assertEquals(DivVariableValue.Str(""), EngineStateBridge.state.value["chama.form_loan_due"])

        assertTrue(CardVariableSink.write("chama.form_loan_due", "2026-12-22"))
        idle()
        // The sync the engine runs after every action must not resurrect the seed value.
        renderer.pushVariables(EngineStateBridge.state.value)
        idle()

        assertEquals(DivVariableValue.Str("2026-12-22"), EngineStateBridge.state.value["chama.form_loan_due"])
        assertEquals(DivVariableValue.Str("2026-12-22"), CardVariables.snapshot()["chama.form_loan_due"])
        assertTrue(
            "picked day was clobbered: ${texts(renderer.view)}",
            texts(renderer.view).contains("due=2026-12-22"),
        )
        renderer.release()
    }

    @Test
    fun scopedSetVariableUrlSurvivesSyncVariablesAndTimerTick() {
        // The Z-Report sheet's `dismiss` used to be a URL action. It round-tripped through the
        // router on Dispatchers.IO, which wrote the controller only: `EngineStateBridge` kept
        // "open", so the next sync (or the 600ms carousel tick that pushes `z_qr_index`) put the
        // sheet straight back on screen.
        val renderer = render(
            """
            {"card":{"log_id":"sheet","variables":[
              {"name":"owner.show_z_sheet","type":"string","value":"open"},
              {"name":"owner.z_qr_index","type":"integer","value":0}
            ],"states":[{"state_id":0,"div":{"type":"text","text":"sheet=@{owner.show_z_sheet}"}}]}}
            """.trimIndent()
        )
        assertTrue(texts(renderer.view).contains("sheet=open"))

        assertTrue(CardVariableSink.write("owner.show_z_sheet", "closed"))
        // A 600ms carousel tick pushes an unrelated variable through the same bridge.
        EngineStateBridge.pushUpdate("owner.z_qr_index", DivVariableValue.IntVal(1))
        renderer.pushVariables(EngineStateBridge.state.value)
        idle()

        assertEquals(DivVariableValue.Str("closed"), EngineStateBridge.state.value["owner.show_z_sheet"])
        assertTrue(
            "sheet reopened after the sync: ${texts(renderer.view)}",
            texts(renderer.view).contains("sheet=closed"),
        )
        renderer.release()
    }

    @Test
    fun aTypedActionInABlockPropRuns() = runBlocking {
        // The kit's `setVar()` emits DivKit's typed form (`{log_id, typed: {type: set_variable}}`).
        // DivKit runs that itself on a real node, but a block's `dismiss` / `on_change` goes
        // through `runActionChain`, which reads `type` at the top level — the wrapper made the
        // whole action invisible, so Back / scrim / swipe closed nothing.
        val dismiss = Json.parseToJsonElement(
            """
            {"actions":[
              {"log_id":"z_sheet_dismiss_auto_off","typed":{"type":"set_variable","variable_name":"owner.z_auto_swap","value":{"type":"string","value":"off"}}},
              {"log_id":"close_z_sheet_dismiss","typed":{"type":"set_variable","variable_name":"owner.show_z_sheet","value":{"type":"string","value":"closed"}}}
            ]}
            """.trimIndent()
        ).jsonObject

        dispatchAllActions(actionListOf(dismiss), emptyMap(), emptyMap()) { _, _ -> }

        assertEquals(DivVariableValue.Str("off"), EngineStateBridge.state.value["owner.z_auto_swap"])
        assertEquals(DivVariableValue.Str("closed"), EngineStateBridge.state.value["owner.show_z_sheet"])
    }

    @Test
    fun toolOutWritesACardVariable() {
        CardVariableSink.rawWriter = { name, raw -> name == "scanned_sku" && raw == "SKU-1" }
        assertTrue(CardVariableSink.write("scanned_sku", "SKU-1"))
        // A scoped name still belongs to the workspace bridge, not to a card.
        CardVariableSink.rawWriter = null
        assertTrue(CardVariableSink.write("user.total", DivVariableValue.IntVal(3)))
        assertEquals(DivVariableValue.IntVal(3), EngineStateBridge.state.value["user.total"])
    }
}
