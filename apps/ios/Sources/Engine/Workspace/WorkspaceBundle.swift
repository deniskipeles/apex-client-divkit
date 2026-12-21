import Foundation

/// One DivKit document that belongs to a workspace. Mirrors `engine.workspace.WorkspaceCard`.
public struct WorkspaceCard: Sendable, Equatable {
    public let name: String
    public let body: JsonValue
    public let title: String?

    public init(name: String, body: JsonValue, title: String? = nil) {
        self.name = name
        self.body = body
        self.title = title
    }
}

/// A complete workspace as data: manifest, DivKit documents, collection schemas and icons.
///
/// Nothing here is workspace-specific, so a workspace can ship as a folder of JSON, be imported
/// at runtime by a dev build, or arrive as an encrypted `APXW` bundle in production.
public struct WorkspaceBundle: Sendable, Equatable {
    public let manifest: JsonValue
    public let hub: JsonValue
    public let catalog: JsonValue?
    public let cards: [WorkspaceCard]
    public let collections: [JsonValue]
    public let icons: [String: String]
    public let origin: String

    public init(
        manifest: JsonValue,
        hub: JsonValue,
        catalog: JsonValue? = nil,
        cards: [WorkspaceCard] = [],
        collections: [JsonValue] = [],
        icons: [String: String] = [:],
        origin: String = "builtin"
    ) {
        self.manifest = manifest
        self.hub = hub
        self.catalog = catalog
        self.cards = cards
        self.collections = collections
        self.icons = icons
        self.origin = origin
    }

    public var id: String { manifest["id"]?.stringOrNull ?? "" }
    public var title: String { manifest["title"]?.stringOrNull ?? id }
    public var subtitle: String { manifest["subtitle"]?.stringOrNull ?? "" }
    public var terminal: String { manifest["terminal"]?.stringOrNull ?? id.uppercased() }
    public var accent: String { manifest["accent"]?.stringOrNull ?? "#0F766E" }
    public var mode: String { manifest["mode"]?.stringOrNull ?? "HYBRID" }

    public var capabilities: [String] {
        (manifest["capabilities"]?.arrayValue ?? []).compactMap { $0.stringOrNull }
    }

    public var tools: JsonValue { manifest["tools"] ?? .object([]) }
    public var urls: JsonValue { manifest["urls"] ?? .object([]) }
    public var unread: Int { Int(manifest["unread"]?.intOrNull ?? 0) }

    public var seedOps: [JsonValue] {
        (manifest["seed_ops"]?.arrayValue ?? []).filter { $0.objectPairs != nil }
    }

    public var cardNames: [String] { cards.map(\.name) }

    /// Structured revision from the manifest; nil when the workspace declares none.
    public var version: WorkspaceVersion? { manifest.workspaceVersion }

    /// `v1.7.0` — what the chip, the pill and the update banner show.
    public var versionLabel: String { manifest.workspaceVersionLabel }

    public func card(named name: String) -> JsonValue? {
        cards.first { $0.name == name }?.body
    }

    /// `user.*` (and workspace-scoped) declarations from the hub, reused by every pushed card.
    public var variables: [JsonValue]? {
        hub["card"]?["variables"]?.arrayValue
    }

    public var hubCard: JsonValue? { hub["card"] }

    public func toJson() -> JsonValue {
        var pairs: [(String, JsonValue)] = [
            ("format", .string(WorkspaceBundleCodec.FORMAT)),
            ("origin", .string(origin)),
            ("manifest", manifest),
            ("hub", hub)
        ]
        if let catalog { pairs.append(("catalog", catalog)) }
        pairs.append(("cards", .array(cards.map { card in
            var entry: [(String, JsonValue)] = [("name", .string(card.name))]
            if let title = card.title { entry.append(("title", .string(title))) }
            entry.append(("body", card.body))
            return .object(entry)
        })))
        pairs.append(("collections", .array(collections)))
        pairs.append(("icons", .object(icons.sorted { $0.key < $1.key }.map { ($0.key, .string($0.value)) })))
        return .object(pairs)
    }
}

// MARK: - Sources

/// Reads text files from a resource bundle, a folder, or an in-memory map.
public protocol WorkspaceSource {
    func read(_ path: String) -> String?
    func exists(_ path: String) -> Bool
}

public extension WorkspaceSource {
    func exists(_ path: String) -> Bool { read(path) != nil }
}

/// Reads a workspace folder. Paths are relative to the folder and may not escape it.
public struct DirectoryWorkspaceSource: WorkspaceSource {
    public let root: URL

    public init(root: URL) {
        self.root = root
    }

    public func read(_ path: String) -> String? {
        guard let file = Self.resolve(root: root, path: path) else { return nil }
        return try? String(contentsOf: file, encoding: .utf8)
    }

