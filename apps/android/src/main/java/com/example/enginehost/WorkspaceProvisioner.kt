package com.example.enginehost

import android.content.Context

import engine.config.EngineConfig
import engine.crypto.PayloadVerifier
import engine.crypto.SigningKeyPair
import engine.db.EngineRegistry
import engine.db.OpResult
import engine.db.WorkspaceDatabase
import com.example.enginehost.demo.DemoCollectionRepository
import kotlinx.serialization.json.*

data class WorkspaceToolPermissions(
    val hapticVibration: Boolean = false,
    val hardwareBeeperAudio: Boolean = false,
    val cameraBarcodeScanner: Boolean = false,
    val supervisorBiometricAuth: Boolean = false,
    val clipboardAccess: Boolean = false,
    val backgroundAlertsPush: Boolean = false,
    val offlinePageCaching: Boolean = false,
    val realtimeEngineWsSse: Boolean = false
) {
    val activeCount: Int
        get() = listOf(
            hapticVibration,
            hardwareBeeperAudio,
            cameraBarcodeScanner,
            supervisorBiometricAuth,
            clipboardAccess,
            backgroundAlertsPush,
            offlinePageCaching,
            realtimeEngineWsSse
        ).count { it }

    /**
     * The bundle's capabilities with the eight switches applied in both directions.
     *
     * Switching a capability *on* used to add it and switching it off left it in place, so
     * `hardware://haptics` kept working after the operator disabled it. Applying the same rule
     * twice is now a no-op, which is what lets a reload re-hydrate stored switches safely.
     */
    fun toCapabilitiesSet(baseCapabilities: Set<String> = emptySet()): Set<String> = buildSet {
        addAll(baseCapabilities)
        fun apply(capability: String, enabled: Boolean) {
            if (enabled) add(capability) else remove(capability)
        }
        apply("scanner", cameraBarcodeScanner)
        apply("haptics", hapticVibration)
        apply("beeper", hardwareBeeperAudio)
        apply("biometrics", supervisorBiometricAuth)
        apply("clipboard", clipboardAccess)
        apply("push", backgroundAlertsPush)
        apply("offline_cache", offlinePageCaching)
        apply("realtime_ws", realtimeEngineWsSse)
    }
}

data class TenantWorkspaceSpec(
    val tenantId: String,
    val displayName: String,
    val terminalCode: String,
    val subtitle: String,
    val accentHex: String,
    val mode: EngineConfig.Mode,
    val capabilities: Set<String>,
    val defaultProducts: List<SeedProduct> = emptyList(),
    val defaultOrders: List<SeedOrder> = emptyList(),
    /** Collection documents shipped by the workspace package (schemas + seed rows). */
    val collections: List<JsonObject> = emptyList(),
    val isBuiltInDemo: Boolean = false,
    /** Bundle provenance: `builtin`, `imported`, `update` — drives the source chip. */
    val origin: String = "builtin",
    val tunnelUrl: String = "https://apexkit-pos.trycloudflare.com",
    val localLanUrl: String = "http://192.168.1.42:8080",
    val pullEndpoint: String = "/webhook/edge_notifications/pull-notifications",
    /**
     * Public workspace id: `workspace://<hmac>` derived from the app id and [tenantId]
     * (`engine/crypto/WorkspaceIdentity.kt`). Empty when the build has no `APP_KEY`.
     */
    val publicClientId: String = "",
    /** Public workspace key (`wskey_…`): the identifier a QR or a paste hands over. */
    val workspaceKey: String = "",
    /** Structured workspace revision label (`v1.7.0`), from the bundle manifest. */
    val versionLabel: String = "v1.0.0",
    val unreadCount: Int = 0,
    val defaultTools: WorkspaceToolPermissions = WorkspaceToolPermissions(),
    /** Resource root for this workspace's DivKit demo cards. */
    val demoRoot: String = "demo/apex",
    /** Tool card names in render order; null uses the default showcase order. */
    val toolCardOrder: List<String>? = null,
    /** Offline licence verdict from the bundle's `access` block; see [engine.workspace.WorkspaceAccessPolicy]. */
    val access: engine.workspace.WorkspaceAccessStatus = engine.workspace.WorkspaceAccessStatus.Granted(),
    /**
     * Data-migration contract from the bundle's `migration` block. Null means this workspace
     * inherits nothing; see [engine.workspace.WorkspaceMigration].
     */
    val migration: JsonObject? = null
)

