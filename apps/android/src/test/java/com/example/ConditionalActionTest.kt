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
 * A conditional action is DivKit's own `is_enabled`, not a key the terminal invents.
 *
 * `DivActionPerformer` answers a false `is_enabled` before any handler runs, so a card guards a
 * `local-db://` and a `tools://` action alike with no engine support — the engine would only see
 * a payload key it has no business knowing. The runtimes that dispatch a card's actions
 * themselves (the dev-server preview, the iOS host) read the same field, so the bundle is the
 * contract, and this test is what keeps a bespoke key from creeping back in.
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
    fun noCardGuardsWithAPayloadKey() {
        val offenders = everyAction()
            .filter { (_, action) ->
                val payload = action["payload"] as? JsonObject ?: return@filter false
                payload.containsKey("only_if") || payload.containsKey("onlyIf")
            }
            .map { (name, action) -> "$name: ${action["log_id"] ?: action["url"]}" }

        assertEquals(
            "a guard belongs on the action as DivKit's `is_enabled`, not in the payload: $offenders",
            emptyList<String>(),
            offenders,
        )
    }

    @Test
    fun theShippedCardsStillGuardSomething() {
        val guarded = everyAction().filter { (_, action) -> action.containsKey("is_enabled") }

        assertFalse("no card guards an action any more — did a guard get dropped?", guarded.isEmpty())
        guarded.forEach { (name, action) ->
            val value = action["is_enabled"] as? JsonPrimitive
            assertTrue("$name: is_enabled is not a primitive", value != null)
            val primitive = value!!
            val literal = primitive.booleanOrNull != null
            assertTrue(
                "$name: is_enabled must be a boolean or an @{…} expression, was ${primitive.content}",
                literal || (primitive.isString && primitive.content.startsWith("@{")),
            )
        }
    }
}
