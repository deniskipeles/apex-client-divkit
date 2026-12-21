import Foundation
import Contract

/// Everything the launcher and the workspace host need to know about one workspace.
public struct WorkspaceEntry: Sendable {
    public let bundle: WorkspaceBundle
    public let title: String
    public let subtitle: String
    public let terminal: String
    public let accent: String
    public let versionLabel: String
    public let origin: String
    public let clientId: String
    public let workspaceKey: String
    public let mode: EngineConfig.Mode
    public let capabilities: Set<String>
    public let tools: WorkspaceToolPermissions
    public let unread: Int
    public let access: WorkspaceAccessStatus

    public var id: String { bundle.id }
    public var isLicensed: Bool { access.isGranted }

    /// The same workspace with a new tool-permission set. `Workspace Settings` saves the toggles
    /// and rebuilds the session from this entry, so the capability set the router enforces is the
    /// one the sheet shows.
    public func withTools(_ tools: WorkspaceToolPermissions) -> WorkspaceEntry {
        WorkspaceEntry(
            bundle: bundle,
            title: title,
            subtitle: subtitle,
            terminal: terminal,
            accent: accent,
            versionLabel: versionLabel,
            origin: origin,
            clientId: clientId,
            workspaceKey: workspaceKey,
            mode: mode,
            capabilities: tools.toCapabilitiesSet(base: Set(bundle.capabilities)),
            tools: tools,
            unread: unread,
            access: access
        )
    }

    public init(
        bundle: WorkspaceBundle,
        title: String,
        subtitle: String,
        terminal: String,
        accent: String,
        versionLabel: String,
        origin: String,
        clientId: String,
        workspaceKey: String,
        mode: EngineConfig.Mode,
        capabilities: Set<String>,
        tools: WorkspaceToolPermissions,
        unread: Int,
        access: WorkspaceAccessStatus
    ) {
        self.bundle = bundle
        self.title = title
        self.subtitle = subtitle
        self.terminal = terminal
        self.accent = accent
        self.versionLabel = versionLabel
        self.origin = origin
        self.clientId = clientId
        self.workspaceKey = workspaceKey
        self.mode = mode
        self.capabilities = capabilities
        self.tools = tools
        self.unread = unread
        self.access = access
    }
}

/// Maps a bundle to the launcher entry and the engine spec, deriving identity from the app key.
public enum WorkspaceCatalog {

    public static func entry(
        for bundle: WorkspaceBundle,
        appKey: String,
        deviceId: String,
        access: WorkspaceAccessStatus? = nil,
        now: Int64 = Int64(Date().timeIntervalSince1970 * 1000),
        watermark: Int64 = 0
    ) -> WorkspaceEntry {
        let tools = WorkspaceToolPermissions(
            hapticVibration: bundle.tools["hapticVibration"]?.boolOrNull ?? false,
            hardwareBeeperAudio: bundle.tools["hardwareBeeperAudio"]?.boolOrNull ?? false,
            cameraBarcodeScanner: bundle.tools["cameraBarcodeScanner"]?.boolOrNull ?? false,
            supervisorBiometricAuth: bundle.tools["supervisorBiometricAuth"]?.boolOrNull ?? false,
            clipboardAccess: bundle.tools["clipboardAccess"]?.boolOrNull ?? false,
            backgroundAlertsPush: bundle.tools["backgroundAlertsPush"]?.boolOrNull ?? false,
            offlinePageCaching: bundle.tools["offlinePageCaching"]?.boolOrNull ?? false,
            realtimeEngineWsSse: bundle.tools["realtimeEngineWsSse"]?.boolOrNull ?? false
        )
        let appId = WorkspaceIdentity.appId(deviceId: deviceId, appKey: appKey)
        let clientId = appId.flatMap { WorkspaceIdentity.clientId(appId: $0, workspaceUid: bundle.id) } ?? ""
        let workspaceKey = WorkspaceIdentity.workspaceKey(workspaceUid: bundle.id, appKey: appKey) ?? ""
        let status = access ?? WorkspaceAccessPolicy.evaluate(
            manifest: bundle.manifest,
            appId: appId,
            now: now,
            watermark: watermark
        )
        return WorkspaceEntry(
            bundle: bundle,
            title: bundle.title,
            subtitle: bundle.subtitle,
            terminal: bundle.terminal,
            accent: bundle.accent,
            versionLabel: bundle.versionLabel,
            origin: bundle.origin,
            clientId: clientId,
            workspaceKey: workspaceKey,
            mode: EngineConfig.Mode(rawValue: bundle.mode.uppercased()) ?? .hybrid,
            capabilities: tools.toCapabilitiesSet(base: Set(bundle.capabilities)),
            tools: tools,
            unread: bundle.unread,
            access: status
        )
    }

