package com.example

import engine.router.ActionGuard
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A payload `when` is the guard an action uses when it depends on a value an earlier action in
 * the same chain produces. DivKit answers `is_enabled` before the app's handler runs, so that
 * guard is still its seed value and the action never reaches the engine; `when` is resolved at
 * dispatch time instead.
 */
class ActionGuardTest {

    private fun payload(guard: JsonElement): JsonObject = buildJsonObject {
        put("when", guard)
        put("collection", "orders")
    }

    @Test
    fun anActionWithNoGuardRunsUnchanged() {
        val body = buildJsonObject { put("collection", "orders") }
        assertEquals(body, ActionGuard.gate(body))
    }

    @Test
    fun aFalseGuardSkipsTheAction() {
        assertNull(ActionGuard.gate(payload(JsonPrimitive(false))))
        assertNull(ActionGuard.gate(payload(JsonPrimitive("false"))))
        assertNull(ActionGuard.gate(payload(JsonPrimitive(""))))
        assertNull(ActionGuard.gate(payload(JsonNull)))
    }

    @Test
    fun aTrueGuardRunsAndTheKeyNeverReachesTheOp() {
        val body = ActionGuard.gate(payload(JsonPrimitive(true)))
        assertEquals(buildJsonObject { put("collection", "orders") }, body)
        assertFalse("the guard is an action key, not an op argument", body!!.containsKey("when"))
    }

    @Test
    fun truthinessMatchesThePreview() {
        // `packages/pos-ui/src/android-runtime/values.ts#truthy`
        assertFalse(ActionGuard.truthy(JsonNull))
        assertFalse(ActionGuard.truthy(JsonPrimitive("")))
        assertFalse(ActionGuard.truthy(JsonPrimitive("false")))
        assertFalse(ActionGuard.truthy(JsonPrimitive("FALSE")))
        assertFalse(ActionGuard.truthy(JsonPrimitive("0")))
        assertFalse(ActionGuard.truthy(JsonPrimitive(0)))
        assertFalse(ActionGuard.truthy(JsonPrimitive(0.0)))
        assertFalse(ActionGuard.truthy(JsonArray(emptyList())))
        assertTrue(ActionGuard.truthy(JsonPrimitive("true")))
        assertTrue(ActionGuard.truthy(JsonPrimitive("yes")))
        assertTrue(ActionGuard.truthy(JsonPrimitive(1)))
        assertTrue(ActionGuard.truthy(JsonArray(listOf(JsonPrimitive("a")))))
        assertTrue(ActionGuard.truthy(buildJsonObject { put("a", 1) }))
    }
}
