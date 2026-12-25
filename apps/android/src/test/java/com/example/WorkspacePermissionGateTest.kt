package com.example

import com.example.enginehost.WorkspaceToolPermissions
import engine.tools.NativeToolsSuite
import engine.tools.WorkspacePermissionGate
import engine.tools.WorkspacePermissionGate.PermissionFlag
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Workspace Settings keeps one switch, so the gate must name exactly the push family and let
 * every other capability through. A tool the operator cannot switch off must still be reachable:
 * `NativeToolsSuite` gates the rest itself, through the camera sink, the biometric prompt and the
 * OS clipboard, and a stale entry here would silently disable a bundle's tool.
 */
class WorkspacePermissionGateTest {

    @Test
    fun everyRegisteredToolExceptPushIsUngated() {
        val gated = NativeToolsSuite.registeredSchemas
            .map { it.toolId }
            .filter { WorkspacePermissionGate.flagFor(it) != null }

        assertEquals("only push has a Workspace Settings switch", listOf("push"), gated)
    }

    @Test
    fun pushAliasesResolveToTheOneSwitch() {
        val expectations = listOf("push", "alerts", "network.push", "network.push@1")
        val wrong = expectations.filter { WorkspacePermissionGate.flagFor(it) != PermissionFlag.PUSH }
        assertEquals("push aliases that do not reach the switch", emptyList<String>(), wrong)
        // Case and padding come from cards and URLs, never from the sheet.
        assertEquals(PermissionFlag.PUSH, WorkspacePermissionGate.flagFor("  PUSH "))
        assertNull(WorkspacePermissionGate.flagFor("beeper"))
        assertNull(WorkspacePermissionGate.flagFor("haptics"))
        assertNull(WorkspacePermissionGate.flagFor("files"))
    }

    @Test
    fun removingTheOtherSwitchesLeftTheirToolsAllowed() {
        val off = WorkspaceToolPermissions(backgroundAlertsPush = false)
        assertFalse(WorkspacePermissionGate.allows(off, "push"))
        listOf("beeper", "haptics", "scan", "biometrics", "clipboard", "offline-cache", "realtime", "crypto")
            .forEach { assertTrue("$it must no longer be gated", WorkspacePermissionGate.allows(off, it)) }
    }

    @Test
    fun enabledAlertsAllowPush() {
        val on = WorkspaceToolPermissions(backgroundAlertsPush = true)
        assertTrue(WorkspacePermissionGate.allows(on, "push"))
        assertTrue(WorkspacePermissionGate.allows(on, "network.push@1"))
    }

    @Test
    fun capabilitiesFollowTheAlertsSwitchInBothDirections() {
        // Turning alerts off must withdraw the capability too, or a card could still reach
        // `tools://push` on a workspace whose alerts the operator switched off.
        val on = WorkspaceToolPermissions(backgroundAlertsPush = true)
        val withCapabilities = on.toCapabilitiesSet(setOf("scanner", "nfc"))
        assertTrue("push" in withCapabilities)
        assertTrue("a capability with no switch must survive", "scanner" in withCapabilities)
        assertTrue("nfc" in withCapabilities)

        val off = WorkspaceToolPermissions()
        val stripped = off.toCapabilitiesSet(withCapabilities)
        assertFalse("push" in stripped)
        assertTrue("scanner" in stripped)
        assertEquals("re-applying must be stable", stripped, off.toCapabilitiesSet(stripped))
    }
}