data class SeedProduct(
    val name: String,
    val sku: String,
    val price: Double,
    val stock: Int,
    val category: String,
    val colorHex: String
)

data class SeedOrder(
    val itemName: String,
    val sku: String,
    val price: Double,
    val qty: Int,
    val terminalId: String,
    val status: String
)

object WorkspaceProvisioner {

    /**
     * The single built-in demo tenant. It exists to showcase the DivKit SDUI surface
     * (live charts, json_list, hardware testers) together with the full unopinionated
     * native tool suite. Additional tenants are connected at runtime through the
     * Connect Workspace flow rather than being shipped as static demos.
     */
    val defaultWorkspaces: List<TenantWorkspaceSpec>
        get() {
            val report = engine.workspace.WorkspaceRepository.loadAll()
            lastLoadFailure = report.failures.firstOrNull()
                ?.let { "${it.id}: ${it.reason}" }
                .orEmpty()
            // A licence is checked against the newest clock this install has seen, so rolling the
            // device date back does not revive an expired workspace.
            val now = System.currentTimeMillis()
            val watermark = engine.db.currentAndroidContext?.invoke()
                ?.let { engine.workspace.WorkspaceAccessPolicy.watermark(it, now) }
                ?: now
            return report.bundles.map { it.toSpec(watermark = watermark) }
        }

    /** Why the last [defaultWorkspaces] scan came back empty, or "" when everything loaded. */
    var lastLoadFailure: String = ""
        private set

    /**
     * Stand-in when a build can load no workspace at all — a stale encryption key, a missing or
     * corrupt bundle. `workspaces.first()` used to throw before the first frame was drawn, so the
     * app died instead of explaining itself.
     */
    val emptyWorkspace: TenantWorkspaceSpec = TenantWorkspaceSpec(
        tenantId = "",
        displayName = "No workspace",
        terminalCode = "",
        subtitle = "",
        accentHex = "#0F766E",
        mode = EngineConfig.Mode.HYBRID,
        capabilities = emptySet()
    )

    fun firstOrEmpty(workspaces: List<TenantWorkspaceSpec>): TenantWorkspaceSpec =
        workspaces.firstOrNull() ?: emptyWorkspace

    /** Maps a data-defined workspace onto the runtime spec the engine already understands. */
    fun engine.workspace.WorkspaceBundle.toSpec(
        appId: String? = DeviceIdentity.appId(),
        now: Long = System.currentTimeMillis(),
        watermark: Long = 0L
    ): TenantWorkspaceSpec {
        val toolsJson = tools
        fun flag(name: String) = (toolsJson[name] as? JsonPrimitive)?.contentOrNull?.toBooleanStrictOrNull() ?: false
        val urlsJson = urls
        return TenantWorkspaceSpec(
            tenantId = id,
            displayName = title,
            terminalCode = terminal,
            subtitle = subtitle,
            accentHex = accent,
            mode = runCatching { EngineConfig.Mode.valueOf(mode.uppercase()) }.getOrDefault(EngineConfig.Mode.HYBRID),
            capabilities = capabilities.toSet(),
            defaultProducts = emptyList(),
            defaultOrders = emptyList(),
            collections = collections,
            isBuiltInDemo = origin == "builtin",
            origin = origin,
            tunnelUrl = (urlsJson["tunnel"] as? JsonPrimitive)?.contentOrNull ?: "",
            localLanUrl = (urlsJson["lan"] as? JsonPrimitive)?.contentOrNull ?: "",
            publicClientId = DeviceIdentity.clientId(id)
                ?: (urlsJson["client_id"] as? JsonPrimitive)?.contentOrNull.orEmpty(),
            workspaceKey = DeviceIdentity.workspaceKey(id).orEmpty(),
            versionLabel = versionLabel,
            unreadCount = unread,
            defaultTools = WorkspaceToolPermissions(
                hapticVibration = flag("hapticVibration"),
                hardwareBeeperAudio = flag("hardwareBeeperAudio"),
                cameraBarcodeScanner = flag("cameraBarcodeScanner"),
                supervisorBiometricAuth = flag("supervisorBiometricAuth"),
                clipboardAccess = flag("clipboardAccess"),
                backgroundAlertsPush = flag("backgroundAlertsPush"),
                offlinePageCaching = flag("offlinePageCaching"),
                realtimeEngineWsSse = flag("realtimeEngineWsSse")
            ),
            demoRoot = "demo/$id",
            toolCardOrder = cardNames,
            access = engine.workspace.WorkspaceAccessPolicy.evaluate(manifest, appId, now, watermark),
            migration = manifest["migration"] as? JsonObject
        )
    }

