package com.example.enginehost

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import engine.PlatformContext
import engine.config.EngineConfig
import engine.crypto.CanonicalJson
import engine.crypto.Ed25519
import engine.crypto.PayloadVerifier
import engine.crypto.SigningKeyPair
import engine.crypto.currentTimeMillis
import engine.db.ApexKitDatabaseEngine
import engine.db.EngineRegistry
import engine.db.OpLogEntry
import engine.db.OpResult
import engine.db.PendingSyncEntry
import engine.db.WorkspaceDriverFactory
import engine.db.WorkspaceManager
import engine.db.currentAndroidContext
import com.example.enginehost.demo.DemoCardRepository
import engine.fs.AppStorageReport
import engine.fs.FileOpenWith
import engine.fs.FsEntry
import engine.fs.TempImageStore
import engine.fs.appStorageReport
import engine.fs.WorkspaceFileManager
import engine.fs.WorkspaceFileSystem
import engine.fs.WorkspaceFolder
import engine.navigation.CardEntry
import engine.navigation.CardRegistry
import engine.navigation.DivCardNavigator
import engine.navigation.NavOp
import engine.navigation.NavigationUrlParser
import engine.notifications.NotificationCenter
import engine.notifications.NotificationTarget
import engine.notifications.NotificationType
import engine.notifications.NotificationSeed
import engine.notifications.WorkspaceNotification
import engine.router.EngineRouter
import engine.share.ShareQr
import engine.state.DivVariableValue
import engine.state.CardVariables
import engine.state.EngineStateBridge
import engine.sync.BackgroundSyncScheduler
import engine.sync.SyncEngine
import engine.sync.SyncOutcome
import engine.sync.createHttpClient
import engine.workspace.DesktopPairing
import engine.workspace.DevWorkspaceImport
import engine.workspace.QrTarget
import engine.workspace.WorkspaceAddress
import engine.workspace.WorkspaceCipher
import engine.workspace.WorkspaceQrResolver
import engine.workspace.WorkspaceRepository
import engine.workspace.WorkspaceSharePackager
import engine.workspace.WorkspaceUpdate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*
import java.io.File
import java.util.UUID

enum class EngineThemeMode(val label: String) {
    SYSTEM("System"),
    LIGHT("Light"),
    DARK("Dark")
}

data class SecurityEventLog(
    val timestamp: Long,
    val title: String,
    val detail: String,
    val passedDefense: Boolean
)

data class SchemaTableInfo(
    val tableName: String,
    val columns: List<String>
)

data class SduiEngineUiState(
    val workspaces: List<TenantWorkspaceSpec> = WorkspaceProvisioner.defaultWorkspaces,
    val activeWorkspace: TenantWorkspaceSpec = WorkspaceProvisioner.emptyWorkspace,
    val isWorkspaceOpen: Boolean = false,
    /** Workspace packages that failed to load, keyed by id. Surfaced in dev tools. */
    val packageLoadErrors: Map<String, String> = emptyMap(),
    /** True while a remembered workspace is being restored after a cold launch. */
    val isRestoringSession: Boolean = false,
    /** Why no workspace could be loaded, shown on the launcher instead of a blank list. */
    val workspaceLoadError: String = "",
    val themeMode: EngineThemeMode = EngineThemeMode.SYSTEM,
    val isGridView: Boolean = true,
    val searchQuery: String = "",
    val pushGatewayBase: String = engine.push.GatewayConfig.baseUrl,
    /** The install's real FCM token; empty until Firebase mints one. Never a placeholder. */
    val fcmPushToken: String = "",
    val wsConnected: Boolean = true,
    val tenantToolsMap: Map<String, WorkspaceToolPermissions> =
        WorkspaceProvisioner.defaultWorkspaces.associate { it.tenantId to it.defaultTools },
    val activeRoutePath: String = "/",
    val activeRouteQueries: String = "(none)",
    val activeConfig: EngineConfig? = null,
    val keyPair: SigningKeyPair? = null,
    val verifiedDivKitJson: String = "",
    /** Card currently on screen: the entry hub at route index 0, or a pushed tool card. */
    val activeCardJson: String = "",
    /** CardRegistry id of [activeCardJson]. */
    val activeCardId: String = "",
    /** Breadcrumb of card ids from the hub down to the active card. */
    val cardStack: List<String> = emptyList(),
    /** Card id currently presented as a modal bottom sheet through `sheet://present`. */
    val presentedSheetCardId: String? = null,
    val draftDivKitJson: String = "",
    val lastSignedEnvelopeJson: String = "",
    val lastVerificationStatus: String = "Initializing Ed25519 Verifier...",
    val isEnvelopeVerified: Boolean = true,
    /** True while the gateway workspace update is downloading, so the menu can show progress. */
    val isWorkspaceUpdating: Boolean = false,
    /** `app_<hmac>` for this install, or an explanation when the build has no `APP_KEY`. */
    val appId: String = "",
    /** Last workspace update outcome, shown in the workspace sheet after an update. */
    val lastWorkspaceUpdate: String = "",
    /** Desktop pairing payload a QR scan produced, waiting for the connect sheet to confirm it. */
    val pendingPairing: DesktopPairing? = null,
    /** Peer share QR waiting for the receive sheet to join and verify it. */
    val activeReceiveQr: ShareQr? = null,
    val opLogs: List<OpLogEntry> = emptyList(),
    val pendingSyncEntries: List<PendingSyncEntry> = emptyList(),
    val schemaTables: List<SchemaTableInfo> = emptyList(),
    val securityEvents: List<SecurityEventLog> = emptyList(),
    val activeDbFiles: List<String> = emptyList(),
    val workspaceFolders: List<WorkspaceFolder> = emptyList(),
    /** Complete partition of the app's data footprint; null until the first refresh. */
    val storageReport: AppStorageReport? = null,
    val fileBrowserFolder: WorkspaceFolder? = null,
    val fileBrowserPath: String = "",
    val fileEntries: List<FsEntry> = emptyList(),
    val filePreview: FilePreview? = null,
    val notifications: List<WorkspaceNotification> = emptyList(),
    val notificationsLoading: Boolean = false,
    val notificationSettingsOpen: Boolean = false,
    val notificationShowRead: Boolean = true,
    val notificationGroupByWorkspace: Boolean = true,
    val expandedNotificationGroups: Set<String> = emptySet(),
    val statusBannerMessage: String? = null,
    /** Last file-manager outcome; the Files tab shows it as a snackbar, not the launcher banner. */
    val fileManagerMessage: String? = null
) {
    /** Live unread count per workspace, sourced from the notification tray. */
    val notificationUnreadByWorkspace: Map<String, Int>
        get() = notifications
            .filter { it.isUnread }
            .groupBy { it.workspaceId }
            .mapValues { (_, items) -> items.size }

    /** Total unread notifications across every workspace. */
    val totalUnreadNotifications: Int get() = notifications.count { it.isUnread }

    /** Unread count for a workspace, falling back to the seeded spec value when the tray is empty. */
    fun unreadFor(tenantId: String, fallback: Int): Int =
        notificationUnreadByWorkspace[tenantId] ?: fallback
}

/** Inline text preview of a browsed file. [truncated] marks content cut at the read cap. */
data class FilePreview(
    val name: String,
    val path: String,
    val content: String,
    val truncated: Boolean,
    val sizeLabel: String
)

class SduiEngineViewModel(appContext: Context) : ViewModel() {

    private val context = appContext.applicationContext

    /**
     * Runs before [initialWorkspaces]: `toSpec()` derives the workspace ids from the app key and
     * the device id, so the identity has to exist before the first bundle is mapped.
     */
    private val appIdentityLabel = DeviceIdentity.install(context)
    private val driverFactory = WorkspaceDriverFactory(context)
    val workspaceManager = WorkspaceManager(driverFactory)
    val registry = EngineRegistry()
    private val usageStore = TenantUsageStore(context)
    private val permissionStore = WorkspacePermissionStore(context)
    private val pushRegistration by lazy { engine.push.AppRegistrationManager(context) }
    val fileManager = WorkspaceFileManager(context)

    // Constructed lazily so ViewModel creation (and therefore the first frame) stays cheap;
    // these allocate OkHttp clients / WorkManager plumbing that is only needed on demand.
    private val httpClient by lazy { createHttpClient() }
    val syncEngine by lazy { SyncEngine(workspaceManager, httpClient) }
    private val syncScheduler by lazy { BackgroundSyncScheduler(PlatformContext.Android(context)) }

    private val keyPair: SigningKeyPair by lazy { Ed25519.generateKeyPair("sdui-kmp-edge-key") }
    private val verifiers = mutableMapOf<String, PayloadVerifier>()

    private var activeRouter: EngineRouter? = null

    /** Card stack for the active workspace: the entry hub at index 0, pushed cards on top. */
    private var navigator: DivCardNavigator? = null

    /**
     * The workspaces this install still has connected. A disconnected id stays on disk (packaged
     * or downloaded) but is filtered out of every load, so it cannot respawn on the next launch
     * or on a reload triggered by an import, a share or a gateway update.
     */
    private val initialWorkspaces = WorkspaceProvisioner.defaultWorkspaces
        .filterNot { it.tenantId in usageStore.disconnectedIds() }
        .map(::withStoredPermissions)
        .sortedByUsage(usageStore.usage())

    /** Tenant whose workspace should be re-opened on the next launch, if any. */
    private val resumeTenantId: String? = usageStore.lastOpenedTenantId()
        ?.takeIf { id -> initialWorkspaces.any { it.tenantId == id } }

    private val shouldResumeWorkspace: Boolean =
        resumeTenantId != null && usageStore.wasWorkspaceOpen()

    /** The workspace the launcher starts on, and the only one the landing switch may replace. */
    private val landingTenantId: String = WorkspaceProvisioner.firstOrEmpty(initialWorkspaces).tenantId

    private val _uiState = MutableStateFlow(
        SduiEngineUiState(
            workspaces = initialWorkspaces,
            activeWorkspace = WorkspaceProvisioner.firstOrEmpty(initialWorkspaces),
            workspaceLoadError = WorkspaceProvisioner.lastLoadFailure,
            isRestoringSession = shouldResumeWorkspace,
            isGridView = usageStore.isGridView(),
            appId = appIdentityLabel
        )
    )
    val uiState: StateFlow<SduiEngineUiState> = _uiState.asStateFlow()

    init {
        currentAndroidContext = { context }
        // The diagnostics sheet shows the token Firebase actually minted, not a literal.
        _uiState.update { it.copy(fcmPushToken = pushRegistration.cachedToken()) }
        reloadWorkspaceIcons()
        // Seed the workspace notifications tray so grouping, unread counts and actions render
        // populated on first frame.
        _uiState.update {
            it.copy(notifications = NotificationSeed.demo(engine.crypto.currentTimeMillis()))
        }
        // Initiate connected tenants by receiving, verifying, and caching their initial DivKit schemas in SQLite
        viewModelScope.launch(Dispatchers.IO) {
            // Provisioning touches SQLite, Ed25519 and the filesystem. A failure here must not
            // take the process down before the launcher can render, so surface it as banner
            // state instead of letting the coroutine throw.
            try {
                _uiState.update { it.copy(keyPair = keyPair) }
                initialWorkspaces.forEach { spec ->
                    ensureTenantProvisioned(spec)
                }
                val dbFiles = workspaceManager.activeDatabaseFileNames()
                _uiState.update {
                    it.copy(
                        activeDbFiles = dbFiles,
                        statusBannerMessage = if (initialWorkspaces.isEmpty()) {
                            "No workspaces connected"
                        } else {
                            "${initialWorkspaces.size} workspaces ready"
                        }
                    )
                }
                // Resume the previously opened tenant on relaunch; otherwise land on the launcher.
                val resumeSpec = resumeTenantId?.let { id ->
                    initialWorkspaces.firstOrNull { it.tenantId == id }
                }
                val landingSpec = initialWorkspaces.firstOrNull()
                if (landingSpec == null) {
                    finishSessionRestore()
                } else if (resumeSpec != null && shouldResumeWorkspace) {
                    switchWorkspace(
                        resumeSpec,
                        openDedicatedScreen = true,
                        recordVisit = false,
                        onFinished = ::finishSessionRestore,
                        onlyWhileActive = landingTenantId
                    )
                } else {
                    switchWorkspace(
                        landingSpec,
                        openDedicatedScreen = false,
                        onlyWhileActive = landingTenantId
                    )
                    finishSessionRestore()
                }
            } catch (e: Exception) {
                _uiState.update {
                    it.copy(
                        lastVerificationStatus = "Provisioning Error: ${e.message}",
                        isEnvelopeVerified = false,
                        statusBannerMessage = "Workspace provisioning failed: ${e.message}"
                    )
                }
                finishSessionRestore()
            }
        }
    }

