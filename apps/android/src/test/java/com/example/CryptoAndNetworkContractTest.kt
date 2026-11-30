package com.example

import engine.tools.NativeToolsSuite
import engine.tools.ToolArgs
import engine.tools.ToolContext
import engine.tools.ToolResult
import engine.tools.impl.CryptoTool
import engine.tools.impl.NetTool
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Card-facing contracts for the stateless crypto capability and the LAN hub. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class CryptoAndNetworkContractTest {

    private fun crypto(vararg args: Pair<String, String>) = runBlocking {
        CryptoTool().invoke(ToolArgs(mapOf(*args)), ToolContext(workspaceId = "test_crypto"))
    }

    @Test
    fun `crypto decrypt with a tampered ciphertext fails closed`() {
        val generated = crypto("op" to "generate_key", "alg" to "AES-256", "output_encoding" to "base64")
        val key = ((generated as ToolResult.Success).data["key"] as String)
        val sealed = crypto(
            "op" to "encrypt", "alg" to "AES-GCM", "key" to key, "key_encoding" to "base64",
            "data" to "handoff", "encoding" to "utf8", "output_encoding" to "base64"
        ) as ToolResult.Success
        val iv = sealed.data["iv"] as String
        val ciphertext = sealed.data["ciphertext"] as String
        // Flip one base64 character: the GCM tag must reject it instead of returning text.
        val tampered = ciphertext.replaceRange(0, 1, if (ciphertext[0] == 'A') "B" else "A")

        val failed = crypto(
            "op" to "decrypt", "alg" to "AES-GCM", "key" to key, "key_encoding" to "base64",
            "iv" to iv, "data" to tampered, "encoding" to "base64", "output_encoding" to "utf8"
        )
        assertTrue(failed is ToolResult.Failed)
        val message = (failed as ToolResult.Failed).message
        assertFalse(message.contains("java."))
        assertFalse(message.contains("Exception:"))
    }

    @Test
    fun `crypto unsupported hash fails with an actionable reason`() {
        val failed = crypto("op" to "digest", "alg" to "MD5", "data" to "abc") as ToolResult.Failed
        assertTrue(failed.message.contains("unsupported hash"))
    }

    @Test
    fun `crypto is registered in the native tool suite with a demo card`() {
        val schema = NativeToolsSuite.registeredSchemas.first { it.toolId == "crypto" }
        assertTrue(schema.supportedOperations.contains("digest"))
        assertTrue(schema.supportedOperations.contains("verify"))
        assertEquals("user.crypto_hash", schema.defaultOutputMapping["hash"])
    }

    @Test
    fun `lan share without a running hub is staged not silently shared`(): Unit = runBlocking {
        val tool = NetTool()
        val result = tool.invoke(
            ToolArgs(mapOf("op" to "share", "name" to "order.json", "content" to "{}")),
            ToolContext()
        ) as ToolResult.Success
        assertEquals("STAGED", result.data["status"])
        assertEquals(false, result.data["hub_running"])
        assertTrue((result.data["warning"] as String).isNotBlank())

        tool.invoke(ToolArgs(mapOf("op" to "serve", "port" to "0")), ToolContext())
        val running = tool.invoke(
            ToolArgs(mapOf("op" to "share", "name" to "order2.json", "content" to "{}")),
            ToolContext()
        ) as ToolResult.Success
        assertEquals("SHARED", running.data["status"])
        assertEquals(true, running.data["hub_running"])
        tool.invoke(ToolArgs(mapOf("op" to "stop")), ToolContext())
    }
}
