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

/**
 * A `json_list` block renders the rows a `local-db://op/db.query` pushed.
 *
 * The engine pushes the query result as a JSON string into a variable the card declares as
 * `array`, and the block resolves each row into an `item` dict for its `row_card`. Both halves
 * fail silently — an empty list, or rows whose `@{item.*}` fields are blank — so this asserts the
 * cell text the user would read.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class JsonListRenderTest {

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

    private fun render(json: String): DivKitRenderer {
        val renderer = DivKitRenderer(context, activity) { _, _ -> }
        val host = FrameLayout(context)
        host.addView(renderer.view)
        activity.setContentView(host)
        renderer.setCardJson(json, isDark = false)
        idle()
        renderer.view.measure(
            View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(6000, View.MeasureSpec.AT_MOST),
        )
        renderer.view.layout(0, 0, 1080, 6000)
        idle()
        return renderer
    }

    private fun idle() = shadowOf(android.os.Looper.getMainLooper()).idle()

    private fun texts(root: View): List<String> = buildList {
        if (root is TextView) root.text?.toString()?.let { add(it) }
        if (root is ViewGroup) for (index in 0 until root.childCount) addAll(texts(root.getChildAt(index)))
    }

    @Test
    fun customerShopCatalogRendersQueryRows() {
        val card = WorkspaceRepository.loadAll(filesDir = null).bundles
            .first { it.id == "owner_pos" }
            .cards.first { it.name == "customer_shop" }

        EngineStateBridge.pushBatch(
            mapOf(
                "cust.catalog_preview" to DivVariableValue.Str(
                    """[{"name":"Latte","price":4.5},{"name":"Green Tea","price":3.2}]""",
                ),
                "cust.catalog_count" to DivVariableValue.IntVal(2),
                "cust.history_count" to DivVariableValue.IntVal(0),
            ),
        )

        val rendered = texts(render(card.body.toString()).view)

        assertTrue("catalog rows did not render: $rendered", rendered.any { it.contains("Latte") })
        assertTrue("row price did not render as money: $rendered", rendered.any { it == "$4.50" })
        assertTrue("row count did not reach the card: $rendered", rendered.none { it.contains("catalog is empty") })
        assertTrue("the list's own empty row leaked through: $rendered", rendered.none { it.contains("No records") })
    }
}