    public func exists(_ path: String) -> Bool {
        guard let file = Self.resolve(root: root, path: path) else { return false }
        var isDirectory: ObjCBool = false
        return FileManager.default.fileExists(atPath: file.path, isDirectory: &isDirectory) && !isDirectory.boolValue
    }

    static func resolve(root: URL, path: String) -> URL? {
        let clean = path.hasPrefix("/") ? String(path.dropFirst()) : path
        guard !clean.split(separator: "/").contains("..") else { return nil }
        let url = clean.isEmpty ? root : root.appendingPathComponent(clean)
        return url
    }
}

/// Reads files packaged in the app (or a test) bundle under an optional subdirectory.
public struct BundleWorkspaceSource: WorkspaceSource {
    public let bundle: Bundle
    public let subdirectory: String?

    public init(bundle: Bundle = .main, subdirectory: String? = nil) {
        self.bundle = bundle
        self.subdirectory = subdirectory
    }

    public func read(_ path: String) -> String? {
        guard let url = url(for: path) else { return nil }
        return try? String(contentsOf: url, encoding: .utf8)
    }

    public func exists(_ path: String) -> Bool { url(for: path) != nil }

    func url(for path: String) -> URL? {
        if let subdirectory, !subdirectory.isEmpty {
            if let url = bundle.url(forResource: path, withExtension: nil, subdirectory: subdirectory) {
                return url
            }
        }
        return bundle.url(forResource: path, withExtension: nil)
    }
}

public struct MapWorkspaceSource: WorkspaceSource {
    public let files: [String: String]

    public init(_ files: [String: String]) {
        self.files = files
    }

    public func read(_ path: String) -> String? { files[path] }
    public func exists(_ path: String) -> Bool { files[path] != nil }
}

/// Reads binary workspace containers (`workspace.bin`).
public protocol WorkspaceBinarySource {
    func readData(_ path: String) -> Data?
}

public struct DirectoryBinarySource: WorkspaceBinarySource {
    public let root: URL

    public init(root: URL) {
        self.root = root
    }

    public func readData(_ path: String) -> Data? {
        guard let file = DirectoryWorkspaceSource.resolve(root: root, path: path) else { return nil }
        return try? Data(contentsOf: file)
    }
}

public struct BundleBinarySource: WorkspaceBinarySource {
    public let bundle: Bundle
    public let subdirectory: String?

    public init(bundle: Bundle = .main, subdirectory: String? = nil) {
        self.bundle = bundle
        self.subdirectory = subdirectory
    }

    public func readData(_ path: String) -> Data? {
        BundleWorkspaceSource(bundle: bundle, subdirectory: subdirectory).url(for: path)
            .flatMap { try? Data(contentsOf: $0) }
    }
}

public struct MapBinarySource: WorkspaceBinarySource {
    public let files: [String: Data]

    public init(_ files: [String: Data]) {
        self.files = files
    }

    public func readData(_ path: String) -> Data? { files[path] }
}

// MARK: - Errors

public struct WorkspaceFormatError: Error, CustomStringConvertible, Equatable {
    public let message: String

    public init(_ message: String) {
        self.message = message
    }

    public var description: String { message }
}

// MARK: - Codec

/// Reads and writes the bundle document, the dev-server `index.json` shape and workspace folders.
public enum WorkspaceBundleCodec {
    public static let FORMAT = "apex.workspace.bundle/1"
    public static let MANIFEST_FORMAT = "apex.workspace/1"

    private static let idPattern = try! NSRegularExpression(pattern: "^[a-z0-9_]{2,40}$")

    /// Parses and validates an encoded bundle document.
    public static func decode(_ text: String) throws -> WorkspaceBundle {
        guard let root = JsonValue.parse(text), root.objectPairs != nil else {
            throw WorkspaceFormatError("not a JSON object")
        }
        let format = root["format"]?.stringOrNull
        if let format, format != FORMAT {
            throw WorkspaceFormatError("unsupported bundle format '\(format)'")
        }
        guard let rawManifest = root["manifest"], rawManifest.objectPairs != nil else {
            throw WorkspaceFormatError("missing manifest")
        }
        let manifest = withRootVersion(rawManifest, root)
        try validateManifest(manifest)
        guard let hub = root["hub"], hub.objectPairs != nil else {
            throw WorkspaceFormatError("missing hub card")
        }
        let cards = (root["cards"]?.arrayValue ?? []).compactMap { element -> WorkspaceCard? in
            guard let name = element["name"]?.stringOrNull, let body = element["body"], body.objectPairs != nil else {
                return nil
            }
            return WorkspaceCard(name: name, body: body, title: element["title"]?.stringOrNull)
        }
        let icons = (root["icons"]?.objectPairs ?? []).reduce(into: [String: String]()) { out, pair in
            if let value = pair.1.stringOrNull { out[pair.0] = value }
        }
        return WorkspaceBundle(
            manifest: manifest,
            hub: hub,
            catalog: root["catalog"],
            cards: cards,
            collections: (root["collections"]?.arrayValue ?? []).filter { $0.objectPairs != nil },
            icons: icons,
            origin: root["origin"]?.stringOrNull ?? "bundle"
        )
    }