    /**
     * Creates signed [EngineConfig] and verifies it through [PayloadVerifier]
     * so `EngineConfig.fromVerifiedPayload` is always used according to the security invariant.
     */
    suspend fun createVerifiedConfig(
        spec: TenantWorkspaceSpec,
        keyPair: SigningKeyPair
    ): EngineConfig {
        val rawConfigJson = buildJsonObject {
            put("tenant_id", spec.tenantId)
            put("schema_version", "1.0")
            put("mode", spec.mode.name)
            put("edge_endpoint", "https://edge.sdui-pos.internal/${spec.tenantId}")
            put("verify_public_key", keyPair.publicKeyDerBase64)
            putJsonArray("capabilities") {
                spec.capabilities.forEach { add(it) }
            }
            put("sync_interval_ms", 900_000L)
            put("db_schema_version", 1)
        }.toString()

        val signedEnvelope = PayloadVerifier.createSignedEnvelope(
            tenant = spec.tenantId,
            schemaVersion = "1.0",
            payloadJson = rawConfigJson,
            keyPair = keyPair
        )
        val verifier = PayloadVerifier(
            expectedTenant = spec.tenantId,
            publicKeyDer = keyPair.publicKeyDerBase64
        )
        val verifiedPayload = verifier.verify(signedEnvelope)
        return EngineConfig.fromVerifiedPayload(verifiedPayload)
    }

    /**
     * Registers the tenant's `orders` and `inventory` collections in the ApexKit
     * schema and seeds them through `EngineRegistry`, so `db.count`/`db.insert`/
     * `db.query` resolve against the generic `collections`/`records` store.
     */
    fun ensureTenantSchemaAndSeed(
        db: WorkspaceDatabase,
        spec: TenantWorkspaceSpec,
        registry: EngineRegistry,
        sourceDb: WorkspaceDatabase? = null,
        sourceId: String? = null,
        context: Context? = null
    ): engine.workspace.WorkspaceMigration.Outcome? {
        val ws = spec.tenantId

        val demoCollections = spec.collections.takeIf { it.isNotEmpty() }
            ?: DemoCollectionRepository.load(spec.tenantId)?.let { loaded ->
                loaded.schemaPayload["schema"]!!.jsonObject["collections"]!!.jsonArray
                    .mapNotNull { it as? JsonObject }
            }

        val migration = engine.workspace.WorkspaceMigration.Config.parse(spec.migration)
        if (
            demoCollections != null && migration != null && sourceDb != null &&
            sourceId != null && context != null &&
            engine.workspace.WorkspaceMigration.shouldRun(db, migration, ws, sourceId)
        ) {
            return engine.workspace.WorkspaceMigration.run(
                target = db,
                targetId = ws,
                targetCollections = demoCollections,
                config = migration,
                sourceId = sourceId,
                source = sourceDb,
                context = context
            )
        }

        if (demoCollections != null) {
            // Import is now non-destructive: an existing collection is UPDATEd in place, so its
            // `collections.id` (and every record's foreign key to it) survives a schema sync.
            // Running it on every provision keeps a newly added collection, a changed schema and
            // a changed seed set in step with the bundle.
            registry.execute(
                "db.import_schema",
                db,
                ws,
                buildJsonObject {
                    putJsonObject("schema") {
                        putJsonArray("collections") { demoCollections.forEach { add(it) } }
                    }
                }
            )
            return null
        }

        // Workspaces that declare collection seeds need no Kotlin-side demo data.
        val invCount = (registry.execute(
            "db.count",
            db,
            ws,
            buildJsonObject { put("table", "inventory") }
        ) as? OpResult.Count)?.n ?: 0L

        if (invCount == 0L) {
            spec.defaultProducts.forEach { prod ->
                registry.execute(
                    "db.insert",
                    db,
                    ws,
                    buildJsonObject {
                        put("table", "inventory")
                        put("idempotent", true)
                        put("enqueue_sync", false)
                        putJsonObject("values") {
                            put("item_name", prod.name)
                            put("sku", prod.sku)
                            put("price", prod.price)
                            put("price_display", String.format(java.util.Locale.US, "%.2f", prod.price))
                            put("stock", prod.stock)
                            put("category", prod.category)
                        }
                    }
                )
            }
        }

        val ordCount = (registry.execute(
            "db.count",
            db,
            ws,
            buildJsonObject { put("table", "orders") }
        ) as? OpResult.Count)?.n ?: 0L

        if (ordCount == 0L) {
            spec.defaultOrders.forEach { ord ->
                registry.execute(
                    "db.insert",
                    db,
                    ws,
                    buildJsonObject {
                        put("table", "orders")
                        put("enqueue_sync", true)
                        putJsonObject("values") {
                            put("item_name", ord.itemName)
                            put("sku", ord.sku)
                            put("price", ord.price)
                            put("qty", ord.qty)
                            put("terminal_id", ord.terminalId)
                            put("status", ord.status)
                        }
                    }
                )
            }
        }
        return null
    }

