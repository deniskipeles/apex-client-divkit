package com.example

import android.content.ClipboardManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.example.enginehost.WorkspacePermissionStore
import com.example.enginehost.WorkspaceProvisioner
import com.example.enginehost.WorkspaceToolPermissions
import engine.config.EngineConfig
import engine.crypto.Ed25519
import engine.db.EngineRegistry
import engine.db.WorkspaceDriverFactory
import engine.db.WorkspaceManager
import engine.router.EngineRouter
import engine.state.CardVariables
import engine.state.EngineStateBridge
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The Workspace Settings switches were decorative: `tools://` reached
 * `NativeToolsSuite.execute` without a check, so switching Beeper off still beeped, and
 * `div-action://terminal.tool.invoke` had no workspace gate at all.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class WorkspacePermissionEnforcementTest {

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val tenantId = "owner_pos"
    private lateinit var manager: WorkspaceManager
    private lateinit var registry: EngineRegistry
    private lateinit var config: EngineConfig

    @Before
    fun setUp() {
        runBlocking {
        manager = WorkspaceManager(WorkspaceDriverFactory(context))
        registry = EngineRegistry()
        val spec = WorkspaceProvisioner.defaultWorkspaces.first { it.tenantId == tenantId }
        config = WorkspaceProvisioner.createVerifiedConfig(spec, Ed25519.generateKeyPair("test-seed"))
        EngineStateBridge.clear()
        CardVariables.clear()
        context.getSystemService(Context.CLIPBOARD_SERVICE).let { service ->
            (service as ClipboardManager).setPrimaryClip(
                android.content.ClipData.newPlainText("test", ""),
            )
        }
        manager.useDatabase(tenantId) { db -> WorkspaceProvisioner.ensureTenantSchemaAndSeed(db, spec, registry) }
        }
    }

    @After
    fun tearDown() {
        CardVariables.clear()
        EngineStateBridge.clear()
    }

    private fun router(permissions: WorkspaceToolPermissions): EngineRouter = EngineRouter(
        config = config,
        workspaceManager = manager,
        registry = registry,
        activeWorkspace = { tenantId },
        isToolAllowed = { workspaceId, tool ->
            engine.tools.WorkspacePermissionGate.allows(
                WorkspacePermissionStore(context).load(workspaceId, permissions),
                tool,
            )
        },
    )

    private fun clipboardText(): String? {
        val manager = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        if (!manager.hasPrimaryClip()) return null
        return manager.primaryClip?.getItemAt(0)?.text?.toString()
    }

    @Test
    fun aDisabledSwitchStopsTheToolBeforeItRuns() = runBlocking {
        val outcome = router(WorkspaceToolPermissions()).handle(
            "tools://clipboard/copy",
            buildJsonObject { put("text", "refund-approved") },
        )

        assertTrue("denied call reported $outcome", outcome is EngineRouter.ActionOutcome.Error)
        assertNull("the clipboard was written despite the switch", clipboardText().takeUnless { it.isNullOrEmpty() })
        assertTrue(
            "the card is never told why: ${EngineStateBridge.state.value["user.engine_error"]}",
            (EngineStateBridge.state.value["user.engine_error"] as? engine.state.DivVariableValue.Str)
                ?.value?.contains("Clipboard Access") == true,
        )
    }

    @Test
    fun theDenialReachesTheStatusReadoutACardBinds() = runBlocking {
        // A silent gate is indistinguishable from a broken card, so the tool's own
        // `defaultOutputMapping` is applied to the denial: beeper maps `status`.
        router(WorkspaceToolPermissions()).handle("tools://beeper/beep", JsonObject(emptyMap()))

        assertEquals(
            engine.state.DivVariableValue.Str("DENIED"),
            EngineStateBridge.state.value["user.beeper_status"],
        )
    }

    @Test
    fun anEnabledSwitchLetsTheSameCallThrough() = runBlocking {
        val outcome = router(WorkspaceToolPermissions(clipboardAccess = true)).handle(
            "tools://clipboard/copy",
            buildJsonObject { put("text", "refund-approved") },
        )

        assertTrue("allowed call reported $outcome", outcome is EngineRouter.ActionOutcome.Handled)
        assertEquals("refund-approved", clipboardText())
    }

    @Test
    fun anAliasCannotBypassTheSwitchItShares() = runBlocking {
        // `tone` and `beeper` are one tool; the switch governs both.
        val outcome = router(WorkspaceToolPermissions(hapticVibration = true)).handle(
            "tools://tone/play",
            JsonObject(emptyMap()),
        )

        assertTrue("the alias bypassed the Beeper switch: $outcome", outcome is EngineRouter.ActionOutcome.Error)
    }

    @Test
    fun implicitFeedbackStaysSilentWithoutBreakingTheChain() = runBlocking {
        // The viewfinder beeps and clicks on every scan. With Beeper off that must not raise
        // `user.engine_error`, because the card's action chain stops on a non-empty error.
        val outcome = router(WorkspaceToolPermissions()).handle(
            "tools://beeper/beep?optional=true",
            JsonObject(emptyMap()),
        )

        assertTrue("optional feedback reported $outcome", outcome is EngineRouter.ActionOutcome.Handled)
        assertNull(
            "a denied optional beep wrote an error: ${EngineStateBridge.state.value["user.engine_error"]}",
            EngineStateBridge.state.value["user.engine_error"],
        )
    }

    @Test
    fun theVersionedToolInvokePathIsGatedToo() = runBlocking {
        val outcome = router(WorkspaceToolPermissions()).handle(
            "div-action://terminal.tool.invoke?tool=hardware.beeper@1&op=beep",
            JsonObject(emptyMap()),
        )

        assertTrue("tool.invoke bypassed the switch: $outcome", outcome is EngineRouter.ActionOutcome.Error)
        assertFalse(EngineStateBridge.state.value.isEmpty())
    }

    @Test
    fun ungatedToolsKeepWorkingWithEverySwitchOff() = runBlocking {
        val outcome = router(WorkspaceToolPermissions()).handle(
            "tools://codec/base64",
            buildJsonObject { put("text", "hello") },
        )

        assertTrue("local compute was gated: $outcome", outcome is EngineRouter.ActionOutcome.Handled)
    }
}
