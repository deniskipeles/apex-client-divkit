package com.example

import com.yandex.div.data.Variable
import engine.divkit.applyVariableUpdate
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * `local-db://` ops push the natural value type for the op while the card declares its own, so a
 * cross-type update must be coerced into the declared type instead of being dropped.
 */
@RunWith(RobolectricTestRunner::class)
class DivKitVariableBridgeTest {

    @Test
    fun jsonListVarStringFillsDeclaredArrayVariable() {
        val declared = Variable.ArrayVariable("cust.catalog_preview", JSONArray())
        val pushed = Variable.StringVariable(
            "cust.catalog_preview",
            """[{"name":"Latte","price":4.5},{"name":"Green Tea","price":3.2}]""",
        )

        applyVariableUpdate(declared, pushed)

        val rows = declared.getValue() as JSONArray
        assertEquals(2, rows.length())
        assertEquals("Latte", rows.getJSONObject(0).getString("name"))
    }

    @Test
    fun integerCountFillsDeclaredNumberVariable() {
        val declared = Variable.DoubleVariable("cust.catalog_count", 0.0)
        val pushed = Variable.IntegerVariable("cust.catalog_count", 5L)

        applyVariableUpdate(declared, pushed)

        assertEquals(5.0, (declared.getValue() as Double), 0.0)
    }

    @Test
    fun integerVariableAcceptsADoublePushedIntoIt() {
        // `sum(quantity)` arrives as a Double while the seeded rows carry an Int, so the same row
        // variable is an integer in one document and a number in the next.
        val declared = Variable.IntegerVariable("owner_sales_json_3_item_count", 3L)
        val pushed = Variable.DoubleVariable("owner_sales_json_3_item_count", 5.0)

        applyVariableUpdate(declared, pushed)

        assertEquals(5L, declared.getValue())
    }

    @Test
    fun sameTypeUpdateReplacesValue() {
        val declared = Variable.StringVariable("cust.shop_name", "APEX Market")
        val pushed = Variable.StringVariable("cust.shop_name", "APEX Market · Register 2")

        applyVariableUpdate(declared, pushed)

        assertEquals("APEX Market · Register 2", declared.getValue())
    }

    @Test
    fun dictValueCoercesIntoDeclaredString() {
        val declared = Variable.StringVariable("cust.detail_json", "")
        val pushed = Variable.DictVariable("cust.detail_json", JSONObject("""{"order_id":"A-1"}"""))

        applyVariableUpdate(declared, pushed)

        assertTrue((declared.getValue() as String).contains("A-1"))
    }

    @Test
    fun malformedJsonArrayIsRejectedRatherThanWiped() {
        val declared = Variable.ArrayVariable("cust.history", JSONArray("""[{"order_id":"A-1"}]"""))

        val failed = runCatching {
            applyVariableUpdate(declared, Variable.StringVariable("cust.history", "not json"))
        }.isFailure

        assertTrue(failed)
        assertEquals(1, (declared.getValue() as JSONArray).length())
    }
}
