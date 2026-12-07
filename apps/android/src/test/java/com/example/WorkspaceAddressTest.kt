package com.example

import engine.workspace.WorkspaceAddress
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The connect sheet takes one address; the host names the workspace and the scheme picks the slot. */
class WorkspaceAddressTest {

    @Test
    fun `reads the host from a lan or tunnel address`() {
        assertEquals("192.168.1.77", WorkspaceAddress.hostOf("http://192.168.1.77:8080"))
        assertEquals("kokwet-pos.trycloudflare.com", WorkspaceAddress.hostOf("https://kokwet-pos.trycloudflare.com/"))
        assertEquals("till-2.local", WorkspaceAddress.hostOf("till-2.local:8080"))
        assertEquals("10.0.2.2", WorkspaceAddress.hostOf("  http://10.0.2.2:3000/api/workspaces  "))
    }

    @Test
    fun `no address means no host`() {
        assertNull(WorkspaceAddress.hostOf(""))
        assertNull(WorkspaceAddress.hostOf("   "))
        assertNull(WorkspaceAddress.hostOf("http://"))
    }

    @Test
    fun `plain http is the lan slot, anything else is the tunnel`() {
        assertTrue(WorkspaceAddress.isLan("http://192.168.1.77:8080"))
        assertFalse(WorkspaceAddress.isLan("https://kokwet-pos.trycloudflare.com"))
    }
}
