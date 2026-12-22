package com.example

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.example.enginehost.WorkspaceProvisioner
import engine.crypto.Ed25519
import engine.db.EngineRegistry
import engine.db.WorkspaceDriverFactory
import engine.db.WorkspaceManager
import engine.router.EngineRouter
import engine.state.CardVariableSink
import engine.state.CardVariables
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * `div-action://set_variable` is how a Compose block dismisses a sheet. It is dispatched from
 * `Dispatchers.IO`, so a workspace-scoped name must be written to `EngineStateBridge` (a
 * `MutableStateFlow`) rather than to DivKit's main-thread-only controller — and the bridge is what
 * the next `pushVariables` reads, so a controller-only write was reverted to "open".
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ScopedSetVariableTest {

    private val tenantId = "owner_pos"
    private lateinit var router: EngineRouter
    private val cardWrites = mutableMapOf<String, DivVariableValue>()

    @Before
    fun setUp() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val manager = WorkspaceManager(WorkspaceDriverFactory(context))
        val registry = EngineRegistry()
        val spec = WorkspaceProvisioner.defaultWorkspaces.first { it.tenantId == tenantId }
        val config = WorkspaceProvisioner.createVerifiedConfig(spec, Ed25519.generateKeyPair("test-seed"))

        EngineStateBridge.clear()
        CardVariables.clear()
        cardWrites.clear()
        CardVariableSink.valueWriter = { name, value ->
            cardWrites[name] = value
            true
        }
        manager.useDatabase(tenantId) { db -> WorkspaceProvisioner.ensureTenantSchemaAndSeed(db, spec, registry) }
        router = EngineRouter(config, manager, registry, activeWorkspace = { tenantId })
    }

    @After
    fun tearDown() {
        CardVariableSink.valueWriter = null
        CardVariableSink.rawWriter = null
        CardVariables.clear()
        EngineStateBridge.clear()
    }

    @Test
    fun aScopedWriteLandsInTheBridgeNotTheController() = runBlocking {
        val outcome = router.handle(
            "div-action://set_variable?name=owner.show_z_sheet&value=closed",
            JsonObject(emptyMap()),
        )

        assertTrue("dismiss reported $outcome", outcome is EngineRouter.ActionOutcome.Handled)
        assertEquals(DivVariableValue.Str("closed"), EngineStateBridge.state.value["owner.show_z_sheet"])
        // The controller is main-thread only; the renderer mirrors the bridge into it.
        assertEquals(emptyMap<String, DivVariableValue>(), cardWrites)
    }

    @Test
    fun aCardLocalWriteStillReachesTheSink() = runBlocking {
        val outcome = router.handle(
            "div-action://set_variable?name=pos_view&value=cart",
            JsonObject(emptyMap()),
        )

        assertTrue("tab switch reported $outcome", outcome is EngineRouter.ActionOutcome.Handled)
        assertEquals(DivVariableValue.Str("cart"), cardWrites["pos_view"])
        assertEquals(null, EngineStateBridge.state.value["pos_view"])
    }
}