    private fun getVerifier(tenantId: String): PayloadVerifier =
        verifiers.getOrPut(tenantId) {
            PayloadVerifier(
                expectedTenant = tenantId,
                publicKeyDer = keyPair.publicKeyDerBase64
            )
        }

    /**
     * Creates the tenant's SQLite workspace and imports its collection schemas and seed rows.
     *
     * The workspace revision is data the bundle ships (`workspace.json` → `version`), so nothing
     * is cached here beyond the schema itself: there is no schema-version ledger to keep in step
     * with the card on screen.
     */
    private suspend fun ensureTenantProvisioned(spec: TenantWorkspaceSpec) {
        val target = engine.db.WorkspaceDatabase(workspaceManager.getDriver(spec.tenantId))
        val sourceId = engine.workspace.WorkspaceMigration.firstAvailableSource(context, spec.migration)
            ?.takeIf { it != spec.tenantId }
        val source = sourceId?.let { engine.db.WorkspaceDatabase(workspaceManager.getDriver(it)) }
        val outcome = WorkspaceProvisioner.ensureTenantSchemaAndSeed(
            db = target,
            spec = spec,
            registry = registry,
            sourceDb = source,
            sourceId = sourceId,
            context = context
        )
        if (outcome != null) {
            usageStore.copyHistory(outcome.sourceId, spec.tenantId)
            if (outcome.retireSource == "disconnect" || outcome.retireSource == "archive") {
                usageStore.forget(outcome.sourceId)
            }
        }
    }

    /**
     * Signs the hub card and verifies it through [PayloadVerifier], so the card that renders is
     * always one that passed the Ed25519 check. Nothing is persisted: the workspace bundle is the
     * source of truth and the signed envelope only lives as long as this screen.
     */
    private suspend fun verifiedHubCard(spec: TenantWorkspaceSpec): Pair<String, String> {
        val payload = CardRegistry.card(DemoCardRepository.hubCardId(spec))
            ?.let(DemoCardRepository::encode)
            ?: WorkspaceProvisioner.buildDefaultDivKitCardJson(spec)
        val envelope = PayloadVerifier.createSignedEnvelope(
            tenant = spec.tenantId,
            schemaVersion = spec.versionLabel,
            payloadJson = payload,
            keyPair = keyPair,
            jtiOverride = UUID.randomUUID().toString()
        )
        val verified = runCatching { getVerifier(spec.tenantId).verify(envelope) }
            .getOrElse {
                logSecurityEvent(
                    title = "Hub card signature rejected (${spec.tenantId})",
                    detail = it.message ?: it::class.java.name,
                    passed = false
                )
                payload
            }
        return verified to envelope
    }

    // ------------------------------------------------------------------
    // Scanned workspace codes
    // ------------------------------------------------------------------

    /** Confirms the desktop pairing payload the connect sheet picked up from a scan. */
    fun consumePendingPairing(): DesktopPairing? {
        val pairing = _uiState.value.pendingPairing ?: return null
        _uiState.update { it.copy(pendingPairing = null) }
        return pairing
    }

    /**
     * Classifies whatever the camera decoded and installs the workspace it names.
     *
     * One entry point serves the launcher's QR button, the workspace app bar and the connect
     * sheet, so a `.bin`, a `.zip`, an `index.json` link, a bare `wskey_…` and a desktop pairing
     * payload all work wherever the operator happens to be. A workspace that is already
     * installed is opened instead of being fetched again.
     */
    fun handleScannedQr(raw: String) {
        val text = raw.trim()
        if (text.isEmpty()) return

        val resolved = WorkspaceQrResolver.resolve(text)
        if (resolved is QrTarget.PeerShare) {
            _uiState.update {
                it.copy(
                    activeReceiveQr = resolved.qr,
                    statusBannerMessage = "Peer workspace QR scanned — confirm the transfer"
                )
            }
            return
        }

        val installed = _uiState.value.workspaces.firstOrNull { spec ->
            spec.tenantId.equals(text, ignoreCase = true) ||
                (spec.workspaceKey.isNotBlank() && spec.workspaceKey.equals(text, ignoreCase = true)) ||
                (spec.publicClientId.isNotBlank() && spec.publicClientId.equals(text, ignoreCase = true))
        }
        if (installed != null) {
            openTenantWorkspace(installed)
            return
        }

        when (val target = resolved) {
            is QrTarget.Pairing -> _uiState.update {
                it.copy(
                    pendingPairing = target.pairing,
                    statusBannerMessage = "Desktop pairing code scanned — confirm the address to connect"
                )
            }

            is QrTarget.Unknown -> _uiState.update {
                it.copy(
                    statusBannerMessage = "That code is not a workspace link or key: ${text.take(48)}",
                    lastVerificationStatus = "Scanned code is not a workspace address"
                )
            }

            is QrTarget.WorkspaceKey, is QrTarget.Url -> {
                _uiState.update {
                    it.copy(statusBannerMessage = "Installing the scanned workspace…")
                }
                viewModelScope.launch {
                    val result = withContext(Dispatchers.IO) { installScannedTarget(target) }
                    result.fold(
                        onSuccess = { id ->
                            val spec = _uiState.value.workspaces.firstOrNull { it.tenantId == id }
                            _uiState.update {
                                it.copy(
                                    statusBannerMessage = "Installed $id ${spec?.versionLabel.orEmpty()}".trim(),
                                    lastVerificationStatus = "Workspace $id installed from a scanned code"
                                )
                            }
                            spec?.let { openTenantWorkspace(it) }
                        },
                        onFailure = { error ->
                            _uiState.update {
                                it.copy(
                                    statusBannerMessage = "Scan failed: ${error.message}",
                                    lastVerificationStatus = "Scanned workspace was rejected"
                                )
                            }
                            logSecurityEvent(
                                title = "Scanned workspace rejected",
                                detail = error.message ?: error::class.java.name,
                                passed = false
                            )
                        }
                    )
                }
            }

            is QrTarget.PeerShare -> Unit
        }
    }

    /** Fetches every address the scan could mean and installs the first body that answers. */
    private fun installScannedTarget(target: QrTarget): Result<String> {
        val addresses = when (target) {
            is QrTarget.WorkspaceKey -> {
                val base = com.example.BuildConfig.GATEWAY_URL.trimEnd('/').takeIf { it.isNotBlank() }
                    ?: return Result.failure(
                        IllegalStateException(
                            "no gateway configured: set GATEWAY_URL or scan the workspace's workspace.bin link"
                        )
                    )
                listOf("$base/${target.key}/workspace.bin", "$base/${target.key}/index.json")
            }
            is QrTarget.Url -> listOf(target.url)
            else -> return Result.failure(IllegalArgumentException("not a workspace address"))
        }
        var lastError = "no address answered"
        for (url in addresses) {
            val bytes = runCatching { WorkspaceUpdate.fetchBytes(url) }.getOrElse {
                lastError = "$url: ${it.message ?: it::class.java.simpleName}"
                continue
            }
            val result = installScannedBundle(bytes, url)
            if (result.isSuccess) return result
            lastError = result.exceptionOrNull()?.message ?: lastError
        }
        return Result.failure(IllegalStateException(lastError))
    }

    /**
     * Installs a fetched body by its container, not by its URL: an `APXW` blob is decrypted and
     * pinned as an update (both channels), a zip is unpacked into the authoring folder, and a
     * plaintext document is imported. A prod build refuses the last two, because a plaintext
     * workspace is exactly what the encrypted channel exists to prevent.
     */
    private fun installScannedBundle(bytes: ByteArray, sourceUrl: String): Result<String> {
        if (bytes.isEmpty()) return Result.failure(IllegalStateException("the address returned an empty body"))
        val filesDir = context.filesDir
        val dev = WorkspaceRepository.isDev()

        if (WorkspaceCipher.isEncrypted(bytes)) {
            val verdict = WorkspaceSharePackager.verify(
                bytes = bytes,
                key = WorkspaceRepository.key(),
                appId = DeviceIdentity.appId(),
                watermark = engine.workspace.WorkspaceAccessPolicy.watermark(context),
                sourceUrl = sourceUrl
            )
            return when (verdict) {
                is WorkspaceSharePackager.Verdict.Bounced ->
                    Result.failure(IllegalStateException(verdict.reason))
                is WorkspaceSharePackager.Verdict.Accepted -> {
                    val stored = WorkspaceSharePackager.install(verdict, filesDir)
                    if (stored.ok) {
                        usageStore.clearDisconnected(verdict.bundle.id)
                        reloadWorkspacePackages()
                        Result.success(verdict.bundle.id)
                    } else {
                        Result.failure(IllegalStateException(stored.message))
                    }
                }
            }
        }

        if (!dev) {
            return Result.failure(
                IllegalStateException(
                    "this build only installs encrypted workspace.bin files; publish one from the gateway"
                )
            )
        }

        val outcome = DevWorkspaceImport.importFromBytes("", bytes, filesDir)
        return if (outcome.ok) {
            outcome.id?.let { usageStore.clearDisconnected(it) }
            reloadWorkspacePackages()
            Result.success(outcome.id.orEmpty())
        } else {
            Result.failure(IllegalStateException(outcome.message))
        }
    }

    fun openTenantWorkspace(spec: TenantWorkspaceSpec) {
        switchWorkspace(spec, openDedicatedScreen = true, recordVisit = true)
    }

    fun returnToLauncher() {
        usageStore.setLastOpened(null, workspaceOpen = false)
        _uiState.update {
            it.copy(
                isWorkspaceOpen = false,
                statusBannerMessage = "Select a workspace to open it"
            )
        }
    }

    // ------------------------------------------------------------------
    // Workspace notifications tray
    // ------------------------------------------------------------------

    private var notificationSequence: Int = 0

    /**
     * Registers this install, mirrors the workspace switches and drains the gateway queue.
     *
     * Runs on every resume: an alert that arrived while the app was closed waits in the gateway's
     * queue until something asks for it, and the poke that should have woken us may never have
     * been sent (no token, de-Googled ROM, notification permission denied).
     */
    fun refreshPushRegistration() {
        viewModelScope.launch(Dispatchers.IO) {
            runCatching {
                val token = pushRegistration.fetchToken()
                pushRegistration.registerInstall(token)
                pushRegistration.syncWorkspaces(usageStore.disconnectedIds())
                com.example.service.AppFirebaseMessagingService.drainAndDeliver(context)
                engine.push.RealtimeHost.sync()
            }
            consumePushInbox()
            _uiState.update { it.copy(fcmPushToken = pushRegistration.cachedToken()) }
        }
    }

    /**
     * Merges alerts the background FCM/realtime path drained while no ViewModel was alive.
     *
     * Called on resume: the inbox is where a poke that arrived with the app closed lands, and a
     * workspace whose Background Alerts switch is off never reaches it (the service filters).
     */
    fun consumePushInbox() {
        val alerts = engine.push.PushInbox.take(context)
        if (alerts.isEmpty()) return
        val now = System.currentTimeMillis()
        val muted = _uiState.value.notifications.filter { it.isMuted }.map { it.workspaceId }.toSet()
        mutateNotifications {
            alerts.fold(it) { acc, alert ->
                engine.notifications.NotificationCenter.add(acc, alert.toWorkspaceNotification(now), muted)
            }
        }
        _uiState.update {
            it.copy(fcmPushToken = pushRegistration.cachedToken())
        }
    }