    /// Every workspace the build can see, in repository order.
    public static func entries(
        repository: WorkspaceRepository,
        appKey: String = WorkspaceProvisioner.appKey,
        deviceId: String = WorkspaceProvisioner.deviceId,
        watermark: Int64 = 0,
        now: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    ) -> [WorkspaceEntry] {
        repository.loadAll().bundles.map {
            entry(for: $0, appKey: appKey, deviceId: deviceId, now: now, watermark: watermark)
        }
    }
}

/// One open workspace: its database, engine, router and rendered card.
///
/// The host owns navigation and presentation; this type owns the data plane and the DivKit
/// document, so a card tap, a tab switch and a sheet body all go through the same engine.
public final class WorkspaceSession {
    public let entry: WorkspaceEntry
    public let manager: WorkspaceManager
    public let registry: EngineRegistry
    public let router: EngineRouter
    public let renderer: DivCardRenderer
    public let state: EngineState
    public let config: EngineConfig
    /// Where dev imports, applied updates and workspace sandboxes live. A migration needs it to
    /// copy the source sandbox and to rewrite `workspaces/<id>/` paths.
    public let filesDir: URL?

    public init(
        entry: WorkspaceEntry,
        manager: WorkspaceManager,
        registry: EngineRegistry = EngineRegistry(),
        state: EngineState = .shared,
        filesDir: URL? = nil
    ) {
        self.entry = entry
        self.manager = manager
        self.registry = registry
        self.state = state
        self.filesDir = filesDir
        config = EngineConfig(
            tenantId: entry.id,
            schemaVersion: entry.versionLabel,
            mode: entry.mode,
            edgeEndpoint: "https://edge.sdui-pos.internal/\(entry.id)",
            capabilities: entry.capabilities
        )
        router = EngineRouter(
            config: config,
            workspaceManager: manager,
            registry: registry,
            activeWorkspace: { entry.id },
            state: state
        )
        renderer = DivCardRenderer(bundle: entry.bundle, workspaceId: entry.id)
    }

    /// Imports the bundle's collections (schema + seed rows) and runs its seed queries.
    ///
    /// Both are idempotent: a schema import updates an existing collection in place, seeds are
    /// inserted only into an empty collection, and the seed ops are reads that refresh state.
    public func provision() async throws {
        let db = manager.getDriver(entry.id)
        try migrateIfConfigured(db)
        if !entry.bundle.collections.isEmpty {
            let package = TenantSchemaPackage.decode(.object([
                ("collections", .array(entry.bundle.collections))
            ]))
            _ = try ApexKitDatabaseEngine(driver: db).importTenantSchema(package)
        }
        for op in seedOps {
            guard let url = op["url"]?.stringOrNull else { continue }
            _ = await router.handle(url: url, payload: op["payload"])
        }
    }

    /// A bundle can inherit another workspace's records by declaring a `migration` block in
    /// `workspace.json`. The first configured source that exists on this device is copied in one
    /// transaction; `_workspace_migrations` keeps a later provision from copying twice.
    private func migrateIfConfigured(_ db: SqlDriver) throws {
        guard let config = WorkspaceMigration.Config.parse(entry.bundle.manifest["migration"]),
              let filesDir else { return }
        guard let sourceId = WorkspaceMigration.firstAvailableSource(
            entry.bundle.manifest["migration"],
            databaseExists: { manager.hasDatabase($0) }
        ) else { return }

        let target = WorkspaceDatabase(driver: db)
        guard WorkspaceMigration.shouldRun(
            target: target,
            config: config,
            targetId: entry.id,
            sourceId: sourceId
        ) else { return }
        _ = try WorkspaceMigration.run(
            target: target,
            targetId: entry.id,
            targetCollections: entry.bundle.collections,
            config: config,
            sourceId: sourceId,
            source: WorkspaceDatabase(driver: manager.getDriver(sourceId)),
            filesDir: filesDir
        )
    }

    private var seedOps: [JsonValue] {
        let hubOps = entry.bundle.hub["card"]?["seed_ops"]?.arrayValue ?? []
        return hubOps.isEmpty ? entry.bundle.seedOps : hubOps
    }

    /// Renders a page with the live engine state plus whatever card-local values the host holds.
    public func render(pageId: String? = nil, variables: [String: String] = [:]) -> DivCardRenderResult {
        var merged = variableSnapshot()
        for (key, value) in variables { merged[key] = value }
        return renderer.render(pageId: pageId, variables: merged)
    }

    /// Engine variables as display strings, which is what DivKit expressions consume.
    public func variableSnapshot() -> [String: String] {
        var out: [String: String] = [:]
        for (name, value) in state.snapshot() {
            out[name] = value.asDisplayString
        }
        return out
    }

    @discardableResult
    public func handle(url: String, payload: JsonValue? = nil) async -> EngineRouter.ActionOutcome {
        await router.handle(url: url, payload: payload)
    }

    /// A tab switch runs the tab's own actions (a refresh query), like the Android nav block.
    public func select(tab: WorkspaceTab) async {
        for action in tab.actions {
            guard let url = action["url"]?.stringOrNull else { continue }
            _ = await router.handle(url: url, payload: action["payload"])
        }
    }
}
