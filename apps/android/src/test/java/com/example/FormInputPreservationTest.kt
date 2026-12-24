package com.example

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.test.core.app.ApplicationProvider
import engine.divkit.DivKitRenderer
import engine.state.CardVariableSink
import engine.state.CardVariables
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * What the operator types into a `DivInput` lives only in DivKit's controller, and the engine
 * pushes the whole `EngineStateBridge` map after every action. Copying every key back reset each
 * untouched field, so a typed client name vanished the moment a payment pill was tapped.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class FormInputPreservationTest {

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

    private fun layout(renderer: DivKitRenderer) {
        renderer.view.measure(
            View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(4000, View.MeasureSpec.AT_MOST),
        )
        renderer.view.layout(0, 0, 1080, 4000)
        idle()
    }

    private fun mount(renderer: DivKitRenderer) {
        val host = FrameLayout(context)
        host.addView(renderer.view)
        activity.setContentView(host)
        idle()
        layout(renderer)
    }

    @Test
    fun typedInputSurvivesAPillTapAndAnUnrelatedPush() {
        val renderer = DivKitRenderer(context, activity) { _, _ -> }
        renderer.setCardJson(
            """
            {"card":{"log_id":"form","variables":[
              {"name":"owner.name","type":"string","value":""},
              {"name":"owner.pay_method","type":"string","value":"M-Pesa"}
            ],"states":[{"state_id":0,"div":{"type":"container","orientation":"vertical","items":[
              {"type":"input","text_variable":"owner.name","hint_text":"Client name"},
              {"type":"text","text":"Cash","actions":[
                {"typed":{"type":"set_variable","variable_name":"owner.pay_method",
                          "value":{"type":"string","value":"Cash"}}}
              ]}
            ]}}]}}
            """.trimIndent(),
        )
        mount(renderer)

        val input = views(renderer.view).filterIsInstance<EditText>().single()
        input.setText("Kenya AA Beans")
        idle()

        // A background push with no tap in between (a tool result, a date pick, an SSE frame):
        // the bridge still holds `""`, and a full copy would write it back over the edit.
        renderer.pushVariables(
            EngineStateBridge.state.value + ("user.date_status" to DivVariableValue.Str("PICKED")),
        )
        idle()
        assertEquals("a background push cleared the field", "Kenya AA Beans", input.text.toString())

        // The pill is a typed `set_variable`: DivKit applies it, `mirror` pushes it, and the
        // resulting bridge emission re-enters `pushVariables` with the whole map.
        views(renderer.view).filter { it.isClickable }.forEach { it.performClick() }
        idle()

        assertEquals("the pill tap cleared the field", "Kenya AA Beans", input.text.toString())
        assertEquals(DivVariableValue.Str("Kenya AA Beans"), EngineStateBridge.state.value["owner.name"])
        assertEquals(DivVariableValue.Str("Cash"), EngineStateBridge.state.value["owner.pay_method"])
        renderer.release()
    }

    @Test
    fun typedInputReachesTheActionPayload() = runBlocking {
        // The insert's payload resolves `@{owner.name}` from the controller; before the flush it
        // read the bridge, which still held the value from before the edit.
        val payloads = mutableListOf<String?>()
        val renderer = DivKitRenderer(context, activity) { url, payload ->
            if (url.startsWith("local-db://")) {
                yield()
                payloads += payload
            }
        }
        renderer.setCardJson(
            """
            {"card":{"log_id":"form","variables":[
              {"name":"owner.name","type":"string","value":""}
            ],"states":[{"state_id":0,"div":{"type":"container","orientation":"vertical","items":[
              {"type":"input","text_variable":"owner.name","hint_text":"Client name"},
              {"type":"text","text":"Save","actions":[
                {"url":"local-db://op/db.upsert","payload":{
                  "collection":"tickets","id":"","data":{"client_name":"@{owner.name}"}}}
              ]}
            ]}}]}}
            """.trimIndent(),
        )
        mount(renderer)

        val input = views(renderer.view).filterIsInstance<EditText>().single()
        input.setText("Peter Kamau")
        idle()

        views(renderer.view).filter { it.isClickable }.forEach { it.performClick() }
        idle()

        assertEquals(1, payloads.size)
        val payload = payloads.single() ?: error("no payload")
        if (!payload.contains("Peter Kamau")) {
            throw AssertionError("the payload kept the pre-edit value: $payload")
        }
        renderer.release()
    }
}