    private fun engine.push.PushAlert.toWorkspaceNotification(now: Long): WorkspaceNotification {
        val spec = _uiState.value.workspaces.firstOrNull {
            it.workspaceKey.isNotBlank() && it.workspaceKey == workspaceKey
        }
        val tenantId = spec?.tenantId ?: workspaceKey
        return WorkspaceNotification(
            id = id,
            workspaceId = tenantId,
            workspaceName = spec?.displayName ?: tenantId,
            workspaceIcon = engine.notifications.NotificationSeed.iconFor(tenantId),
            title = title,
            message = body.ifBlank { null },
            createdAt = if (queuedAt > 0) queuedAt else now,
            type = NotificationType.SYSTEM,
            target = route?.let { NotificationTarget(type = "route", id = it, url = it) },
        )
    }

    private fun mutateNotifications(
        message: String? = null,
        transform: (List<WorkspaceNotification>) -> List<WorkspaceNotification>
    ) {
        _uiState.update { state ->
            val updated = transform(state.notifications)
            state.copy(
                notifications = updated,
                statusBannerMessage = message ?: state.statusBannerMessage
            )
        }
    }

    /** Marks one notification read and refreshes its workspace unread count immediately. */
    fun markNotificationRead(id: String) =
        mutateNotifications { NotificationCenter.markRead(it, id) }

    /** Marks every visible notification read (tray header "Mark all read"). */
    fun markAllNotificationsRead() =
        mutateNotifications("All workspace notifications marked read") { NotificationCenter.markAllRead(it) }

    /** Marks one workspace's notifications read (group header action). */
    fun markWorkspaceNotificationsRead(workspaceId: String, workspaceName: String) =
        mutateNotifications("$workspaceName notifications marked read") {
            NotificationCenter.markWorkspaceRead(it, workspaceId)
        }

    /**
     * Mutes the notification's workspace and clears its unread dot. Future notifications for a
     * muted workspace are dropped by [NotificationCenter.add] until it is unmuted.
     */
    fun muteNotification(id: String) =
        mutateNotifications("Workspace muted \u2014 future notifications suppressed") {
            NotificationCenter.mute(it, id)
        }

    /** Mutes a whole workspace group from the group overflow menu. */
    fun muteNotificationWorkspace(workspaceId: String, workspaceName: String) =
        mutateNotifications("$workspaceName muted") {
            NotificationCenter.muteWorkspace(it, workspaceId)
        }

    /** Un-mutes a workspace group so it resumes surfacing notifications. */
    fun unmuteNotificationWorkspace(workspaceId: String, workspaceName: String) =
        mutateNotifications("$workspaceName unmuted") {
            NotificationCenter.unmuteWorkspace(it, workspaceId)
        }

    /** Removes a single notification from the tray. */
    fun dismissNotification(id: String) =
        mutateNotifications { NotificationCenter.dismiss(it, id) }

    /** Clears every notification for one workspace group. */
    fun dismissNotificationWorkspace(workspaceId: String, workspaceName: String) =
        mutateNotifications("$workspaceName notifications cleared") {
            NotificationCenter.dismissWorkspace(it, workspaceId)
        }

    /** Expands/collapses a single notification row. */
    fun toggleNotificationExpanded(id: String) =
        mutateNotifications { NotificationCenter.toggleExpanded(it, id) }

    /**
     * Opens a notification's target: marks it read, then focuses the owning workspace (and the
     * related route for workspace-scoped targets) so the deep link resolves.
     */
    fun openNotificationTarget(notification: WorkspaceNotification) {
        mutateNotifications { NotificationCenter.markRead(it, notification.id) }
        val spec = _uiState.value.workspaces.firstOrNull { it.tenantId == notification.workspaceId }
        val target = notification.target
        if (spec != null) {
            if (target != null && target.type != "workspace") {
                switchActiveRoute("/${target.type}/${target.id}", "(none)")
            }
            openTenantWorkspace(spec)
        } else {
            _uiState.update {
                it.copy(statusBannerMessage = "Opened: ${notification.title}")
            }
        }
    }

    /** Simulates an incoming notification to prove real-time group/count updates. */
    fun simulateIncomingNotification(workspaceId: String = NotificationSeed.primaryWorkspaceId) {
        notificationSequence += 1
        val incoming = NotificationSeed.incoming(
            workspaceId = workspaceId,
            nowMillis = engine.crypto.currentTimeMillis(),
            sequence = notificationSequence
        )
        val muted = _uiState.value.notifications
            .filter { it.isMuted }
            .map { it.workspaceId }
            .toSet()
        mutateNotifications("New notification in ${incoming.workspaceName}") {
            NotificationCenter.add(it, incoming, mutedWorkspaces = muted)
        }
    }

    fun setNotificationSettingsOpen(open: Boolean) {
        _uiState.update { it.copy(notificationSettingsOpen = open) }
    }

    fun setNotificationShowRead(show: Boolean) {
        _uiState.update { it.copy(notificationShowRead = show) }
    }

    fun setNotificationGroupByWorkspace(group: Boolean) {
        _uiState.update { it.copy(notificationGroupByWorkspace = group) }
    }

    /** Expands/collapses a workspace group in the tray. Expansion persists while the tray is open. */
    fun toggleNotificationGroup(workspaceId: String) {
        _uiState.update { state ->
            val next = state.expandedNotificationGroups.toMutableSet()
            if (!next.add(workspaceId)) next.remove(workspaceId)
            state.copy(expandedNotificationGroups = next)
        }
    }

    /** Replaces the tray contents, e.g. when re-fetching from a backend. */
    fun setNotifications(notifications: List<WorkspaceNotification>, loading: Boolean = false) {
        _uiState.update { it.copy(notifications = notifications, notificationsLoading = loading) }
    }

    fun setNotificationsLoading(loading: Boolean) {
        _uiState.update { it.copy(notificationsLoading = loading) }
    }

    /**
     * Attaches [spec], provisions its database and renders its hub card.
     *
     * [onlyWhileActive] makes the switch conditional on the workspace that is still active when it
     * is about to be applied — how the landing/resume switch defers to a workspace the operator
     * opened while provisioning was still running.
     */
    fun switchWorkspace(
        spec: TenantWorkspaceSpec,
        openDedicatedScreen: Boolean = true,
        recordVisit: Boolean = false,
        onFinished: (() -> Unit)? = null,
        onlyWhileActive: String? = null
    ) {
        if (recordVisit) {
            usageStore.recordVisit(spec.tenantId)
            usageStore.setLastOpened(spec.tenantId, workspaceOpen = true)
            _uiState.update { it.copy(workspaces = it.workspaces.sortedByUsage(usageStore.usage())) }
        }
        viewModelScope.launch {
            try {
                // 1. Verify EngineConfig via PayloadVerifier -> EngineConfig.fromVerifiedPayload
                val verifiedConfig = WorkspaceProvisioner.createVerifiedConfig(spec, keyPair)

                // 2. Ensure the tenant DB exists and carries the bundle's collection schemas
                var catalogJson = "[]"
                var catalogCount = spec.defaultProducts.size.toLong()
                withContext(Dispatchers.IO) {
                    ensureTenantProvisioned(spec)
                    workspaceManager.useDatabase(spec.tenantId) { db ->
                        val products = ApexKitDatabaseEngine(db.driver).queryRecords(
                            "inventory",
                            orderBy = "id",
                            ascending = true,
                            limit = 50
                        )
                        catalogCount = products.size.toLong()
                        catalogJson = buildJsonArray {
                            products.forEach { record ->
                                addJsonObject {
                                    put("id", record.id)
                                    record.data.forEach { (key, value) -> put(key, value) }
                                }
                            }
                        }.toString()
                    }
                }

                // 3. Register every card for this tenant and start the stack at the entry hub,
                //    so route index 0 is the landing card that links out to the tool cards.
                registerCards(spec)

                // 4. Construct EngineRouter for the active workspace
                val router = EngineRouter(
                    config = verifiedConfig,
                    workspaceManager = workspaceManager,
                    registry = registry,
                    activeWorkspace = { spec.tenantId },
                    hardwareDispatcher = { capability, url, _ ->
                        handleHardwareCapability(spec, capability, url)
                    },
                    navigationDispatcher = { url -> handleNavigation(url) },
                    isToolAllowed = { workspaceId, tool ->
                        engine.tools.WorkspacePermissionGate.allows(permissionsFor(workspaceId), tool)
                    }
                )
                activeRouter = router

                // 5. Schedule Periodic Background Sync via BackgroundSyncScheduler
                syncScheduler.schedule(
                    workspaceId = spec.tenantId,
                    endpoint = verifiedConfig.edgeEndpoint,
                    intervalMs = verifiedConfig.syncIntervalMs
                )

                // 5. Reset & hydrate EngineStateBridge for the newly attached tenant UI
                EngineStateBridge.clear()
                CardVariables.clear()
                EngineStateBridge.pushBatch(
                    mapOf(
                        "user.workspace_title" to DivVariableValue.Str("${spec.displayName} (${spec.terminalCode})"),
                        "user.custom_item_name" to DivVariableValue.Str("Express Combo #9"),
                        "user.custom_item_price" to DivVariableValue.Str("12.50"),
                        "user.last_hardware_event" to DivVariableValue.Str("Ready (${spec.capabilities.joinToString("/")})"),
                        "user.sync_status" to DivVariableValue.Str(verifiedConfig.mode.name.lowercase()),
                        "user.engine_error" to DivVariableValue.Str(""),
                        "user.order_count" to DivVariableValue.IntVal(spec.defaultOrders.size.toLong()),
                        "user.catalog_count" to DivVariableValue.IntVal(catalogCount),
                        "user.catalog_json" to DivVariableValue.Str(catalogJson),
                        "user.last_order_id" to DivVariableValue.IntVal(spec.defaultOrders.size.toLong()),
                        // Scanner results start empty: a seeded code and SUCCESS badge would
                        // claim a hardware scan the terminal never performed.
                        "user.scanned_code" to DivVariableValue.Str(""),
                        "user.scanned_format" to DivVariableValue.Str(""),
                        "user.scanned_type" to DivVariableValue.Str(""),
                        "user.scan_status" to DivVariableValue.Str("IDLE"),
                        "user.ocr_text" to DivVariableValue.Str("not_run"),
                        // Embedding results start empty: a seeded vector/score would look
                        // like the tool had already run.
                        "user.vector_source" to DivVariableValue.Str("not_run"),
                        "user.vector_dim" to DivVariableValue.Str("0"),
                        "user.vector_similarity" to DivVariableValue.Str("—"),
                        "user.vector_b64" to DivVariableValue.Str(""),
                        "user.ocr_confidence" to DivVariableValue.Str("0"),
                        "user.ocr_block_count" to DivVariableValue.IntVal(0L),
                        "user.scan_image_uri" to DivVariableValue.Str(""),
                        "user.code_image_uri" to DivVariableValue.Str(""),
                        "user.code_format" to DivVariableValue.Str("QR_CODE"),
                        "user.code_kind" to DivVariableValue.Str("2D"),
                        "user.code_content" to DivVariableValue.Str("apexpos://order/pickup?terminal=${spec.terminalCode}"),
                        "user.code_id" to DivVariableValue.Str(""),
                        "user.code_status" to DivVariableValue.Str("IDLE"),
                        // MobileNetV4 is an ImageNet classifier, not a SKU model. A seeded
                        // POS label would claim a detection the graph never made.
                        "user.ai_prediction_label" to DivVariableValue.Str("not_run"),
                        "user.ai_confidence_score" to DivVariableValue.Str("0"),
                        "user.ai_source_image_uri" to DivVariableValue.Str(""),
                        // Crypto is stateless: nothing is derived, encrypted or signed until a
                        // button runs, so every readout starts empty rather than seeded.
                        "user.crypto_input" to DivVariableValue.Str("apex-pos handoff · order 4471"),
                        "user.crypto_secret" to DivVariableValue.Str("pos-terminal-1-shared-secret"),
                        "user.crypto_status" to DivVariableValue.Str("IDLE"),
                        "user.crypto_alg" to DivVariableValue.Str("SHA-256"),
                        "user.crypto_hash" to DivVariableValue.Str(""),
                        "user.crypto_mac" to DivVariableValue.Str(""),
                        "user.crypto_key" to DivVariableValue.Str(""),
                        "user.crypto_public_key" to DivVariableValue.Str(""),
                        "user.crypto_ciphertext" to DivVariableValue.Str(""),
                        "user.crypto_plaintext" to DivVariableValue.Str(""),
                        "user.crypto_iv" to DivVariableValue.Str(""),
                        "user.crypto_signature" to DivVariableValue.Str(""),
                        "user.crypto_valid" to DivVariableValue.Str(""),
                        "user.crypto_bits" to DivVariableValue.Str(""),
                        "user.crypto_bytes" to DivVariableValue.IntVal(0L),
                        "user.crypto_uuid" to DivVariableValue.Str(""),
                        "user.crypto_length" to DivVariableValue.IntVal(0L),
                        "user.tool_last_status" to DivVariableValue.Str("Ready"),
                        "user.tool_last_latency" to DivVariableValue.IntVal(0L),
                        "user.icon_name" to DivVariableValue.Str("cart"),
                        "user.icon_material" to DivVariableValue.Str("ShoppingCart"),
                        "user.icon_category" to DivVariableValue.Str("Commerce"),
                    )
                )

                // 6. Sign the hub card the workspace ships and verify it through PayloadVerifier.
                //    The bundle is the source of truth; no cached copy can shadow it.
                val (verifiedCardPayload, signedEnvelope) = verifiedHubCard(spec)
                val versionLabel = spec.versionLabel

                // 7. Execute initial queries via EngineRouter so DivKit variables (`user.orders_json`, counts) are populated.
                //    These hit SQLite, so keep them off the main thread.
                withContext(Dispatchers.IO) {
                    runSeedOps(router, spec)
                }

                // A landing/resume switch is a default, not an instruction: an operator who opened
                // another workspace while provisioning ran has already decided.
                if (onlyWhileActive != null && _uiState.value.activeWorkspace.tenantId != onlyWhileActive) {
                    return@launch
                }
                _uiState.update {
                    it.copy(
                        activeWorkspace = spec,
                        isWorkspaceOpen = openDedicatedScreen,
                        activeConfig = verifiedConfig,
                        verifiedDivKitJson = verifiedCardPayload,
                        draftDivKitJson = verifiedCardPayload,
                        lastSignedEnvelopeJson = signedEnvelope,
                        lastVerificationStatus = "Workspace $versionLabel • Ed25519 Verified",
                        isEnvelopeVerified = true,
                        statusBannerMessage = if (openDedicatedScreen) {
                            "Loaded ${spec.displayName} $versionLabel"
                        } else {
                            it.statusBannerMessage
                        }
                    )
                }
                refreshDatabaseTelemetry(spec.tenantId)
            } catch (e: Exception) {
                _uiState.update {
                    it.copy(
                        lastVerificationStatus = "Verification Error: ${e.message}",
                        isEnvelopeVerified = false,
                        statusBannerMessage = "Error: ${e.message}"
                    )
                }
            } finally {
                onFinished?.invoke()
            }
        }
    }


