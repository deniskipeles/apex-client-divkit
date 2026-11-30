package com.example

import engine.state.DivVariableValue
import engine.divkit.resolvePayloadExpressions
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * DivKit dispatches `payload` verbatim, so the engine resolves `@{…}` itself; a card that
 * filters by a typed value must not query the literal expression.
 */
class ActionPayloadResolutionTest {

    private fun resolve(payload: String, variables: Map<String, DivVariableValue>): String =
        resolvePayloadExpressions(Json.parseToJsonElement(payload).jsonObject) { variables[it] }.toString()

    @Test
    fun `nested filter expression resolves to the typed value`() {
        val resolved = resolve(
            """{"table":"inventory","filter":{"${'$'}or":[{"barcode":"@{owner.scan_code}"},{"sku":"@{owner.scan_code}"}]}}""",
            mapOf("owner.scan_code" to DivVariableValue.Str("0123456789012"))
        )
        assertTrue("expression left unresolved: $resolved", "@{" !in resolved)
        assertTrue(resolved, resolved.contains(""""barcode":"0123456789012""""))
    }

    @Test
    fun `leading zeros survive resolution`() {
        val resolved = resolve(
            """{"filter":{"barcode":"@{owner.scan_code}"}}""",
            mapOf("owner.scan_code" to DivVariableValue.Str("0123456789012"))
        )
        assertTrue(resolved, resolved.contains(""""barcode":"0123456789012""""))
    }

    @Test
    fun `numeric variable becomes a json number`() {
        val resolved = resolve(
            """{"limit":"@{owner.limit}"}""",
            mapOf("owner.limit" to DivVariableValue.IntVal(5))
        )
        assertEquals("""{"limit":5}""", resolved)
    }

    @Test
    fun `dotted path falls back to its dict prefix`() {
        val cart = DivVariableValue.DictVal(mapOf("id" to DivVariableValue.Str("cart_7")))
        val resolved = resolve("""{"id":"@{owner.cart.id}"}""", mapOf("owner.cart" to cart))
        assertTrue(resolved, resolved.contains(""""id":"cart_7""""))
    }

    @Test
    fun `payload without expressions is untouched`() {
        val raw = """{"table":"inventory","limit":20}"""
        assertEquals(raw, resolve(raw, emptyMap()))
    }

    @Test
    fun `unknown variable resolves to an empty string, not the expression`() {
        val resolved = resolve("""{"q":"@{owner.missing}"}""", emptyMap())
        assertEquals("""{"q":""}""", resolved)
    }
}
