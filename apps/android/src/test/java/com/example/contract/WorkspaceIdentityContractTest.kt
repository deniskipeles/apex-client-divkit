package com.example.contract

import engine.crypto.WorkspaceIdentity
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Pins the identity derivation against `packages/contract/fixtures/identity/workspace-identity.json`.
 *
 * The same vectors are asserted by `ContractTests.testWorkspaceIdentityMatchesTheSharedVectors`
 * (Swift) and by `apps/dev-server/tests/workspaceGateway.test.ts`, so a prefix or message change
 * on any one runtime fails that runtime's build instead of silently breaking pairing.
 */
class WorkspaceIdentityContractTest {

    private fun contractDir(): File {
        System.getProperty("contract.dir")?.let { return File(it) }
        val candidates = listOf(
            File("../packages/contract"),
            File("../../packages/contract"),
            File("packages/contract")
        )
        return candidates.firstOrNull { it.isDirectory }
            ?: error("contract dir not found from ${File(".").absolutePath}")
    }

    private fun fixture(): JsonObject =
        Json.parseToJsonElement(
            contractDir().resolve("fixtures/identity/workspace-identity.json").readText()
        ) as JsonObject

    @Test
    fun derivationMatchesTheSharedVectors() {
        val fixture = fixture()
        val appKey = fixture["appKey"]!!.jsonPrimitive.content
        val deviceId = fixture["deviceId"]!!.jsonPrimitive.content
        val uid = fixture["workspaceUid"]!!.jsonPrimitive.content

        val appId = WorkspaceIdentity.appId(deviceId, appKey)
        assertEquals(fixture["appId"]!!.jsonPrimitive.content, appId)
        assertEquals(
            fixture["clientId"]!!.jsonPrimitive.content,
            WorkspaceIdentity.clientId(appId!!, uid)
        )
        assertEquals(
            fixture["workspaceKey"]!!.jsonPrimitive.content,
            WorkspaceIdentity.workspaceKey(uid, appKey)
        )
    }

    @Test
    fun aBlankAppKeyDerivesNothing() {
        val fixture = fixture()
        val deviceId = fixture["deviceId"]!!.jsonPrimitive.content
        val uid = fixture["workspaceUid"]!!.jsonPrimitive.content

        assertNull(WorkspaceIdentity.appId(deviceId, ""))
        assertNull(WorkspaceIdentity.appId(deviceId, "   "))
        assertNull(WorkspaceIdentity.workspaceKey(uid, ""))
        assertNull(WorkspaceIdentity.appId("", "key"))
        assertNull(WorkspaceIdentity.clientId("", uid))
    }

    @Test
    fun onlyWorkspaceKeysLookLikeWorkspaceKeys() {
        val fixture = fixture()
        val key = fixture["workspaceKey"]!!.jsonPrimitive.content

        assertTrue(WorkspaceIdentity.isWorkspaceKey(key))
        assertTrue(WorkspaceIdentity.isWorkspaceKey("  $key\n"))
        assertFalse(WorkspaceIdentity.isWorkspaceKey(fixture["clientId"]!!.jsonPrimitive.content))
        assertFalse(WorkspaceIdentity.isWorkspaceKey(fixture["appId"]!!.jsonPrimitive.content))
        assertFalse(WorkspaceIdentity.isWorkspaceKey("wskey_short"))
    }
}