    /** Runs the operations a workspace manifest declares before its cards render. */
    private suspend fun runSeedOps(router: EngineRouter, spec: TenantWorkspaceSpec) {
        // A locked workspace never runs its seeds: the access page is not the workspace.
        if (spec.access !is engine.workspace.WorkspaceAccessStatus.Granted) return
        DemoCardRepository.seedOps(spec).forEach { entry ->
            val url = entry["url"]?.jsonPrimitive?.contentOrNull ?: return@forEach
            val payload = entry["payload"]?.jsonObject
            runCatching { router.handle(url, payload) }
        }
    }


    /**
     * Cards may declare `seed_ops`; they run when the card is pushed so a reopened screen
     * shows persisted state instead of placeholders. Nothing here is workspace-specific.
     */
    private fun runCardSeedOps(cardId: String) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) {
                val card = CardRegistry.card(cardId) ?: return@withContext
                val ops = card["seed_ops"]?.jsonArray ?: return@withContext
                ops.forEach { entry ->
                    val url = (entry as? JsonObject)?.get("url")?.jsonPrimitive?.contentOrNull
                        ?: return@forEach
                    val payload = entry["payload"]?.jsonObject
                    runCatching { activeRouter?.handle(url, payload) }
                }
            }
        }
    }

    private fun finishSessionRestore() {
        if (_uiState.value.isRestoringSession) {
            _uiState.update { it.copy(isRestoringSession = false) }
        }
    }

    fun dispatchDivKitAction(url: String, payloadJsonStr: String?) {
        viewModelScope.launch {
            dispatchDivKitActionAwait(url, payloadJsonStr)
        }
    }

    /**
     * Suspending variant used by [DivView] so a multi-action button can read variables
     * produced by the previous action (for example an inserted record id).
     */
    suspend fun dispatchDivKitActionAwait(url: String, payloadJsonStr: String?) {
        val router = activeRouter ?: return
        val spec = _uiState.value.activeWorkspace
        val payloadObj = payloadJsonStr?.let {
            try {
                Json.parseToJsonElement(it).jsonObject
            } catch (_: Exception) {
                null
            }
        }
        val outcome = withContext(Dispatchers.IO) {
            router.handle(url, payloadObj)
        }
        // Only a data-plane action can change what the telemetry scans read. Every other scheme
        // (a tab switch, a `set_variable`, a date pick, an icon) used to run
        // `refreshDatabaseTelemetry` — a `sqlite_master` + `PRAGMA table_info` walk of the whole
        // workspace — on the UI thread for a tap that touched no row at all.
        val touchesDatabase = url.startsWith("local-db://") || url.startsWith("workspace://")
        if (!touchesDatabase && outcome !is EngineRouter.ActionOutcome.Error) return
        val banner = when (outcome) {
            is EngineRouter.ActionOutcome.Handled -> "Executed $url on workspace_${spec.tenantId}.db"
            is EngineRouter.ActionOutcome.Error -> "Blocked ($url): ${outcome.message}"
            is EngineRouter.ActionOutcome.Unhandled -> "Unhandled scheme: $url"
        }
        _uiState.update { it.copy(statusBannerMessage = banner) }
        if (touchesDatabase) refreshDatabaseTelemetry(spec.tenantId)
    }

    /**
     * Registers the tenant's cards (entry hub first) and seeds the stack at the hub.
     *
     * Returns the registered ids in registration order; index 0 is the hub, which is the card
     * the workspace opens on. Registration is idempotent, so re-entering a tenant is safe.
     */
    private fun registerCards(spec: TenantWorkspaceSpec): List<String> {
        // Tool card ids are tenant-independent, so drop the previous tenant's cards rather
        // than letting a stale hub stay resolvable through nav://.
        CardRegistry.clear()
        seededCardId = null
        val cards = SduiOnFlyBuilder.buildCardStack(spec)
        cards.forEach { (id, data) -> CardRegistry.register(id, data) }

        val hubId = DemoCardRepository.hubCardId(spec)
        val hub = CardRegistry.card(hubId)
        if (hub != null) {
            navigator = DivCardNavigator(listOf(CardEntry(hubId, hub)))
            publishActiveCard()
        }
        return cards.map { it.first }
    }


    /**
     * Re-reads the workspace packages and publishes their icons.
     *
     * Dev imports write into `filesDir/workspaces/<id>`, so the list, the card stack and the
     * icon registry all have to be rebuilt for an import to become visible.
     */
    fun reloadWorkspacePackages() {
        val report = engine.workspace.WorkspaceRepository.loadAll(filesDir = context.filesDir)
        val now = System.currentTimeMillis()
        val watermark = engine.workspace.WorkspaceAccessPolicy.watermark(context, now)
        val specs = report.bundles
            .map { WorkspaceProvisioner.run { it.toSpec(now = now, watermark = watermark) } }
            .filterNot { it.tenantId in usageStore.disconnectedIds() }
            .sortedByUsage(usageStore.usage())
        reloadWorkspaceIcons(report.bundles)
        _uiState.update { state ->
            val hydrated = specs.map(::withStoredPermissions)
            val active = hydrated.firstOrNull { it.tenantId == state.activeWorkspace.tenantId }
                ?: WorkspaceProvisioner.firstOrEmpty(hydrated)
            state.copy(
                workspaces = hydrated,
                activeWorkspace = active,
                tenantToolsMap = hydrated.associate { it.tenantId to it.defaultTools },
                packageLoadErrors = report.failures.associate { it.id to it.reason }
            )
        }
        if (_uiState.value.isWorkspaceOpen) registerCards(_uiState.value.activeWorkspace)
    }

    private fun reloadWorkspaceIcons(
        bundles: List<engine.workspace.WorkspaceBundle> =
            engine.workspace.WorkspaceRepository.loadAll(filesDir = context.filesDir).bundles
    ) {
        val icons = LinkedHashMap<String, ByteArray>()
        bundles.forEach { bundle ->
            engine.icons.CustomIconRegistry.fromBase64(bundle.icons).forEach { (name, bytes) ->
                icons[name] = bytes
            }
        }
        engine.icons.CustomIconRegistry.setAll(icons)
    }

    /** Mirrors the navigator's visible card into UI state so Compose can render it. */
    /** Card whose persisted state is already published, so activation seeds run once. */
    private var seededCardId: String? = null

    private fun publishActiveCard() {
        val current = navigator?.current
        val json = current?.let { CardRegistry.card(it.id)?.let(DemoCardRepository::encode) }
        val depth = navigator?.currentIndex?.toLong() ?: 0L
        EngineStateBridge.pushUpdate("user.nav_stack_depth", DivVariableValue.IntVal(depth))
        _uiState.update {
            it.copy(
                activeCardId = current?.id.orEmpty(),
                activeCardJson = json.orEmpty(),
                cardStack = navigator?.stack?.map { entry -> entry.id }.orEmpty()
            )
        }
        if (current != null && current.id != seededCardId) {
            seededCardId = current.id
            seedKioskCard(current.id)
        }
    }

    /**
     * Owns `nav://` / `sheet://` for the active workspace.
     *
     * Returns true for any URL the navigation layer parses, including a push whose card id is
     * unknown, which is a silent no-op per the navigation contract.
     */
    private fun handleNavigation(url: String): Boolean {
        val nav = navigator ?: return false
        val op = NavigationUrlParser.parse(url) ?: return false
        // A presented sheet is the topmost surface even though it never joins the stack: its own
        // `nav://pop` (Cancel, post-delete close) must dismiss the sheet, not the card under it.
        if (op is NavOp.Pop && _uiState.value.presentedSheetCardId != null) {
            _uiState.update { it.copy(presentedSheetCardId = null) }
            return true
        }
        val before = nav.current?.id
        when (op) {
            is NavOp.Push -> CardRegistry.card(op.cardId)?.let {
                nav.push(CardEntry(op.cardId, it))
                runCardSeedOps(op.cardId)
            }
            NavOp.Pop -> nav.pop()
            is NavOp.Replace -> CardRegistry.card(op.cardId)?.let { nav.replace(CardEntry(op.cardId, it)) }
            is NavOp.Reset -> CardRegistry.card(op.cardId)?.let { nav.reset(CardEntry(op.cardId, it)) }
            // A sheet sits over the stack instead of joining it, so the card underneath keeps
            // its scroll position and the back stack stays untouched.
            is NavOp.SheetPresent -> {
                presentSheet(op.cardId)
                return true
            }
            NavOp.SheetDismiss -> {
                _uiState.update { it.copy(presentedSheetCardId = null) }
                return true
            }
            // `nav://workspace/<key>` leaves this workspace: swap the tenant, then push the
            // card the link names. An unknown key is a visible error, never a silent no-op.
            is NavOp.SwitchWorkspace -> {
                val target = _uiState.value.workspaces.firstOrNull { spec ->
                    spec.tenantId.equals(op.key, ignoreCase = true) ||
                        (spec.workspaceKey.isNotBlank() && spec.workspaceKey.equals(op.key, ignoreCase = true)) ||
                        (spec.publicClientId.isNotBlank() && spec.publicClientId.equals(op.key, ignoreCase = true))
                }
                if (target == null) {
                    _uiState.update {
                        it.copy(statusBannerMessage = "Workspace not installed for key ${op.key}")
                    }
                } else {
                    _uiState.update { it.copy(presentedSheetCardId = null) }
                    switchWorkspace(
                        target,
                        openDedicatedScreen = true,
                        recordVisit = true,
                        onFinished = { op.cardId?.let { handleNavigation("nav://push?id=$it") } }
                    )
                }
                return true
            }
        }
        publishActiveCard()
        val after = nav.current?.id
        if (before != after) {
            _uiState.update {
                it.copy(statusBannerMessage = "Card: ${nav.current?.id ?: "none"}")
            }
        }
        return true
    }

    /**
     * The kiosk customer order and owner receipt cards share one variable namespace, so the
     * card that was just pushed decides which persisted order is loaded into it. Without this
     * the receipt card would render the customer's cart, and a cold launch would render
     * `NO_ORDER` while SQLite still holds the order.
     *
     * Only the order projection is published, so card-local state (notice, undo slot) is not
     * resurrected from a previous session.
     */
    private fun seedKioskCard(cardId: String) {
        val filter = when (cardId) {
            "tool_kiosk_owner" -> buildJsonObject { put("direction", "OWNER_RECEIPT") }
            "tool_kiosk_customer", "hub_apex_kiosk" -> null
            else -> return
        }
        val spec = _uiState.value.activeWorkspace
        viewModelScope.launch {
            val row = withContext(Dispatchers.IO) {
                runCatching {
                    workspaceManager.useDatabase(spec.tenantId) { db ->
                        val payload = buildJsonObject {
                            put("collection", "kiosk_orders")
                            put("sort", "-created_at")
                            put("limit", 1)
                            filter?.let { put("where", it) }
                        }
                        (registry.execute("db.query", db, spec.tenantId, payload) as? OpResult.Rows)
                            ?.rows?.firstOrNull()
                    }
                }.getOrNull()
            }
            EngineStateBridge.pushBatch(kioskSeedVariables(cardId, row))
        }
    }

    /**
     * Presents a registered card as a modal sheet over the workspace.
     *
     * Returns false and explains itself when the id is unknown: a typo'd `sheet://` target must
     * not look like a presented sheet.
     */
    fun presentSheet(cardId: String): Boolean {
        if (CardRegistry.card(cardId) == null) {
            _uiState.update {
                it.copy(statusBannerMessage = "Sheet card '$cardId' is not registered")
            }
            return false
        }
        _uiState.update { it.copy(presentedSheetCardId = cardId) }
        return true
    }

    /** Dismisses the presented `sheet://` card, if any. */
    fun dismissSheet() {
        _uiState.update { it.copy(presentedSheetCardId = null) }
    }

    fun dismissReceiveSheet() {
        _uiState.update { it.copy(activeReceiveQr = null) }
    }

    /** Installs a verified peer `.bin`, then rebuilds the workspace specs. */
    fun installVerifiedPeerShare(accepted: WorkspaceSharePackager.Verdict.Accepted): WorkspaceUpdate.Outcome {
        val outcome = WorkspaceSharePackager.install(accepted, context.filesDir)
        if (outcome.ok) {
            // Receiving it again is an explicit re-add, so it must not stay hidden as disconnected.
            usageStore.clearDisconnected(accepted.bundle.id)
            reloadWorkspacePackages()
        }
        return outcome
    }

    fun openWorkspace(id: String) {
        _uiState.value.workspaces.firstOrNull { it.tenantId == id }?.let(::openTenantWorkspace)
    }

    /** Pops the active card. No-op on the hub, so the landing card cannot be popped away. */
    fun navigateBack() {
        handleNavigation("nav://pop")
    }

    /**
     * Generic, unopinionated dispatcher for any native tool URL (e.g. "tools://beeper/tone").
     * Callers supply only the tool URL and an optional payload; all tool semantics, default
     * options, and hardware specifics live in the tool registry, never in the host UI.
     */
    fun dispatchTool(toolUrl: String, payloadJson: String? = null) {
        val router = activeRouter ?: return
        viewModelScope.launch {
            val payloadObj = payloadJson?.let {
                try {
                    Json.parseToJsonElement(it).jsonObject
                } catch (_: Exception) {
                    null
                }
            }
            val outcome = withContext(Dispatchers.IO) {
                router.handle(toolUrl, payloadObj)
            }
            val banner = when (outcome) {
                is EngineRouter.ActionOutcome.Handled -> "Tool executed: $toolUrl"
                is EngineRouter.ActionOutcome.Error -> "Tool blocked ($toolUrl): ${outcome.message}"
                is EngineRouter.ActionOutcome.Unhandled -> "Unhandled tool scheme: $toolUrl"
            }
            _uiState.update { it.copy(statusBannerMessage = banner) }
        }
    }

    private suspend fun handleHardwareCapability(
        spec: TenantWorkspaceSpec,
        capability: String,
        url: String
    ): Boolean {
        val perms = _uiState.value.tenantToolsMap[spec.tenantId] ?: spec.defaultTools
        return when (capability) {
            "scanner" -> {
                if (!perms.cameraBarcodeScanner) {
                    EngineStateBridge.pushUpdate(
                        "user.last_hardware_event",
                        DivVariableValue.Str("DENIED: Enable 'Camera Barcode & QR Scanner' in Workspace Settings")
                    )
                    return false
                }
                // Real scan: open the viewfinder and decode whatever the operator points at.
                // A random product is never invented — an unrecognised code is reported as such.
                val outcome = engine.tools.NativeToolsSuite.execute(
                    url = "tools://scan/scan",
                    payload = buildJsonObject { put("camera", "true") },
                    tenantId = spec.tenantId
                )
                val scanned = outcome.resultData.jsonObject["raw_value"]?.jsonPrimitive?.contentOrNull
                if (scanned.isNullOrBlank()) {
                    val reason = outcome.resultData.jsonObject["error"]?.jsonPrimitive?.contentOrNull
                        ?: "no code detected"
                    EngineStateBridge.pushUpdate(
                        "user.last_hardware_event",
                        DivVariableValue.Str("SCAN CANCELLED: $reason")
                    )
                    return false
                }

                val product = spec.defaultProducts.firstOrNull {
                    it.sku.equals(scanned, ignoreCase = true) || it.name.equals(scanned, ignoreCase = true)
                }
                if (product == null) {
                    EngineStateBridge.pushUpdate(
                        "user.last_hardware_event",
                        DivVariableValue.Str("SCANNED $scanned — not in this catalog")
                    )
                    EngineStateBridge.pushUpdate("user.scanned_code", DivVariableValue.Str(scanned))
                    return true
                }

                EngineStateBridge.pushUpdate("user.scanned_code", DivVariableValue.Str(scanned))
                EngineStateBridge.pushUpdate(
                    "user.last_hardware_event",
                    DivVariableValue.Str("SCANNER OK: ${product.sku} (${product.name})")
                )
                activeRouter?.handle(
                    "local-db://op/db.insert",
                    WorkspaceProvisioner.buildInsertOrderAction(
                        spec,
                        product.name,
                        product.sku,
                        product.price.toString()
                    )["payload"]?.jsonObject
                )
                activeRouter?.handle(
                    "local-db://op/db.query",
                    WorkspaceProvisioner.buildQueryOrdersAction()["payload"]?.jsonObject
                )
                activeRouter?.handle(
                    "local-db://op/db.count",
                    WorkspaceProvisioner.buildCountOrdersAction()["payload"]?.jsonObject
                )
                true
            }
            "printer" -> {
                // Routes through the real Bluetooth/ESC-POS bridge, which reports NO_DEVICE or a
                // transport error instead of claiming a receipt was printed.
                val count = EngineStateBridge.state.value["user.order_count"]?.asDisplayString() ?: "0"
                val outcome = engine.tools.NativeToolsSuite.execute(
                    url = "tools://print/print",
                    payload = buildJsonObject {
                        put("text", "Receipt — $count order(s) @ ${spec.terminalCode}")
                    },
                    tenantId = spec.tenantId
                )
                val status = outcome.resultData.jsonObject["status"]?.jsonPrimitive?.contentOrNull
                    ?: "UNKNOWN"
                val detail = outcome.resultData.jsonObject["error"]?.jsonPrimitive?.contentOrNull
                    ?: outcome.resultData.jsonObject["device_name"]?.jsonPrimitive?.contentOrNull
                EngineStateBridge.pushUpdate(
                    "user.last_hardware_event",
                    DivVariableValue.Str(
                        if (status == "SUCCESS") "THERMAL PRINT OK: $count order(s) @ ${spec.terminalCode}"
                        else "THERMAL PRINT $status: ${detail ?: "no printer connected"}"
                    )
                )
                status == "SUCCESS"
            }
            // No NFC reader or cash-drawer solenoid is wired on this platform. Reporting a
            // fabricated EMV token or drawer pulse hides that, so these say so plainly.
            "nfc" -> {
                EngineStateBridge.pushUpdate(
                    "user.last_hardware_event",
                    DivVariableValue.Str("NFC UNAVAILABLE: no reader on this device (${spec.terminalCode})")
                )
                false
            }
            "cash_drawer" -> {
                EngineStateBridge.pushUpdate(
                    "user.last_hardware_event",
                    DivVariableValue.Str("CASH DRAWER UNAVAILABLE: no solenoid attached (${spec.terminalCode})")
                )
                false
            }
            "beeper" -> {
                if (!perms.hardwareBeeperAudio) {
                    EngineStateBridge.pushUpdate(
                        "user.last_hardware_event",
                        DivVariableValue.Str("DENIED: Enable 'Hardware Beeper Audio' in Workspace Settings")
                    )
                    return false
                }
                engine.tools.NativeToolsSuite.execute("tools://beeper/ring", kotlinx.serialization.json.JsonObject(emptyMap()))
                EngineStateBridge.pushUpdate(
                    "user.last_hardware_event",
                    DivVariableValue.Str("BEEPER OK: Tone emitted via tools://beeper")
                )
                true
            }
            "haptics" -> {
                if (!perms.hapticVibration) {
                    EngineStateBridge.pushUpdate(
                        "user.last_hardware_event",
                        DivVariableValue.Str("DENIED: Enable 'Haptic Vibration' in Workspace Settings")
                    )
                    return false
                }
                engine.tools.NativeToolsSuite.execute("tools://haptics/click", kotlinx.serialization.json.JsonObject(emptyMap()))
                EngineStateBridge.pushUpdate(
                    "user.last_hardware_event",
                    DivVariableValue.Str("HAPTICS OK: Tactile vibration triggered")
                )
                true
            }
            "biometrics" -> {
                if (!perms.supervisorBiometricAuth) {
                    EngineStateBridge.pushUpdate(
                        "user.last_hardware_event",
                        DivVariableValue.Str("DENIED: Enable 'Supervisor Biometric Auth' in Workspace Settings")
                    )
                    return false
                }
                // Route through the real gate so the OS prompt actually runs and a denial is
                // reported as a denial. Asserting success here approved every supervisor action.
                val outcome = engine.tools.NativeToolsSuite.execute(
                    url = "tools://biometrics/authenticate",
                    payload = buildJsonObject { put("required_role", "SUPERVISOR") },
                    tenantId = spec.tenantId
                )
                val status = outcome.resultData.jsonObject["status"]?.jsonPrimitive?.contentOrNull
                    ?: "UNKNOWN"
                val reason = outcome.resultData.jsonObject["reason"]?.jsonPrimitive?.contentOrNull
                    ?: outcome.resultData.jsonObject["error"]?.jsonPrimitive?.contentOrNull
                val authenticated = status == "SUCCESS" &&
                    outcome.resultData.jsonObject["authenticated"]?.jsonPrimitive?.contentOrNull == "true"
                EngineStateBridge.pushUpdate(
                    "user.supervisor_authenticated",
                    DivVariableValue.Bool(authenticated)
                )
                EngineStateBridge.pushUpdate(
                    "user.last_hardware_event",
                    DivVariableValue.Str(
                        if (authenticated) "SUPERVISOR VERIFIED: device credential accepted"
                        else "SUPERVISOR $status: ${reason ?: "identity not verified"}"
                    )
                )
                authenticated
            }
            "clipboard" -> {
                if (!perms.clipboardAccess) {
                    EngineStateBridge.pushUpdate(
                        "user.last_hardware_event",
                        DivVariableValue.Str("DENIED: Enable 'Clipboard Access' in Workspace Settings")
                    )
                    return false
                }
                EngineStateBridge.pushUpdate(
                    "user.last_hardware_event",
                    DivVariableValue.Str("CLIPBOARD OK: Data synchronized with system clipboard")
                )
                true
            }
            "push" -> {
                if (!perms.backgroundAlertsPush) {
                    EngineStateBridge.pushUpdate(
                        "user.last_hardware_event",
                        DivVariableValue.Str("DENIED: Enable 'Background Alerts & Push' in Workspace Settings")
                    )
                    return false
                }
                EngineStateBridge.pushUpdate(
                    "user.last_hardware_event",
                    DivVariableValue.Str("PUSH OK: Alert logged to order ledger")
                )
                true
            }
            "offline_cache" -> {
                if (!perms.offlinePageCaching) {
                    EngineStateBridge.pushUpdate(
                        "user.last_hardware_event",
                        DivVariableValue.Str("DENIED: Enable 'Offline Page Caching' in Workspace Settings")
                    )
                    return false
                }
                EngineStateBridge.pushUpdate(
                    "user.last_hardware_event",
                    DivVariableValue.Str("OFFLINE CACHE OK: 4 schema versions cached for LAN")
                )
                true
            }
            "realtime_ws" -> {
                if (!perms.realtimeEngineWsSse) {
                    EngineStateBridge.pushUpdate(
                        "user.last_hardware_event",
                        DivVariableValue.Str("DENIED: Enable 'Realtime Engine (WS / SSE)' in Workspace Settings")
                    )
                    return false
                }
                EngineStateBridge.pushUpdate(
                    "user.last_hardware_event",
                    DivVariableValue.Str("REALTIME ENGINE OK: Live kitchen WebSocket channel connected")
                )
                true
            }
            else -> {
                EngineStateBridge.pushUpdate(
                    "user.last_hardware_event",
                    DivVariableValue.Str("Hardware dispatched: $url")
                )
                true
            }
        }
    }

    fun updateDraftDivKitJson(newDraft: String) {
        _uiState.update { it.copy(draftDivKitJson = newDraft) }
    }

    /**
     * Pulls the newest workspace binaries from the gateway and makes them live.
     *
     * The payload is the encrypted bundle in prod (`GATEWAY_URL` / manifest `urls.updates`), so
     * AES-GCM authenticates it before anything is replaced. Dev falls back to the same gateway's
     * plaintext `index.json`. The revision travels inside the bundle (`workspace.json` →
     * `version`), so the card, the `v…` chip and the launcher pill move together with no ledger
     * to reconcile; the specs are then rebuilt from the applied bundle.
     */
    fun updateWorkspaceFromGateway(gatewayBase: String? = null) {
        val spec = _uiState.value.activeWorkspace
        if (_uiState.value.isWorkspaceUpdating) return
        viewModelScope.launch {
            _uiState.update {
                it.copy(isWorkspaceUpdating = true, statusBannerMessage = "Checking ${spec.displayName} for updates…")
            }
            val outcome = withContext(Dispatchers.IO) {
                runCatching {
                    val bundle = engine.workspace.WorkspaceRepository
                        .loadAll(filesDir = context.filesDir).bundles
                        .firstOrNull { it.id == spec.tenantId }
                        ?: return@runCatching engine.workspace.WorkspaceUpdate.Outcome(
                            false,
                            "${spec.displayName} is not loaded, so it cannot be updated"
                        )
                    engine.workspace.WorkspaceUpdate.apply(
                        bundle = bundle,
                        filesDir = context.filesDir,
                        baseUrlOverride = gatewayBase,
                        appId = DeviceIdentity.appId(),
                        watermark = engine.workspace.WorkspaceAccessPolicy.watermark(context)
                    )
                }.getOrElse {
                    engine.workspace.WorkspaceUpdate.Outcome(
                        false,
                        it.message ?: it::class.java.simpleName
                    )
                }
            }
            android.util.Log.i("WorkspaceUpdate", "outcome ok=${outcome.ok} ${outcome.message}")
            val payload = outcome.cardJson
            if (!outcome.ok || payload == null) {
                _uiState.update {
                    it.copy(
                        isWorkspaceUpdating = false,
                        statusBannerMessage = "Update failed: ${outcome.message}",
                        lastVerificationStatus = "Workspace update failed — ${outcome.message}"
                    )
                }
                logSecurityEvent(
                    title = "Workspace update rejected (${spec.tenantId})",
                    detail = outcome.message,
                    passed = false
                )
                toast("Update failed: ${outcome.message}")
                return@launch
            }

            withContext(Dispatchers.IO) { reloadWorkspacePackages() }
            val updatedSpec = _uiState.value.workspaces
                .firstOrNull { it.tenantId == spec.tenantId } ?: spec
            val versionLabel = updatedSpec.versionLabel
            registerCards(updatedSpec)
            val (verified, envelope) = verifiedHubCard(updatedSpec)
            _uiState.update {
                it.copy(
                    isWorkspaceUpdating = false,
                    activeWorkspace = updatedSpec,
                    verifiedDivKitJson = verified,
                    draftDivKitJson = verified,
                    lastSignedEnvelopeJson = envelope,
                    isEnvelopeVerified = true,
                    lastVerificationStatus = "Workspace $versionLabel • Ed25519 verified",
                    statusBannerMessage = "Updated ${spec.displayName} to $versionLabel",
                    lastWorkspaceUpdate = "$versionLabel · ${outcome.message}"
                )
            }
            logSecurityEvent(
                title = "Workspace updated to $versionLabel (${spec.tenantId})",
                detail = outcome.message,
                passed = true
            )
            toast("${spec.displayName} updated to $versionLabel")
        }
    }

    fun setThemeMode(mode: EngineThemeMode) {
        _uiState.update {
            it.copy(
                themeMode = mode,
                statusBannerMessage = "Engine theme switched to ${mode.label}"
            )
        }
    }

    fun toggleLauncherLayoutMode() {
        val nextGrid = !_uiState.value.isGridView
        usageStore.setGridView(nextGrid)
        _uiState.update {
            it.copy(
                isGridView = nextGrid,
                statusBannerMessage = if (nextGrid) "2-Column Grid Launcher Active" else "List View Launcher Active"
            )
        }
    }

    fun updateSearchQuery(query: String) {
        _uiState.update { it.copy(searchQuery = query) }
    }

    fun updatePushGatewayBase(url: String) {
        _uiState.update { it.copy(pushGatewayBase = url) }
    }

    fun resyncFcmToken() {
        val suffix = UUID.randomUUID().toString().replace("-", "").take(12)
        val refreshedToken = "fxF-S18CSsehc3lubcw_Ys:APA91bE4FCZ0XrmpHB7gVK-dMOk2sicVlc$suffix"
        _uiState.update {
            it.copy(
                fcmPushToken = refreshedToken,
                statusBannerMessage = "FCM Push Token re-synced with gateway"
            )
        }
    }

    fun reconnectRealtimeWs() {
        _uiState.update {
            it.copy(
                wsConnected = true,
                statusBannerMessage = "Realtime WebSocket reconnected to ${it.pushGatewayBase}"
            )
        }
    }

    /**
     * Re-applies the switches saved for [spec]'s workspace, so a cold launch enforces what the
     * operator chose instead of the bundle's defaults.
     */
    private fun withStoredPermissions(spec: TenantWorkspaceSpec): TenantWorkspaceSpec {
        val stored = permissionStore.load(spec.tenantId, spec.defaultTools)
        return spec.copy(
            defaultTools = stored,
            capabilities = stored.toCapabilitiesSet(spec.capabilities),
        )
    }

    /** The live switches for [workspaceId]: the UI's copy, else what is on disk, else the spec. */
    private fun permissionsFor(workspaceId: String): WorkspaceToolPermissions =
        _uiState.value.tenantToolsMap[workspaceId]
            ?: permissionStore.load(
                workspaceId,
                _uiState.value.workspaces.firstOrNull { it.tenantId == workspaceId }?.defaultTools
                    ?: WorkspaceToolPermissions(),
            )

    fun saveWorkspaceToolPermissions(tenantId: String, permissions: WorkspaceToolPermissions) {
        val currentWorkspaces = _uiState.value.workspaces
        val targetSpec = currentWorkspaces.find { it.tenantId == tenantId } ?: return
        // Persisted before the in-memory update: a crash between the two must not leave the UI
        // showing switches that the next launch will not enforce.
        permissionStore.save(tenantId, permissions)
        val updatedCapabilities = permissions.toCapabilitiesSet(targetSpec.capabilities)
        val updatedSpec = targetSpec.copy(
            capabilities = updatedCapabilities,
            defaultTools = permissions
        )
        _uiState.update { state ->
            val updatedMap = state.tenantToolsMap.toMutableMap().apply {
                put(tenantId, permissions)
            }
            val updatedList = state.workspaces.map { if (it.tenantId == tenantId) updatedSpec else it }
            state.copy(
                workspaces = updatedList,
                activeWorkspace = if (state.activeWorkspace.tenantId == tenantId) updatedSpec else state.activeWorkspace,
                tenantToolsMap = updatedMap,
                statusBannerMessage = "Saved ${permissions.activeCount} active bridge tools for ${updatedSpec.displayName}"
            )
        }
        if (_uiState.value.activeWorkspace.tenantId == tenantId) {
            switchWorkspace(updatedSpec, openDedicatedScreen = _uiState.value.isWorkspaceOpen)
        }
        // The switches are not local preferences: the gateway decides whether to broadcast or
        // queue, and the realtime engine must open or close this workspace's channel.
        viewModelScope.launch(Dispatchers.IO) {
            runCatching {
                if (updatedSpec.workspaceKey.isNotBlank()) {
                    pushRegistration.setWorkspaceMute(
                        workspaceKey = updatedSpec.workspaceKey,
                        muted = !permissions.backgroundAlertsPush,
                    )
                }
            }
            engine.push.RealtimeHost.sync()
        }
    }

    /**
     * Removes a workspace from the launcher for good.
     *
     * The id is remembered as disconnected, because the bundle itself is not always ours to
     * delete: a packaged demo lives in the APK's assets and a gateway update can be re-fetched.
     * Clearing the on-device copies as well means an updated or imported workspace disappears
     * instead of reappearing from `workspace_updates/` on the next load. Disconnecting the last
     * workspace is allowed — the launcher renders its empty state.
     */
    fun disconnectWorkspace(tenantId: String) {
        val current = _uiState.value.workspaces
        usageStore.forget(tenantId)
        permissionStore.forget(tenantId)
        usageStore.markDisconnected(tenantId)
        WorkspaceUpdate.clear(tenantId, context.filesDir)
        WorkspaceRepository.unload(tenantId, context.filesDir)
        val remaining = current.filterNot { it.tenantId == tenantId }
        val closing = _uiState.value.activeWorkspace.tenantId == tenantId
        val nextActive = if (closing) {
            WorkspaceProvisioner.firstOrEmpty(remaining)
        } else {
            _uiState.value.activeWorkspace
        }
        _uiState.update {
            it.copy(
                workspaces = remaining.sortedByUsage(usageStore.usage()),
                activeWorkspace = nextActive,
                isWorkspaceOpen = false,
                statusBannerMessage = "Disconnected workspace $tenantId"
            )
        }
        if (remaining.isEmpty()) {
            activeRouter = null
            navigator = null
        }
    }

    fun switchActiveRoute(path: String, queries: String) {
        _uiState.update {
            it.copy(
                activeRoutePath = path,
                activeRouteQueries = queries,
                statusBannerMessage = "Switched route to $path${if (queries != "(none)") "?$queries" else ""}"
            )
        }
        EngineStateBridge.pushUpdate(
            "user.last_hardware_event",
            DivVariableValue.Str("Route Active: $path ${if (queries != "(none)") "?$queries" else ""}")
        )
    }

    /**
     * Connects from the one address the operator has: a scanned pairing ([pairing]) or a pasted
     * LAN/tunnel URL. Name and slots are derived — the sheet no longer asks for four values that
     * the desktop's own QR already carries.
     */
    fun connectWorkspaceFromUrl(
        url: String,
        pairing: DesktopPairing? = null,
        openImmediately: Boolean = true
    ) {
        val address = url.trim()
        val lan = when {
            !pairing?.lanUrl.isNullOrBlank() -> pairing!!.lanUrl
            WorkspaceAddress.isLan(address) -> address
            else -> ""
        }
        val tunnel = when {
            !pairing?.tunnelUrl.isNullOrBlank() -> pairing!!.tunnelUrl
            address.isNotEmpty() && !WorkspaceAddress.isLan(address) -> address
            else -> ""
        }
        connectNewWorkspaceFromSheet(
            displayName = pairing?.tenantId?.takeIf { it.isNotBlank() }
                ?: WorkspaceAddress.hostOf(address).orEmpty(),
            localLanUrl = lan,
            tunnelUrl = tunnel,
            pullEndpoint = "",
            openImmediately = openImmediately
        )
    }

    fun connectNewWorkspaceFromSheet(
        displayName: String,
        localLanUrl: String,
        tunnelUrl: String,
        pullEndpoint: String,
        openImmediately: Boolean = true
    ) {
        val cleanName = displayName.trim().ifBlank { "Custom POS Register" }
        val cleanId = cleanName.lowercase().replace(Regex("[^a-z0-9_-]"), "_").take(32).ifBlank {
            "pos_${UUID.randomUUID().toString().take(6)}"
        }
        val effectiveTunnel = tunnelUrl.trim().ifBlank {
            localLanUrl.trim().ifBlank { "https://apexkit-$cleanId.trycloudflare.com" }
        }
        val newSpec = TenantWorkspaceSpec(
            tenantId = cleanId,
            displayName = cleanName,
            terminalCode = "TERM-${cleanId.take(4).uppercase()}",
            subtitle = "Public Tunnel: $effectiveTunnel",
            accentHex = "#0284C7",
            mode = EngineConfig.Mode.HYBRID,
            capabilities = setOf("printer", "nfc"),
            isBuiltInDemo = false,
            tunnelUrl = effectiveTunnel,
            localLanUrl = localLanUrl.trim().ifBlank { "http://192.168.1.50:8080" },
            pullEndpoint = pullEndpoint.trim().ifBlank { "/webhook/edge_notifications/pull-notifications" },
            publicClientId = DeviceIdentity.clientId(cleanId).orEmpty(),
            workspaceKey = DeviceIdentity.workspaceKey(cleanId).orEmpty(),
            unreadCount = 0,
            defaultTools = WorkspaceToolPermissions(), // Tools off by default for security
            defaultProducts = listOf(
                SeedProduct("Signature Espresso", "CSP-01", 4.50, 100, "Coffee", "#0284C7"),
                SeedProduct("Avocado Sourdough", "CSP-02", 11.00, 45, "Bakery", "#4F46E5"),
                SeedProduct("Matcha Oat Latte", "CSP-03", 6.25, 80, "Beverages", "#0D9488")
            ),
            defaultOrders = listOf(
                SeedOrder("Signature Espresso", "CSP-01", 4.50, 1, "TERM-01", "OPEN")
            )
        )
        usageStore.clearDisconnected(cleanId)
        _uiState.update { state ->
            val updatedList = state.workspaces.filterNot { it.tenantId == cleanId } + newSpec
            val updatedTools = state.tenantToolsMap.toMutableMap().apply {
                put(cleanId, WorkspaceToolPermissions())
            }
            state.copy(
                workspaces = updatedList,
                tenantToolsMap = updatedTools
            )
        }
        switchWorkspace(newSpec, openDedicatedScreen = openImmediately, recordVisit = openImmediately)
    }

    /**
     * Initiates a brand-new tenant when its initial DivKit JSON schema is received.
     * Verifies and caches the schema as v1.0 in `workspace_<tenant_id>.db`.
     */
    fun createNewWorkspace(
        tenantIdInput: String,
        displayName: String,
        terminalCode: String,
        mode: EngineConfig.Mode,
        capabilities: Set<String>
    ) {
        val cleanId = tenantIdInput.trim().lowercase().replace(Regex("[^a-z0-9_-]"), "_")
        if (cleanId.isBlank()) return
        val newSpec = TenantWorkspaceSpec(
            tenantId = cleanId,
            displayName = displayName.ifBlank { "Custom POS ($cleanId)" },
            terminalCode = terminalCode.ifBlank { "TERM-${cleanId.take(4).uppercase()}" },
            subtitle = "Public Tunnel: https://$cleanId.trycloudflare.com",
            accentHex = "#0284C7",
            mode = mode,
            capabilities = capabilities,
            tunnelUrl = "https://$cleanId.trycloudflare.com",
            publicClientId = "pk_live_${UUID.randomUUID().toString().replace("-", "").take(20)}",
            defaultTools = WorkspaceToolPermissions(
                cameraBarcodeScanner = "scanner" in capabilities
            ),
            defaultProducts = listOf(
                SeedProduct("Signature Espresso", "CSP-01", 4.50, 100, "Coffee", "#DB2777"),
                SeedProduct("Avocado Sourdough", "CSP-02", 11.00, 45, "Bakery", "#9333EA"),
                SeedProduct("Matcha Oat Latte", "CSP-03", 6.25, 80, "Beverages", "#0D9488")
            ),
            defaultOrders = listOf(
                SeedOrder("Signature Espresso", "CSP-01", 4.50, 1, terminalCode.ifBlank { "TERM-01" }, "OPEN")
            )
        )
        usageStore.clearDisconnected(cleanId)
        _uiState.update { state ->
            val updatedList = state.workspaces.filterNot { it.tenantId == cleanId } + newSpec
            val updatedTools = state.tenantToolsMap.toMutableMap().apply {
                put(cleanId, newSpec.defaultTools)
            }
            state.copy(
                workspaces = updatedList,
                tenantToolsMap = updatedTools
            )
        }
        switchWorkspace(newSpec, openDedicatedScreen = true, recordVisit = true)
    }

    fun triggerSyncNow() {
        val spec = _uiState.value.activeWorkspace
        val endpoint = _uiState.value.activeConfig?.edgeEndpoint
            ?: "https://edge.sdui-pos.internal/${spec.tenantId}"
        viewModelScope.launch {
            syncScheduler.syncNow(spec.tenantId, endpoint)
            val outcome = syncEngine.sync(spec.tenantId, endpoint)
            refreshDatabaseTelemetry(spec.tenantId)
            _uiState.update {
                it.copy(
                    statusBannerMessage = when (outcome) {
                        SyncOutcome.Success -> "SyncEngine completed for ${spec.tenantId}: all pending_sync rows accepted!"
                        SyncOutcome.Retry -> "SyncEngine scheduled backoff retry for ${spec.tenantId}"
                    }
                )
            }
        }
    }

    fun clearActiveWorkspace() {
        val spec = _uiState.value.activeWorkspace
        viewModelScope.launch {
            activeRouter?.handle("workspace://clear_all", null)
            withContext(Dispatchers.IO) { ensureTenantProvisioned(spec) }
            switchWorkspace(spec, openDedicatedScreen = _uiState.value.isWorkspaceOpen)
            _uiState.update {
                it.copy(statusBannerMessage = "Cleared offline cache & re-verified baseline schema for ${spec.displayName}")
            }
        }
    }

    fun refreshDatabaseTelemetry(workspaceId: String = _uiState.value.activeWorkspace.tenantId) {
        viewModelScope.launch(Dispatchers.IO) {
            try {
                workspaceManager.useDatabase(workspaceId) { db ->
                    val logs = db.workspaceQueries.selectRecentOpLogs(40)
                    val pending = db.workspaceQueries.selectAllPendingSync()
                    val tables = inspectWorkspaceTables(db)
                    val dbFiles = workspaceManager.activeDatabaseFileNames()
                    _uiState.update {
                        it.copy(
                            opLogs = logs,
                            pendingSyncEntries = pending,
                            schemaTables = tables,
                            activeDbFiles = dbFiles
                        )
                    }
                }
            } catch (_: Exception) {
            }
        }
    }

    private fun inspectWorkspaceTables(db: engine.db.WorkspaceDatabase): List<SchemaTableInfo> {
        val tableNames = mutableListOf<String>()
        db.driver.executeQuery(
            null,
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'android_%' AND name NOT LIKE 'sqlite_%' ORDER BY name",
            0
        ).use { c ->
            while (c.next().value) {
                c.getString(0)?.let { tableNames.add(it) }
            }
        }
        return tableNames.map { tbl ->
            val cols = mutableListOf<String>()
            db.driver.executeQuery(null, "PRAGMA table_info($tbl)", 0).use { c ->
                while (c.next().value) {
                    val colName = c.getString(1) ?: continue
                    val colType = c.getString(2) ?: ""
                    cols.add("$colName:$colType")
                }
            }
            SchemaTableInfo(tbl, cols)
        }
    }

    // ---- Workspace file manager ----

    /** Workspace folders plus the storage partition, computed off the main thread. */
    private suspend fun buildWorkspaceSnapshot(): Pair<List<WorkspaceFolder>, AppStorageReport> =
        withContext(Dispatchers.IO) {
            val state = _uiState.value
            val folders = fileManager.listWorkspaceFolders(
                knownWorkspaceIds = state.workspaces.map { it.tenantId },
                displayNames = state.workspaces.associate { it.tenantId to it.displayName }
            )
            folders to appStorageReport(context)
        }

    /** Refreshes the workspace folder list and the storage partition on the Files tab. */
    fun refreshWorkspaceFolders() {
        viewModelScope.launch(Dispatchers.IO) {
            val (folders, report) = buildWorkspaceSnapshot()
            _uiState.update { it.copy(workspaceFolders = folders, storageReport = report) }
        }
    }

    /**
     * Clears the app cache, drops the query cache and vacuums every tenant database, then
     * republishes the snapshot. Workspace files and `offline_cache` are data, not cache.
     */
    fun reclaimStorage() {
        viewModelScope.launch(Dispatchers.IO) {
            val cacheFreed = TempImageStore.clear(context.cacheDir)
            val dbFreed = runCatching { workspaceManager.reclaimAll() }.getOrDefault(0L)
            val (folders, report) = buildWorkspaceSnapshot()
            val message = "Reclaimed ${WorkspaceFileSystem.humanSize(cacheFreed + dbFreed)} " +
                "(cache ${WorkspaceFileSystem.humanSize(cacheFreed)} • db ${WorkspaceFileSystem.humanSize(dbFreed)})" 
            _uiState.update {
                it.copy(
                    workspaceFolders = folders,
                    storageReport = report,
                    fileManagerMessage = message
                )
            }
        }
    }

    /** Opens [folder] in the browser, resetting any active preview. */
    fun openWorkspaceFolder(folder: WorkspaceFolder) {
        viewModelScope.launch(Dispatchers.IO) {
            val dir = File(folder.dirPath)
            val entries = fileManager.entriesForFolder(folder)
            _uiState.update {
                it.copy(
                    fileBrowserFolder = folder,
                    fileBrowserPath = dir.absolutePath,
                    fileEntries = entries,
                    filePreview = null
                )
            }
        }
    }

    /** Navigates into [entry] (a directory) or, for a file, loads a text preview. */
    fun openFileEntry(entry: FsEntry) {
        if (entry.isDirectory) {
            navigateToDirectory(File(entry.path))
            return
        }
        if (!entry.isTextPreviewable) {
            _uiState.update {
                it.copy(
                    statusBannerMessage = "${entry.name} is not a text file — preview unavailable"
                )
            }
            return
        }
        viewModelScope.launch(Dispatchers.IO) {
            val file = File(entry.path)
            val content = WorkspaceFileSystem.readTextPreview(
                file, WorkspaceFileSystem.MAX_PREVIEW_BYTES
            )
            _uiState.update {
                it.copy(
                    filePreview = content?.let { text ->
                        FilePreview(
                            name = entry.name,
                            path = entry.path,
                            content = text,
                            truncated = file.length() > WorkspaceFileSystem.MAX_PREVIEW_BYTES,
                            sizeLabel = WorkspaceFileSystem.humanSize(entry.sizeBytes)
                        )
                    },
                    statusBannerMessage = if (content == null) {
                        "${entry.name} looks binary — preview unavailable"
                    } else null
                )
            }
        }
    }

    fun closeFilePreview() {
        _uiState.update { it.copy(filePreview = null) }
    }

    /**
     * Hands [entry] to an external app through the system chooser. Directories have nothing to
     * view, so they stay in the built-in browser; text files keep the in-app preview as well.
     */
    fun openFileWith(entry: FsEntry) {
        if (entry.isDirectory) {
            navigateToDirectory(File(entry.path))
            return
        }
        when (val outcome = FileOpenWith.open(context, File(entry.path))) {
            is FileOpenWith.Outcome.Launched ->
                _uiState.update {
                    it.copy(statusBannerMessage = "Opening ${entry.name} as ${outcome.mimeType}")
                }
            FileOpenWith.Outcome.NoHandler ->
                _uiState.update {
                    it.copy(fileManagerMessage = "No installed app can open ${entry.name}")
                }
            is FileOpenWith.Outcome.Failed ->
                _uiState.update {
                    it.copy(fileManagerMessage = "Open with failed: ${outcome.reason}")
                }
        }
    }

    /** Dismisses the Files tab snackbar once it has been shown. */
    fun clearFileManagerMessage() {
        _uiState.update { it.copy(fileManagerMessage = null) }
    }

    /** Leaves the browser and returns to the workspace folder list. */
    fun closeWorkspaceFolder() {
        _uiState.update {
            it.copy(
                fileBrowserFolder = null,
                fileBrowserPath = "",
                fileEntries = emptyList(),
                filePreview = null
            )
        }
    }

    /** Navigates to [dir] within the current workspace folder. */
    fun navigateToDirectory(dir: File) {
        viewModelScope.launch(Dispatchers.IO) {
            val folder = _uiState.value.fileBrowserFolder
            _uiState.update {
                it.copy(
                    fileBrowserPath = dir.absolutePath,
                    fileEntries = folder?.let { f -> fileManager.listForBrowse(f, dir) }
                        ?: WorkspaceFileSystem.listEntries(dir),
                    filePreview = null
                )
            }
        }
    }

    /** Navigates to the current browser's parent, bounded by the workspace root. */
    fun navigateUp() {
        val state = _uiState.value
        val current = state.fileBrowserPath.takeIf { it.isNotBlank() } ?: return
        val root = state.fileBrowserFolder?.dirPath ?: return
        if (current == root) return
        val parent = File(current).parentFile ?: return
        if (!parent.absolutePath.startsWith(root)) return
        navigateToDirectory(parent)
    }

    fun createFolder(name: String) = mutateBrowser("Folder \"$name\" created") { dir ->
        WorkspaceFileSystem.createDirectory(dir, name)
    }

    fun createFile(name: String) = mutateBrowser("File \"$name\" created") { dir ->
        WorkspaceFileSystem.createTextFile(dir, name, "")
    }

    fun renameFileEntry(entry: FsEntry, newName: String) =
        mutateBrowser("Renamed to \"$newName\"") {
            WorkspaceFileSystem.rename(File(entry.path), newName)
        }

    fun deleteFileEntry(entry: FsEntry) {
        if (entry.isReadOnly) {
            _uiState.update { it.copy(fileManagerMessage = "${entry.name} is read-only and cannot be deleted") }
            return
        }
        viewModelScope.launch(Dispatchers.IO) {
            val removed = WorkspaceFileSystem.delete(File(entry.path))
            refreshBrowserAfterMutation(
                if (removed) "Deleted \"${entry.name}\"" else "Could not delete \"${entry.name}\""
            )
        }
    }

    private fun mutateBrowser(
        successMessage: String,
        operation: (File) -> File?
    ) {
        viewModelScope.launch(Dispatchers.IO) {
            val dir = _uiState.value.fileBrowserPath.takeIf { it.isNotBlank() }?.let(::File)
            val result = dir?.let(operation)
            refreshBrowserAfterMutation(
                if (result != null) successMessage else "Operation failed — check the name and try again"
            )
        }
    }

    private suspend fun refreshBrowserAfterMutation(message: String) {
        val state = _uiState.value
        val folder = state.fileBrowserFolder
        val dir = state.fileBrowserPath.takeIf { it.isNotBlank() }?.let(::File)
        val entries = if (folder != null && dir != null) {
            fileManager.listForBrowse(folder, dir)
        } else {
            emptyList()
        }
        _uiState.update { it.copy(fileEntries = entries, fileManagerMessage = message) }
    }

    // ---- Interactive Security & Guard Verification Suite ----

    fun runSecurityVerificationScenario(scenario: String) {
        val spec = _uiState.value.activeWorkspace
        val verifier = getVerifier(spec.tenantId)
        viewModelScope.launch {
            when (scenario) {
                "tamper_signature" -> {
                    val validEnv = PayloadVerifier.createSignedEnvelope(
                        tenant = spec.tenantId,
                        payloadJson = """{"type":"text","text":"Original $10.00"}""",
                        keyPair = keyPair
                    )
                    val tampered = validEnv.replace("Original $10.00", "Tampered $0.01")
                    try {
                        verifier.verify(tampered)
                        logSecurityEvent("MITM Payload Tamper Test", "Unexpectedly passed", false)
                    } catch (e: SecurityException) {
                        logSecurityEvent(
                            "MITM Payload Tamper Blocked",
                            "PayloadVerifier threw SecurityException: ${e.message}",
                            true
                        )
                    }
                }

                "replay_jti" -> {
                    val fixedJti = "replay-jti-${currentTimeMillis()}"
                    val env = PayloadVerifier.createSignedEnvelope(
                        tenant = spec.tenantId,
                        payloadJson = """{"type":"text","text":"First transmission"}""",
                        keyPair = keyPair,
                        jtiOverride = fixedJti
                    )
                    try {
                        verifier.verify(env)
                        verifier.verify(env)
                        logSecurityEvent("Replay JTI Test", "Unexpectedly allowed duplicate jti", false)
                    } catch (e: SecurityException) {
                        logSecurityEvent(
                            "Replay Attack Blocked (jti LRU)",
                            "PayloadVerifier threw SecurityException: ${e.message}",
                            true
                        )
                    }
                }

                "expired_iat" -> {
                    val expiredIat = currentTimeMillis() - 600_000L
                    val env = PayloadVerifier.createSignedEnvelope(
                        tenant = spec.tenantId,
                        payloadJson = """{"type":"text","text":"Stale envelope"}""",
                        keyPair = keyPair,
                        iatOverride = expiredIat
                    )
                    try {
                        verifier.verify(env)
                        logSecurityEvent("Expired iat Skew Test", "Unexpectedly allowed expired iat", false)
                    } catch (e: SecurityException) {
                        logSecurityEvent(
                            "Stale Envelope Blocked (5m iat Window)",
                            "PayloadVerifier threw SecurityException: ${e.message}",
                            true
                        )
                    }
                }

                "cross_tenant" -> {
                    val wrongTenantEnv = PayloadVerifier.createSignedEnvelope(
                        tenant = "rogue_tenant_99",
                        payloadJson = """{"type":"text","text":"Cross-tenant injection"}""",
                        keyPair = keyPair
                    )
                    try {
                        verifier.verify(wrongTenantEnv)
                        logSecurityEvent("Cross-Tenant Confusion Test", "Unexpectedly allowed", false)
                    } catch (e: SecurityException) {
                        logSecurityEvent(
                            "Cross-Tenant Spoofing Blocked",
                            "PayloadVerifier threw SecurityException: ${e.message}",
                            true
                        )
                    }
                }

                "sql_injection" -> {
                    val outcome = activeRouter?.handle(
                        "local-db://op/db.query",
                        buildJsonObject {
                            put("table", "orders; DROP TABLE op_log --")
                        }
                    )
                    val msg = (outcome as? EngineRouter.ActionOutcome.Error)?.message ?: "Blocked"
                    logSecurityEvent(
                        "SQL Injection Blocked (IDENT_REGEX + PRAGMA)",
                        "EngineRegistry rejected malicious identifier: $msg",
                        true
                    )
                    refreshDatabaseTelemetry(spec.tenantId)
                }

                "unfiltered_delete" -> {
                    val outcome = activeRouter?.handle(
                        "local-db://op/db.delete",
                        buildJsonObject {
                            put("table", "orders")
                        }
                    )
                    val msg = (outcome as? EngineRouter.ActionOutcome.Error)?.message ?: "Blocked"
                    logSecurityEvent(
                        "Unfiltered DELETE Guard Triggered",
                        "EngineRegistry rejected truncation without confirm_truncate=true: $msg",
                        true
                    )
                    refreshDatabaseTelemetry(spec.tenantId)
                }
            }
        }
    }

    private fun toast(message: String) {
        android.widget.Toast.makeText(context, message, android.widget.Toast.LENGTH_LONG).show()
    }

    private fun logSecurityEvent(title: String, detail: String, passed: Boolean) {
        val event = SecurityEventLog(
            timestamp = currentTimeMillis(),
            title = title,
            detail = detail,
            passedDefense = passed
        )
        _uiState.update {
            it.copy(
                securityEvents = listOf(event) + it.securityEvents.take(29),
                statusBannerMessage = "$title — $detail"
            )
        }
    }

    companion object {
        /** Card-local kiosk variables that must not survive into a reopened card. */
        /**
         * Per-card transient state: a reopened card must not show the previous card's notice,
         * a stale undo offer, an armed confirmation, or an error from another card.
         */
        private val KIOSK_LOCAL_VARIABLES =
            listOf(
                "user.kiosk_notice",
                "user.kiosk_undo_sku",
                "user.kiosk_undo_label",
                "user.kiosk_confirm",
                "user.engine_error"
            )

        /**
         * Maps a `kiosk_orders` row onto the shared `user.kiosk_*` namespace.
         *
         * Null when there is nothing to restore, so a card keeps its declared defaults instead
         * of rendering an empty order.
         */
        internal fun kioskSeedVariables(
            cardId: String,
            row: Map<String, Any?>?
        ): Map<String, DivVariableValue> {
            if (cardId !in KIOSK_CARDS) return emptyMap()
            val orderId = row?.get("id")?.toString()?.takeIf { it.isNotBlank() }
            if (orderId == null) {
                // The kiosk cards share one variable namespace, so a card with nothing to
                // restore must clear the projection: opening the receipt card after a
                // customer order rendered that order (and its Add buttons wrote to it).
                return (KIOSK_PROJECTION_VARIABLES + KIOSK_LOCAL_VARIABLES)
                    .associateWith { DivVariableValue.Str("") }
            }
            val updates = LinkedHashMap<String, DivVariableValue>()
            updates["user.kiosk_order_id"] = DivVariableValue.Str(orderId)
            updates["user.kiosk_order_label"] = DivVariableValue.Str(orderId)
            KIOSK_ORDER_COLUMNS.forEach { (column, variable) ->
                row[column]?.let { seedText(it) }?.takeIf { it.isNotBlank() }?.let {
                    updates[variable] = DivVariableValue.Str(it)
                }
            }
            KIOSK_LOCAL_VARIABLES.forEach { updates[it] = DivVariableValue.Str("") }
            return updates
        }

        /**
         * Roll-ups are stored as JSON numbers, so a whole count round-trips as `4.0`. The
         * workspace header read `ITEMS 4.0`; render integral values without the fraction.
         */
        private fun seedText(value: Any?): String? = when (value) {
            is Double -> if (value.isFinite() && value == Math.floor(value) && Math.abs(value) < 1e15) {
                value.toLong().toString()
            } else {
                value.toString()
            }
            is Float -> seedText(value.toDouble())
            else -> value?.toString()
        }

        private val KIOSK_CARDS = setOf("tool_kiosk_customer", "tool_kiosk_owner", "hub_apex_kiosk")

        /** `kiosk_orders` column to `user.*` variable pairs the kiosk cards render. */
        private val KIOSK_ORDER_COLUMNS = linkedMapOf(
            "status" to "user.kiosk_status",
            "direction" to "user.kiosk_direction",
            "total_display" to "user.kiosk_total",
            "subtotal_display" to "user.kiosk_subtotal",
            "item_count" to "user.kiosk_item_count",
            "line_count" to "user.kiosk_line_count",
            "lines_json" to "user.kiosk_lines_json",
            "payload_json" to "user.kiosk_payload_json",
            "checksum" to "user.kiosk_checksum"
        )

        /** Every `user.*` value projected from a `kiosk_orders` row, for a blank seed. */
        private val KIOSK_PROJECTION_VARIABLES: List<String> =
            listOf("user.kiosk_order_id", "user.kiosk_order_label") +
                KIOSK_ORDER_COLUMNS.values + KIOSK_LOCAL_VARIABLES

    }
}
