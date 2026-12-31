package com.example

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Two guard forms, one rule: a guard is evaluated against the variables the action will see.
 *
 * `is_enabled` is DivKit's own field, and it is the right guard for state the operator already
 * holds (a form field, a tab, a stored preference). DivKit answers it before it calls the app's
 * handler, so it is the wrong guard for a value an earlier action in the same list produces: the
 * action is dropped and the engine never sees it. Those use the payload `when` the engine
 * resolves at dispatch time (`ActionGuard`), which the preview mirrors.
 *
 * `tools/ios_ui_debug/tests/test_workspace_bundles.py` fails the bundle when an `is_enabled`
 * reads a variable an earlier URL action in the same list writes.
 */
class ConditionalActionTest {

    private val bundles = File(
        System.getProperty("user.dir")!!,
        "../dev-server/client/public/workspaces",
    )

    private fun bundleFiles(): List<File> {
        assertTrue("no workspace bundles at ${bundles.absolutePath}", bundles.isDirectory)
        return bundles.listFiles { file -> file.isDirectory }!!
            .flatMap { dir -> dir.walkTopDown().filter { it.isFile && it.extension == "json" }.toList() }
            .sorted()
    }

    /** Every object that could be an action: it names a `url` or a DivKit action `type`. */
    private fun actions(element: JsonElement, out: MutableList<JsonObject> = mutableListOf()): List<JsonObject> {
        when (element) {
            is JsonObject -> {
                if (element.containsKey("url") || element.containsKey("type")) out.add(element)
                element.values.forEach { actions(it, out) }
            }
            is JsonArray -> element.forEach { actions(it, out) }
            else -> Unit
        }
        return out
    }

    private fun everyAction(): List<Pair<String, JsonObject>> = bundleFiles().flatMap { file ->
        actions(Json.parseToJsonElement(file.readText())).map { file.name to it }
    }

    @Test
    fun noCardUsesABespokeGuardKey() {
        val offenders = everyAction()
            .filter { (_, action) ->
                val payload = action["payload"] as? JsonObject ?: return@filter false
                payload.containsKey("only_if") || payload.containsKey("onlyIf")
            }
            .map { (name, action) -> "$name: ${action["log_id"] ?: action["url"]}" }

        assertEquals(
            "a guard is DivKit's `is_enabled` or the engine's payload `when`, not a bespoke key: $offenders",
            emptyList<String>(),
            offenders,
        )
    }

    @Test
    fun theShippedCardsStillGuardSomething() {
        val guarded = everyAction().filter { (_, action) ->
            action.containsKey("is_enabled") ||
                (action["payload"] as? JsonObject)?.containsKey("when") == true
        }

        assertFalse("no card guards an action any more — did a guard get dropped?", guarded.isEmpty())
        guarded.forEach { (name, action) ->
            val value = action["is_enabled"] as? JsonPrimitive ?: return@forEach
            val literal = value.booleanOrNull != null
            assertTrue(
                "$name: is_enabled must be a boolean or an @{…} expression, was ${value.content}",
                literal || (value.isString && value.content.startsWith("@{")),
            )
        }
    }
}
