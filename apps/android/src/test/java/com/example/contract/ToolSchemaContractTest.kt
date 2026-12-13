package com.example.contract

import engine.tools.NativeToolsSuite
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Guards the tool schema surface and the DivKit subset schema.
 */
class ToolSchemaContractTest {

    private fun repoRoot(): File =
        System.getProperty("contract.dir")?.let { File(it).parentFile?.parentFile }
            ?: listOf(File(".."), File(".")).first()

    @Test
    fun everyRegisteredSchemaHasUniqueToolId() {
        val ids = NativeToolsSuite.registeredSchemas.map { it.toolId }
        assertTrue("duplicate toolId in NativeToolsSuite", ids.size == ids.toSet().size)
    }

    @Test
    fun everyRegisteredSchemaDeclaresOperations() {
        NativeToolsSuite.registeredSchemas.forEach { schema ->
            assertTrue("schema '${schema.toolId}' has no operations", schema.supportedOperations.isNotEmpty())
        }
    }

    /**
     * Cards ship as DivKit documents: a block this repo owns must travel as
     * `{type: "custom", custom_type: <name>}` so DivKit parses it and hands it to a factory.
     * A bare `type: "json_list"` is a private node type DivKit silently drops.
     */
    @Test
    fun demoCardsNeverUseAPrivateNodeType() {
        val declared = declaredCustomBlocks()
        assertTrue("packages/contract/custom-blocks.json lists no blocks", declared.isNotEmpty())
        demoCardFiles().forEach { file ->
            NODE_TYPE.findAll(file.readText()).forEach { match ->
                val type = match.groupValues[1]
                assertFalse(
                    "${file.name}: '$type' ships as a bare node type; emit type=custom + custom_type",
                    type in declared
                )
            }
        }
    }

    /** A `custom_type` the hosts do not implement renders as nothing; catch that here. */
    @Test
    fun everyCustomTypeInDemoCardsIsDeclared() {
        val declared = declaredCustomBlocks()
        demoCardFiles().forEach { file ->
            CUSTOM_TYPE.findAll(file.readText()).forEach { match ->
                val type = match.groupValues[1]
                assertTrue("${file.name}: custom_type '$type' is not in custom-blocks.json", type in declared)
            }
        }
    }

    private fun declaredCustomBlocks(): Set<String> {
        val contract = repoRoot().resolve("packages/contract/custom-blocks.json")
        assertTrue("missing custom-blocks contract at $contract", contract.isFile)
        return Regex("\"([a-z0-9_]+)\"").findAll(contract.readText())
            .map { it.groupValues[1] }
            .filterNot { it == "comment" }
            .toSet()
    }

    private fun demoCardFiles(): List<File> {
        val root = repoRoot().resolve("apps/dev-server/client/public/workspaces")
        assertTrue("missing demo bundles at $root", root.isDirectory)
        return androidWorkspaces(root).flatMap { dir ->
            dir.walkTopDown()
                .filter { it.isFile && it.extension == "json" }
                .filter { it.name == "card.json" || it.parentFile.name == "tools" }
                .toList()
        }
    }

    /** The dev-server bundles are the only committed copy; the APK assets are generated from them. */
    private fun androidWorkspaces(root: File): List<File> {
        val catalogue = root.resolve("index.json")
        assertTrue("missing workspace catalogue at $catalogue", catalogue.isFile)
        return Json.parseToJsonElement(catalogue.readText()).jsonObject.getValue("workspaces").jsonArray
            .map { it.jsonObject }
            .filter { it["android"]?.jsonPrimitive?.booleanOrNull == true }
            .mapNotNull { it["slug"]?.jsonPrimitive?.contentOrNull }
            .map { root.resolve(it) }
    }

    private companion object {
        val NODE_TYPE = Regex("\"type\"\\s*:\\s*\"([a-z0-9_]+)\"")
        val CUSTOM_TYPE = Regex("\"custom_type\"\\s*:\\s*\"([a-z0-9_]+)\"")
    }
}
