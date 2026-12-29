package com.example

import engine.state.DivVariableValue
import engine.ui.blockVariables
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * What a custom block evaluates its `custom_props` against.
 *
 * Both maps carry a workspace-scoped name: the card declares it (so the mirror holds the authoring
 * value) and the engine writes it into the bridge. The bridge has to win, or a `json_list` renders
 * the rows from before the write that had just landed — the cart that only showed a scanned item
 * after the operator switched tabs and back.
 */
class BlockVariablesTest {

    @Test
    fun theBridgesValueWinsOverTheCardsStaleMirror() {
        val merged = blockVariables(
            bridge = mapOf("owner.cart_lines_json" to DivVariableValue.Str("""[{"item_name":"Muffin"}]""")),
            card = mapOf("owner.cart_lines_json" to DivVariableValue.Str("[]")),
        )

        assertEquals("""[{"item_name":"Muffin"}]""", (merged["owner.cart_lines_json"] as DivVariableValue.Str).value)
    }

    @Test
    fun aCardLocalNameStillComesFromTheMirror() {
        val merged = blockVariables(
            bridge = mapOf("owner.cart_items" to DivVariableValue.IntVal(2)),
            card = mapOf("pos_view" to DivVariableValue.Str("cart"), "owner.cart_items" to DivVariableValue.IntVal(0)),
        )

        assertEquals("cart", (merged["pos_view"] as DivVariableValue.Str).value)
        assertEquals(2L, (merged["owner.cart_items"] as DivVariableValue.IntVal).value)
    }
}
