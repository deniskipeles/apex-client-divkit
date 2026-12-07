package com.example

import engine.workspace.DesktopPairing
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The connect-workspace sheet fills its fields from the desktop app's pairing QR. Parsing lives
 * here (not in the composable) so a malformed or unrelated code is rejected before it can seed a
 * host the sheet would then try to connect to.
 */
class DesktopPairingTest {

    private val code = """
        {
          "desktop_host": "Kokwet-Desktop-Server-01",
          "tenant_id": "kokwet_electrical_pos",
          "lan_url": "http://192.168.1.77:8080",
          "tunnel_url": "https://kokwet-pos.trycloudflare.com",
          "gateway_schema_vault": "https://kipeles-apexkit.hf.space/tenant/kokwet/v1.1.json"
        }
    """.trimIndent()

    @Test
    fun `reads the desktop host, tenant and both urls`() {
        val pairing = DesktopPairing.parse(code)!!
        assertEquals("Kokwet-Desktop-Server-01", pairing.desktopHost)
        assertEquals("kokwet_electrical_pos", pairing.tenantId)
        assertEquals("http://192.168.1.77:8080", pairing.lanUrl)
        assertEquals("https://kokwet-pos.trycloudflare.com", pairing.tunnelUrl)
        assertEquals("https://kipeles-apexkit.hf.space/tenant/kokwet/v1.1.json", pairing.gatewaySchemaUrl)
        assertTrue(pairing.describe().contains("tenant: kokwet_electrical_pos"))
    }

    @Test
    fun `a lan-only pairing is still usable`() {
        val pairing = DesktopPairing.parse(
            """{"desktop_host":"Till-2","tenant_id":"t2","lan_url":"http://10.0.0.5:8080"}""",
        )!!
        assertEquals("", pairing.tunnelUrl)
        assertNull(pairing.gatewaySchemaUrl)
    }

    @Test
    fun `rejects anything that is not a pairing code`() {
        assertNull(DesktopPairing.parse("https://example.com/workspaces/owner-pos/index.json"))
        assertNull(DesktopPairing.parse("""{"tenant_id":"t2","lan_url":"http://10.0.0.5:8080"}"""))
        assertNull(DesktopPairing.parse("""{"desktop_host":"Till-2","tenant_id":"t2"}"""))
        assertNull(
            DesktopPairing.parse(
                """{"desktop_host":"Till-2","tenant_id":"t2","lan_url":"192.168.0.5:8080"}""",
            ),
        )
        assertNull(DesktopPairing.parse("{not json"))
    }
}
