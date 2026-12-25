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
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Workspace Settings has one switch, so the router must enforce exactly that one: alerts off
 * blocks the push family (and tells the card why), while every other capability runs because the
 * operator has no switch to reach it with.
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
    fun alertsOffStopsPushBeforeItRuns() = runBlocking {
        val outcome = router(WorkspaceToolPermissions()).handle(
            "tools://push/send",
            buildJsonObject { put("title", "Order ready") },
        )

        assertTrue("denied call reported $outcome", outcome is EngineRouter.ActionOutcome.Error)
        assertTrue(
            "the card is never told why: ${EngineStateBridge.state.value["user.engine_error"]}",
            (EngineStateBridge.state.value["user.engine_error"] as? engine.state.DivVariableValue.Str)
                ?.value?.contains("Background Alerts & Push") == true,
        )
    }

    @Test
    fun theDenialReachesTheStatusReadoutACardBinds() = runBlocking {
        // A silent gate is indistinguishable from a broken card, so the tool's own
        // `defaultOutputMapping` is applied to the denial: push maps `status`.
        router(WorkspaceToolPermissions()).handle("tools://push/send", JsonObject(emptyMap()))

        assertEquals(
            engine.state.DivVariableValue.Str("DENIED"),
            EngineStateBridge.state.value["user.push_status"],
        )
    }

    @Test
    fun alertsOnLetsTheSameCallThrough() = runBlocking {
        val outcome = router(WorkspaceToolPermissions(backgroundAlertsPush = true)).handle(
            "tools://push/send",
            buildJsonObject { put("title", "Order ready") },
        )

        assertTrue("allowed call reported $outcome", outcome is EngineRouter.ActionOutcome.Handled)
        assertEquals(
            engine.state.DivVariableValue.Str("LOGGED_TO_LEDGER"),
            EngineStateBridge.state.value["user.push_status"],
        )
    }

    @Test
    fun theVersionedToolInvokePathIsGatedToo() = runBlocking {
        val outcome = router(WorkspaceToolPermissions()).handle(
            "div-action://terminal.tool.invoke?tool=network.push@1&op=send",
            JsonObject(emptyMap()),
        )

        assertTrue("tool.invoke bypassed the switch: $outcome", outcome is EngineRouter.ActionOutcome.Error)
        assertFalse(EngineStateBridge.state.value.isEmpty())
    }

    @Test
    fun capabilitiesWithoutASwitchRunWithAlertsOff() = runBlocking {
        // Removing the other seven switches left their tools ungated — a bundle that declares the
        // clipboard may use it without an operator hunting for a toggle.
        val outcome = router(WorkspaceToolPermissions(backgroundAlertsPush = false)).handle(
            "tools://clipboard/copy",
            buildJsonObject { put("text", "refund-approved") },
        )

        assertTrue("clipboard was still gated: $outcome", outcome is EngineRouter.ActionOutcome.Handled)
        assertEquals("refund-approved", clipboardText())
    }

    @Test
    fun ungatedToolsKeepWorkingWithAlertsOff() = runBlocking {
        val outcome = router(WorkspaceToolPermissions()).handle(
            "tools://codec/base64",
            buildJsonObject { put("text", "hello") },
        )

        assertTrue("local compute was gated: $outcome", outcome is EngineRouter.ActionOutcome.Handled)
    }
}
