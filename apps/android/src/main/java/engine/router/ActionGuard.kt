package engine.router

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull

/**
 * A payload-level `when` guard, evaluated when the action is dispatched.
 *
 * DivKit evaluates an action's `is_enabled` before it calls this app's handler — that is, before
 * the previous action in the same tap chain has run. A card that wants an action to depend on a
 * value an earlier action produces (a scan that resolves a code, then an append that needs the
 * match) therefore cannot use `is_enabled`: at tap time the value is still its seed, DivKit drops
 * the action, and the engine never sees it. `when` lives in the payload, which the engine resolves
 * at dispatch time, so it reads what the previous action just wrote.
 *
 * Absent = run. A falsey value (`false`, `""`, `0`, `"false"`, `"0"`) = skip.
 */
internal object ActionGuard {
    const val KEY = "when"

    /** The payload without its guard, or null when the action must be skipped. */
    fun gate(payload: JsonObject): JsonObject? {
        if (!payload.containsKey(KEY)) return payload
        val allowed = truthy(payload[KEY])
        val body = JsonObject(payload.filterKeys { it != KEY })
        return if (allowed) body else null
    }

    /** Mirrors `truthy` in `packages/pos-ui/src/android-runtime/values.ts`. */
    fun truthy(value: JsonElement?): Boolean = when (value) {
        null, is JsonNull -> false
        is JsonPrimitive -> when {
            value.isString -> value.content.isNotEmpty() &&
                !value.content.equals("false", ignoreCase = true) &&
                value.content != "0"
            value.booleanOrNull != null -> value.booleanOrNull == true
            value.doubleOrNull != null -> value.doubleOrNull != 0.0
            else -> value.content.isNotEmpty()
        }
        is JsonArray -> value.isNotEmpty()
        is JsonObject -> true
    }
}