    /**
     * Generates the route-index-0 DivKit card for a tenant POS workspace.
     *
     * Layout comes from `resources/demo/apex/card.json`; the tool catalog spliced into it links to
     * each tool card through `nav://push`. Tool markup lives in `resources/demo/apex/tools` and is
     * registered separately, so the landing card stays small.
     */
    fun buildDefaultDivKitCardJson(spec: TenantWorkspaceSpec): String =
        SduiOnFlyBuilder.buildShowcaseCard(spec)

    /** Every card for the tenant, entry hub first — the tool cards the hub links to. */
    fun buildDivKitCardStack(spec: TenantWorkspaceSpec): List<Pair<String, JsonObject>> =
        SduiOnFlyBuilder.buildCardStack(spec)

    fun buildInsertOrderAction(
        spec: TenantWorkspaceSpec,
        itemNameExpr: String,
        sku: String,
        priceExpr: String
    ): JsonObject = buildJsonObject {
        put("log_id", "insert_order")
        put("url", "local-db://op/db.insert")
        putJsonObject("payload") {
            put("table", "orders")
            putJsonObject("values") {
                put("item_name", itemNameExpr)
                put("sku", sku)
                put("price", priceExpr.toDoubleOrNull()?.let { JsonPrimitive(it) } ?: JsonPrimitive(priceExpr))
                put("qty", 1)
                put("terminal_id", spec.terminalCode)
                put("status", if (spec.mode == EngineConfig.Mode.OFFLINE) "QUEUED_OFFLINE" else "OPEN")
            }
            putJsonObject("output") {
                put("id", "user.last_order_id")
            }
        }
    }

    fun buildQueryOrdersAction(): JsonObject = buildJsonObject {
        put("log_id", "refresh_orders_list")
        put("url", "local-db://op/db.query")
        putJsonObject("payload") {
            put("table", "orders")
            put("order_by", "id")
            put("limit", 50)
            put("json_list_var", "user.orders_json")
            putJsonObject("output") {
                put("_json", "user.orders_json")
            }
        }
    }

    fun buildCountOrdersAction(): JsonObject = buildJsonObject {
        put("log_id", "count_orders")
        put("url", "local-db://op/db.count")
        putJsonObject("payload") {
            put("table", "orders")
            putJsonObject("output") {
                put("count", "user.order_count")
            }
        }
    }

    fun buildCatalogCountAction(): JsonObject = buildJsonObject {
        put("log_id", "count_catalog")
        put("url", "local-db://op/db.count")
        putJsonObject("payload") {
            put("table", "inventory")
            putJsonObject("output") {
                put("count", "user.catalog_count")
            }
        }
    }

    fun buildCatalogQueryAction(): JsonObject = buildJsonObject {
        put("log_id", "query_catalog")
        put("url", "local-db://op/db.query")
        putJsonObject("payload") {
            put("table", "inventory")
            put("order_by", "id")
            put("limit", 50)
            put("json_list_var", "user.catalog_json")
            putJsonObject("output") {
                put("_json", "user.catalog_json")
            }
        }
    }


}