    /// Decodes either the bundle document or the dev-server `index.json` shape
    /// (`manifest` + `hub.card` + `cards` + `collections` + `order`).
    public static func decodeAny(_ text: String) throws -> WorkspaceBundle {
        guard let root = JsonValue.parse(text), root.objectPairs != nil else {
            throw WorkspaceFormatError("not a JSON object")
        }
        if root["format"]?.stringOrNull == FORMAT || root["cards"]?.arrayValue != nil {
            return try decode(text)
        }
        guard let rawManifest = root["manifest"], rawManifest.objectPairs != nil else {
            throw WorkspaceFormatError("missing manifest")
        }
        let manifest = withRootVersion(rawManifest, root)
        try validateManifest(manifest)
        guard let hub = root["hub"], hub.objectPairs != nil else {
            throw WorkspaceFormatError("missing hub card")
        }
        let order = (root["order"]?.arrayValue ?? []).compactMap { $0.stringOrNull }
        let cardsObject = root["cards"]?.objectPairs ?? []
        let cards = order.compactMap { name -> WorkspaceCard? in
            guard let body = cardsObject.first(where: { $0.0 == name })?.1, body.objectPairs != nil else {
                return nil
            }
            return WorkspaceCard(name: name, body: body, title: body["title"]?.stringOrNull)
        }
        let collections = (root["collections"]?.objectPairs ?? []).map(\.1).filter { $0.objectPairs != nil }
        let icons = (root["icons"]?.objectPairs ?? []).reduce(into: [String: String]()) { out, pair in
            if let value = pair.1.stringOrNull { out[pair.0] = value }
        }
        return WorkspaceBundle(
            manifest: manifest,
            hub: hub,
            catalog: root["catalog"],
            cards: cards,
            collections: collections,
            icons: icons,
            origin: "gateway"
        )
    }

    public static func encode(_ bundle: WorkspaceBundle) -> String {
        bundle.toJson().serialized
    }

    /// Loads a workspace folder: `workspace.json` plus the files it names.
    ///
    /// A blank `dir` reads the source's root, which is how an imported folder and a bundled
    /// resource folder share this parser.
    public static func fromDirectory(
        source: WorkspaceSource,
        dir: String = "",
        origin: String = "builtin"
    ) throws -> WorkspaceBundle {
        func at(_ path: String) -> String { dir.isEmpty ? path : "\(dir)/\(path)" }
        func readDoc(_ path: String, _ what: String) throws -> JsonValue {
            guard let text = source.read(at(path)) else {
                throw WorkspaceFormatError("missing \(what) (\(at(path)))")
            }
            guard let doc = JsonValue.parse(text), doc.objectPairs != nil else {
                throw WorkspaceFormatError("\(at(path)) is not a JSON object")
            }
            return doc
        }

        guard let manifestText = source.read(at("workspace.json")) else {
            throw WorkspaceFormatError("missing \(at("workspace.json"))")
        }
        guard let manifest = JsonValue.parse(manifestText), manifest.objectPairs != nil else {
            throw WorkspaceFormatError("\(at("workspace.json")) is not a JSON object")
        }
        try validateManifest(manifest)

        let hub = try readDoc(manifest["hub"]?.stringOrNull ?? "card.json", "hub card")
        let catalogPath = manifest["catalog"]?.stringOrNull ?? "tool_catalog.json"
        let catalog = source.read(at(catalogPath)).flatMap { JsonValue.parse($0) }.flatMap { $0.objectPairs != nil ? $0 : nil }

        let cardDir = manifest["cards"]?["dir"]?.stringOrNull ?? "tools"
        let order = (manifest["cards"]?["order"]?.arrayValue ?? []).compactMap { $0.stringOrNull }
        let cards = order.compactMap { name -> WorkspaceCard? in
            guard let text = source.read(at("\(cardDir)/\(name).json")),
                  let body = JsonValue.parse(text), body.objectPairs != nil else { return nil }
            return WorkspaceCard(name: name, body: body, title: body["title"]?.stringOrNull)
        }

        let collectionDir = manifest["collections"]?["dir"]?.stringOrNull ?? "collections"
        let declared = (manifest["collections"]?["files"]?.arrayValue ?? []).compactMap { $0.stringOrNull }
        // `index.json` is what runtime imports append to, so the union keeps both authoring styles.
        let indexDoc = source.read("\(collectionDir)/index.json").flatMap { JsonValue.parse($0) }
        let indexed = (indexDoc?["collections"]?.arrayValue ?? []).compactMap { $0.stringOrNull }
        var seen = Set<String>()
        let collectionFiles = (declared + indexed).filter { seen.insert($0).inserted }
        let collections = collectionFiles.compactMap { file -> JsonValue? in
            guard let text = source.read(at("\(collectionDir)/\(file)")),
                  let doc = JsonValue.parse(text), doc.objectPairs != nil else { return nil }
            return doc
        }

        let icons: [String: String]
        if let iconPath = manifest["icons"]?.stringOrNull,
           let text = source.read(at(iconPath)),
           let doc = JsonValue.parse(text) {
            icons = (doc.objectPairs ?? []).reduce(into: [:]) { out, pair in
                out[pair.0] = pair.1.stringOrNull ?? ""
            }
        } else {
            icons = [:]
        }

        return WorkspaceBundle(
            manifest: manifest,
            hub: hub,
            catalog: catalog,
            cards: cards,
            collections: collections,
            icons: icons,
            origin: origin
        )
    }

