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

    private fun idle() = shadowOf(android.os.Looper.getMainLooper()).idle()

    private fun texts(root: View): List<String> = buildList {
        if (root is TextView) root.text?.toString()?.let { add(it) }
        if (root is ViewGroup) for (index in 0 until root.childCount) addAll(texts(root.getChildAt(index)))
    }

    @Test
    fun ownerPosSalesListRendersQueryRows() {
        val card = WorkspaceRepository.loadAll(filesDir = null).bundles
            .first { it.id == "owner_pos" }
            .cards.first { it.name == "owner_sales" }

        EngineStateBridge.pushBatch(
            mapOf(
                "owner.sales_json" to DivVariableValue.Str(
                    """[{"id":"1","receipt_no":"#RCP-1001","item_count":3,"payment_method":"M-Pesa",""" +
                        """"created_at":"Today, 1:32 PM","total_display":"12.40","status":"paid"}]""",
                ),
                "owner.sales_count" to DivVariableValue.IntVal(1),
            ),
        )

        val rendered = texts(render(card.body.toString()).view)

        assertTrue("order rows did not render: $rendered", rendered.any { it.contains("#RCP-1001") })
        assertTrue("row total did not render as money: $rendered", rendered.any { it == "KES 12.40" })
        assertTrue("the list's own empty row leaked through: $rendered", rendered.none { it.contains("No orders match this filter") })
    }

    /**
     * Two `json_list` blocks in one card must not share row variables.
     *
     * The receipt modal renders its lines through the same block type; both used to declare
     * `item_0_total_display`, so opening a receipt overwrote the sales rows' totals behind it.
     */
    @Test
    fun receiptModalLinesDoNotOverwriteTheSalesListRows() {
        val card = WorkspaceRepository.loadAll(filesDir = null).bundles
            .first { it.id == "owner_pos" }
            .cards.first { it.name == "owner_sales" }

        val sales =
            """[{"id":"1","receipt_no":"#RCP-1001","item_count":3,"payment_method":"M-Pesa",""" +
                """"created_at":"Today, 1:32 PM","total_display":"12.40","status":"paid"},""" +
                """{"id":"2","receipt_no":"#RCP-1002","item_count":1,"payment_method":"Cash",""" +
                """"created_at":"Today, 1:40 PM","total_display":"7.20","status":"paid"}]"""
        // The lines carry the field names the sales list also uses, which is the collision.
        val lines =
            """[{"id":"l1","item_name":"Latte","quantity":1,"unit_price_display":"1.10",""" +
                """"line_total_display":"1.10","total_display":"1.10"},""" +
                """{"id":"l2","item_name":"Bagel","quantity":1,"unit_price_display":"2.20",""" +
                """"line_total_display":"2.20","total_display":"2.20"},""" +
                """{"id":"l3","item_name":"Juice","quantity":1,"unit_price_display":"3.30",""" +
                """"line_total_display":"3.30","total_display":"3.30"}]"""

        EngineStateBridge.pushBatch(
            mapOf(
                "owner.sales_json" to DivVariableValue.Str(sales),
                "owner.sales_count" to DivVariableValue.IntVal(2),
                "owner.show_receipt_modal" to DivVariableValue.Str("open"),
                "owner.sel_receipt_id" to DivVariableValue.Str("#RCP-1002"),
                "owner.sel_lines_json" to DivVariableValue.Str(lines),
            ),
        )

        val rendered = texts(render(card.body.toString()).view)

        assertTrue("sales row 1 lost its total to the receipt lines: $rendered", rendered.any { it == "KES 12.40" })
        assertTrue("sales row 2 lost its total to the receipt lines: $rendered", rendered.any { it == "KES 7.20" })
        assertTrue("the receipt lines did not render: $rendered", rendered.any { it == "KES 2.20" })
    }

    /**
     * A list that shrinks must not keep the previous document's cells.
     *
     * The Sales ledger reloads `owner.sales_json` when the payment chip changes, so the same row
     * index holds a different order afterwards. `item_count` came from the previous document at
     * that index — RCP-10 read "3 items" under the M-Pesa chip and "5 items" in All, after a cold
     * restart, while the record itself held 5 (the engine answers 5 from both queries).
     */
    @Test
    fun aFilteredListDoesNotKeepTheUnfilteredDocumentsCells() {
        val card = WorkspaceRepository.loadAll(filesDir = null).bundles
            .first { it.id == "owner_pos" }
            .cards.first { it.name == "owner_sales" }

        // `5.0` is what the engine's `sum(quantity)` roll-up yields for a real sale, and `5` is
        // what the seeded rows carry: the same field arrives as a different JSON type.
        fun row(id: Int, receipt: String, items: String, method: String) =
            """{"id":"$id","receipt_no":"$receipt","item_count":$items,"payment_method":"$method",""" +
                """"created_at":"Today, 1:32 PM","total_display":"12.40","status":"paid"}"""

        val all = listOf(
            row(9, "#RCP-1004", "1", "Cash"),
            row(8, "#RCP-1003", "7", "M-Pesa"),
            row(7, "#RCP-1002", "2", "Card"),
            row(6, "#RCP-1001", "3", "M-Pesa"),
            row(11, "#RCP-16", "2", "M-Pesa"),
            row(10, "#RCP-10", "5", "M-Pesa"),
        ).joinToString(",", "[", "]")
        val mpesa = listOf(
            row(8, "#RCP-1003", "7", "M-Pesa"),
            row(6, "#RCP-1001", "3", "M-Pesa"),
            row(11, "#RCP-16", "2", "M-Pesa"),
            row(10, "#RCP-10", "5.0", "M-Pesa"),
        ).joinToString(",", "[", "]")

        EngineStateBridge.pushBatch(
            mapOf(
                "owner.sales_json" to DivVariableValue.Str(all),
                "owner.sales_count" to DivVariableValue.IntVal(6),
            ),
        )
        val renderer = render(card.body.toString())
        assertTrue(
            "the unfiltered ledger did not render RCP-10: ${texts(renderer.view)}",
            texts(renderer.view).any { it.startsWith("5 items • M-Pesa") },
        )

        EngineStateBridge.pushBatch(
            mapOf(
                "owner.sales_json" to DivVariableValue.Str(mpesa),
                "owner.sales_count" to DivVariableValue.IntVal(4),
            ),
        )
        idle()

        val rendered = texts(renderer.view)
        assertTrue(
            "the filtered ledger lost RCP-10: $rendered",
            rendered.any { it.contains("#RCP-10") },
        )
        assertTrue(
            "RCP-10 kept the unfiltered document's item_count: $rendered",
            rendered.any { it.startsWith("5 items • M-Pesa") },
        )
    }
}
