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
 * A Workspace Settings switch is only worth anything if every name the engine accepts for a
 * capability resolves to it. `tools://tone/play` and `tools://beeper/beep` are the same tool, and
 * an alias the gate does not know is a switch the operator can walk around.
 */
class WorkspacePermissionGateTest {

    /** Capabilities with no switch: local compute and on-device ML, which touch no hardware. */
    private val ungated = setOf(
        "files", "crypto", "net", "print", "codec", "code-generate", "screen",
        "image-manipulation", "embedding", "MobileNetV4-small",
    )

    @Test
    fun everyRegisteredToolIsGatedOrDeliberatelyNot() {
        val uncovered = NativeToolsSuite.registeredSchemas
            .map { it.toolId }
            .filter { WorkspacePermissionGate.flagFor(it) == null && it !in ungated }
        assertEquals("a new tool must either name a switch or join the ungated list", emptyList<String>(), uncovered)
    }

    @Test
    fun aliasesResolveToTheSwitchTheyShareWithTheirCanonicalId() {
        val expectations = mapOf(
            "beeper" to PermissionFlag.BEEPER,
            "tone" to PermissionFlag.BEEPER,
            "audio" to PermissionFlag.BEEPER,
            "device.beeper@1" to PermissionFlag.BEEPER,
            "hardware.beeper@1" to PermissionFlag.BEEPER,
            "haptics" to PermissionFlag.HAPTICS,
            "vibrate" to PermissionFlag.HAPTICS,
            "device.haptics@1" to PermissionFlag.HAPTICS,
            "scan" to PermissionFlag.SCANNER,
            "scanner" to PermissionFlag.SCANNER,
            "qr" to PermissionFlag.SCANNER,
            "ocr" to PermissionFlag.SCANNER,
            "vision.scan_code@1" to PermissionFlag.SCANNER,
            "clipboard" to PermissionFlag.CLIPBOARD,
            "biometrics" to PermissionFlag.BIOMETRICS,
            "auth.biometrics@1" to PermissionFlag.BIOMETRICS,
            "push" to PermissionFlag.PUSH,
            "alerts" to PermissionFlag.PUSH,
            "network.push@1" to PermissionFlag.PUSH,
            "offline-cache" to PermissionFlag.OFFLINE_CACHE,
            "cache" to PermissionFlag.OFFLINE_CACHE,
            "storage.offline_cache@1" to PermissionFlag.OFFLINE_CACHE,
            "realtime" to PermissionFlag.REALTIME,
            "realtime-ws" to PermissionFlag.REALTIME,
            "network.realtime@1" to PermissionFlag.REALTIME,
            "sse" to PermissionFlag.REALTIME,
            "socket" to PermissionFlag.REALTIME,
        )
        val wrong = expectations.filter { (id, expected) -> WorkspacePermissionGate.flagFor(id) != expected }
        assertEquals("aliases that do not reach their switch", emptyMap<String, PermissionFlag>(), wrong)
        // Case and padding come from cards and URLs, never from the sheet.
        assertEquals(PermissionFlag.BEEPER, WorkspacePermissionGate.flagFor("  TONE "))
        assertNull(WorkspacePermissionGate.flagFor("files"))
    }

    @Test
    fun allOffDeniesEveryGatedFamilyAndUngatedToolsStayAllowed() {
        val off = WorkspaceToolPermissions()
        val gated = listOf("beeper", "haptics", "scan", "biometrics", "clipboard", "push", "offline-cache", "realtime")
        assertTrue(gated.filter { WorkspacePermissionGate.allows(off, it) }.isEmpty())
        assertTrue(ungated.all { WorkspacePermissionGate.allows(off, it) })
    }

    @Test
    fun eachSwitchOnlyGovernsItsOwnFamily() {
        val beeperOnly = WorkspaceToolPermissions(hardwareBeeperAudio = true)
        assertTrue(WorkspacePermissionGate.allows(beeperOnly, "beeper"))
        assertFalse(WorkspacePermissionGate.allows(beeperOnly, "haptics"))
        assertFalse(WorkspacePermissionGate.allows(beeperOnly, "clipboard"))
    }

    @Test
    fun capabilitiesFollowTheSwitchesInBothDirections() {
        // Turning a switch on used to add its capability and turning it off left it behind, so
        // `hardware://haptics` kept working after the operator disabled it.
        val on = WorkspaceToolPermissions(hapticVibration = true, hardwareBeeperAudio = true)
        val withCapabilities = on.toCapabilitiesSet(setOf("nfc"))
        assertTrue("haptics" in withCapabilities)
        assertTrue("beeper" in withCapabilities)
        assertTrue("a capability with no switch must survive", "nfc" in withCapabilities)

        val off = WorkspaceToolPermissions()
        val stripped = off.toCapabilitiesSet(withCapabilities)
        assertFalse("haptics" in stripped)
        assertFalse("beeper" in stripped)
        assertTrue("nfc" in stripped)
        assertEquals("re-applying must be stable", stripped, off.toCapabilitiesSet(stripped))
    }
}