    public static func validateManifest(_ manifest: JsonValue) throws {
        guard let id = manifest["id"]?.stringOrNull, !id.isEmpty else {
            throw WorkspaceFormatError("manifest is missing 'id'")
        }
        let range = NSRange(id.startIndex..<id.endIndex, in: id)
        guard idPattern.firstMatch(in: id, range: range) != nil else {
            throw WorkspaceFormatError("workspace id '\(id)' must be lowercase letters, digits or '_'")
        }
        if let format = manifest["format"]?.stringOrNull, format != MANIFEST_FORMAT {
            throw WorkspaceFormatError("unsupported manifest format '\(format)'")
        }
        if manifest["capabilities"] != nil, manifest["capabilities"]?.arrayValue == nil {
            throw WorkspaceFormatError("'capabilities' must be an array")
        }
    }

    /// The manifest a materialised folder needs: the bundle's own manifest plus the pointers
    /// `fromDirectory` reads back. A bundle document carries its cards and collections as
    /// arrays, so without this the written `workspace.json` would name neither and the import
    /// would read back empty.
    public static func materialManifest(_ bundle: WorkspaceBundle) -> JsonValue {
        var pairs = (bundle.manifest.objectPairs ?? []).filter { $0.0 != "hub" && $0.0 != "cards" && $0.0 != "collections" }
        pairs.append(("hub", bundle.manifest["hub"] ?? .string("card.json")))

        var cardPairs = (bundle.manifest["cards"]?.objectPairs ?? []).filter { $0.0 != "dir" && $0.0 != "order" }
        let order = (bundle.manifest["cards"]?["order"]?.arrayValue ?? []).compactMap { $0.stringOrNull }
        let names = order.isEmpty ? bundle.cards.map(\.name) : order
        cardPairs.insert(("dir", .string(bundle.manifest["cards"]?["dir"]?.stringOrNull ?? "tools")), at: 0)
        cardPairs.append(("order", .array(names.map { .string($0) })))
        pairs.append(("cards", .object(cardPairs)))

        if !bundle.collections.isEmpty || bundle.manifest["collections"] != nil {
            var collectionPairs = (bundle.manifest["collections"]?.objectPairs ?? []).filter { $0.0 != "dir" && $0.0 != "files" }
            let declared = (bundle.manifest["collections"]?["files"]?.arrayValue ?? []).compactMap { $0.stringOrNull }
            let files = declared.isEmpty
                ? bundle.collections.enumerated().map { index, collection in
                    "\(collection["name"]?.stringOrNull ?? "collection_\(index)").json"
                }
                : declared
            collectionPairs.insert(("dir", .string(bundle.manifest["collections"]?["dir"]?.stringOrNull ?? "collections")), at: 0)
            collectionPairs.append(("files", .array(files.map { .string($0) })))
            pairs.append(("collections", .object(collectionPairs)))
        }
        if !bundle.icons.isEmpty, bundle.manifest["icons"] == nil {
            pairs.append(("icons", .string("icons/icons.json")))
        }
        return .object(pairs)
    }

    /// `index.json` may carry the revision at the top level as well as inside the manifest.
    /// The manifest wins; the top-level copy keeps a payload readable on its own.
    static func withRootVersion(_ manifest: JsonValue, _ root: JsonValue) -> JsonValue {
        guard manifest["version"] == nil, let version = root.workspaceVersion else { return manifest }
        var pairs = manifest.objectPairs ?? []
        pairs.append(("version", version.json))
        return .object(pairs)
    }
}
