package com.example

import android.content.Context
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import com.example.enginehost.SduiEngineViewModel
import com.example.enginehost.TenantUsageStore
import com.example.enginehost.WorkspaceProvisioner
import engine.crypto.Ed25519
import engine.crypto.PayloadVerifier
import engine.db.EngineRegistry
import engine.db.OpResult
import engine.db.WorkspaceDriverFactory
import engine.db.WorkspaceManager
import engine.router.EngineRouter
import engine.state.EngineStateBridge
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ExampleRobolectricTest {

    @Test
    fun `read string from context`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val appName = context.getString(R.string.app_name)
        assertEquals("ApexClient Terminal", appName)
    }

    @Test
    fun `workspace isolation and payload verifier end to end`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val manager = WorkspaceManager(WorkspaceDriverFactory(context))
        val registry = EngineRegistry()
        val spec = WorkspaceProvisioner.defaultWorkspaces.first()
        val keyPair = Ed25519.generateKeyPair("test-seed")

        val config = WorkspaceProvisioner.createVerifiedConfig(spec, keyPair)
        assertEquals("acme_pos", config.tenantId)

        manager.useDatabase(spec.tenantId) { db ->
            WorkspaceProvisioner.ensureTenantSchemaAndSeed(db, spec, registry)
            val countResult = registry.execute(
                "db.count",
                db,
                spec.tenantId,
                buildJsonObject { put("table", "orders") }
            ) as OpResult.Count
            assertTrue(countResult.n >= 3L)
        }

        val envelope = PayloadVerifier.createSignedEnvelope(
            tenant = spec.tenantId,
            payloadJson = """{"type":"text","text":"Verified POS"}""",
            keyPair = keyPair
        )
        val verifier = PayloadVerifier(spec.tenantId, keyPair.publicKeyDerBase64)
        val verified = verifier.verify(envelope)
        assertTrue(verified.contains("Verified POS"))

        manager.useDatabase(spec.tenantId) { db ->
            db.workspaceQueries.cacheAndActivateSchemaVersion(
                schemaVersion = "1.0",
                jti = "jti-10",
                signedEnvelope = envelope,
                verifiedPayload = """{"card":{"log_id":"v10"}}""",
                receivedAt = 1000L,
                summary = "Initial Schema v1.0"
            )
            db.workspaceQueries.cacheAndActivateSchemaVersion(
                schemaVersion = "1.1",
                jti = "jti-11",
                signedEnvelope = envelope,
                verifiedPayload = """{"card":{"log_id":"v11"}}""",
                receivedAt = 2000L,
                summary = "Updated Schema v1.1"
            )
            val activeBefore = db.workspaceQueries.selectActiveSchemaVersion()
            assertEquals("1.1", activeBefore?.schemaVersion)

            val all = db.workspaceQueries.selectAllSchemaVersions()
            assertEquals(2, all.size)
            val v10 = all.first { it.schemaVersion == "1.0" }
            db.workspaceQueries.activateSchemaVersionById(v10.versionId)

            val activeAfterRollback = db.workspaceQueries.selectActiveSchemaVersion()
            assertEquals("1.0", activeAfterRollback?.schemaVersion)
            assertTrue(activeAfterRollback?.divkitJson?.contains("v10") == true)
        }
    }

    @Test
    fun `icons scheme resolves a known icon into state`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val manager = WorkspaceManager(WorkspaceDriverFactory(context))
        val registry = EngineRegistry()
        val spec = WorkspaceProvisioner.defaultWorkspaces.first()
        val keyPair = Ed25519.generateKeyPair("test-seed")
        val config = WorkspaceProvisioner.createVerifiedConfig(spec, keyPair)
        EngineStateBridge.clear()

        val router = EngineRouter(config, manager, registry, activeWorkspace = { spec.tenantId })

        val outcome = router.handle("icons://native/cart", null)
        assertTrue(outcome is EngineRouter.ActionOutcome.Handled)
        assertEquals("cart", EngineStateBridge.state.value["user.icon_name"]?.asDisplayString())
        assertEquals("ShoppingCart", EngineStateBridge.state.value["user.icon_material"]?.asDisplayString())
        assertEquals("Commerce", EngineStateBridge.state.value["user.icon_category"]?.asDisplayString())
    }

    @Test
    fun `icons scheme honours an explicit output variable`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val manager = WorkspaceManager(WorkspaceDriverFactory(context))
        val registry = EngineRegistry()
        val spec = WorkspaceProvisioner.defaultWorkspaces.first()
        val keyPair = Ed25519.generateKeyPair("test-seed")
        val config = WorkspaceProvisioner.createVerifiedConfig(spec, keyPair)
        EngineStateBridge.clear()

        val router = EngineRouter(config, manager, registry, activeWorkspace = { spec.tenantId })

        val payload = buildJsonObject { put("var", "user.chosen_icon") }
        val outcome = router.handle("icons://native/bell", payload)
        assertTrue(outcome is EngineRouter.ActionOutcome.Handled)
        assertEquals("bell", EngineStateBridge.state.value["user.chosen_icon"]?.asDisplayString())
    }

    @Test
    fun `icons scheme reports an unknown icon as an error`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val manager = WorkspaceManager(WorkspaceDriverFactory(context))
        val registry = EngineRegistry()
        val spec = WorkspaceProvisioner.defaultWorkspaces.first()
        val keyPair = Ed25519.generateKeyPair("test-seed")
        val config = WorkspaceProvisioner.createVerifiedConfig(spec, keyPair)

        val router = EngineRouter(config, manager, registry, activeWorkspace = { spec.tenantId })
        val outcome = router.handle("icons://native/not_a_real_icon", null)
        assertTrue(outcome is EngineRouter.ActionOutcome.Error)
    }

    @Test
    fun `db query exposes record fields to json list bindings`() = runBlocking {
        // records are stored as a `data` JSON blob, so a query row must be flattened or the
        // DivKit json_list row_card renders `#5` but an empty item name.
        val context = ApplicationProvider.getApplicationContext<Context>()
        val manager = WorkspaceManager(WorkspaceDriverFactory(context))
        val registry = EngineRegistry()
        val spec = WorkspaceProvisioner.defaultWorkspaces.first()
        val keyPair = Ed25519.generateKeyPair("test-seed")
        val config = WorkspaceProvisioner.createVerifiedConfig(spec, keyPair)
        EngineStateBridge.clear()

        val router = EngineRouter(config, manager, registry, activeWorkspace = { spec.tenantId })
        manager.useDatabase(spec.tenantId) { db ->
            WorkspaceProvisioner.ensureTenantSchemaAndSeed(db, spec, registry)
        }
        router.handle(
            "local-db://op/db.query",
            WorkspaceProvisioner.buildCatalogQueryAction()["payload"]?.jsonObject
        )

        val jsonList = EngineStateBridge.state.value["user.catalog_json"]?.asDisplayString()
        assertNotNull("user.catalog_json was not populated", jsonList)
        val firstRow = Json.parseToJsonElement(jsonList!!).jsonArray.first().jsonObject
        assertEquals("Wagyu Smash Burger", firstRow["item_name"]?.jsonPrimitive?.contentOrNull)
        assertEquals("ACM-101", firstRow["sku"]?.jsonPrimitive?.contentOrNull)
        assertNotNull(firstRow["price"])
        assertNotNull(firstRow["stock"])
    }

    @Test
    fun `disconnecting the last workspace leaves an empty launcher and stays disconnected`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val store = TenantUsageStore(context)
        val viewModel = SduiEngineViewModel(context)
        val mainLooper = shadowOf(Looper.getMainLooper())

        val ids = viewModel.uiState.value.workspaces.map { it.tenantId }
        assertTrue("the packaged workspaces must load first: $ids", ids.isNotEmpty())

        ids.forEach { viewModel.disconnectWorkspace(it) }
        mainLooper.idle()

        val state = viewModel.uiState.value
        assertTrue("every workspace was disconnected: ${state.workspaces.map { it.tenantId }}", state.workspaces.isEmpty())
        assertFalse(state.isWorkspaceOpen)
        assertEquals("", state.activeWorkspace.tenantId)
        assertEquals(ids.toSet(), store.disconnectedIds())

        // A reload — an import, a share or a gateway update all end here — must not respawn them.
        viewModel.reloadWorkspacePackages()
        mainLooper.idle()
        assertTrue(
            "a disconnected workspace respawned on reload: ${viewModel.uiState.value.workspaces.map { it.tenantId }}",
            viewModel.uiState.value.workspaces.isEmpty()
        )

        ids.forEach { store.clearDisconnected(it) }
    }

    @Test
    fun `the launcher layout mode is read back from the store`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val store = TenantUsageStore(context)
        store.setGridView(false)

        val viewModel = SduiEngineViewModel(context)
        assertFalse("list view must survive a restart", viewModel.uiState.value.isGridView)

        viewModel.toggleLauncherLayoutMode()
        assertTrue(viewModel.uiState.value.isGridView)
        assertTrue(TenantUsageStore(context).isGridView())
    }

    @Test
    fun `every catalog icon maps to a compose vector`() {
        // Guards against a catalog entry being added without a NativeIconVectors branch.
        val unresolved = engine.icons.NativeIconCatalog.icons
            .filter { engine.icons.NativeIconVectors.resolve(it.material) == null }
            .map { "${it.name}(${it.material})" }
        assertTrue("catalog icons without a vector: $unresolved", unresolved.isEmpty())
    }
}
