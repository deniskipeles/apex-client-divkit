import Foundation

#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Dev-build workspace authoring: feed a workspace a DivKit card, a collection schema, a zip of
/// custom icons or a whole gateway bundle, then unload it to return to the packaged version.
/// Mirrors `engine.workspace.DevWorkspaceImport`.
///
/// Everything is stored under `filesDir/workspaces/<id>`; an import never mutates the app
/// bundle, so `unload` is a directory delete.
public enum DevWorkspaceImport {

    public struct Outcome: Sendable, Equatable {
        public let ok: Bool
        public let message: String
        public let id: String?
        public init(ok: Bool, message: String, id: String? = nil) {
            self.ok = ok
            self.message = message
            self.id = id
        }
    }

    /// One row of the gateway's `index.json` catalogue.
    public struct GatewayWorkspace: Sendable, Equatable {
        public let slug: String
        public let title: String
        public let subtitle: String
        public init(slug: String, title: String, subtitle: String) {
            self.slug = slug
            self.title = title
            self.subtitle = subtitle
        }
    }

    static let productionRefusal = "imports are disabled in production builds"

    // MARK: - Card

    /// Adds (or replaces) a DivKit card document, e.g. `{"type":"container","items":[...]}`.
    public static func importCard(
        workspaceId: String,
        fileName: String,
        text: String,
        filesDir: URL,
        devMode: Bool = true
    ) -> Outcome {
        guard devMode else { return Outcome(ok: false, message: productionRefusal) }
        let name = normalise(fileName, fallback: "card")
        guard let body = JsonValue.parse(text), body.objectPairs != nil else {
            return Outcome(ok: false, message: "card is not a JSON object")
        }
        guard body["type"] != nil || body["card"] != nil else {
            return Outcome(ok: false, message: "card must be a DivKit document ('type' or 'card' missing)")
        }
        guard let dir = materialize(workspaceId, filesDir: filesDir) else {
            return Outcome(ok: false, message: "unknown workspace '\(workspaceId)'")
        }

        let manifestFile = dir.appendingPathComponent("workspace.json")
        guard let manifestText = try? String(contentsOf: manifestFile, encoding: .utf8),
              let manifest = JsonValue.parse(manifestText) else {
            return Outcome(ok: false, message: "workspace.json is not readable")
        }

        try? FileManager.default.createDirectory(
            at: dir.appendingPathComponent("tools", isDirectory: true),
            withIntermediateDirectories: true
        )
        guard write("tools/\(name).json", text, in: dir) else {
            return Outcome(ok: false, message: "could not write tools/\(name).json")
        }

        let cards = manifest["cards"]
        let order = (cards?["order"]?.arrayValue ?? []).compactMap { $0.stringOrNull }
        var pairs = (manifest.objectPairs ?? []).filter { $0.0 != "cards" }
        var cardPairs = (cards?.objectPairs ?? []).filter { $0.0 != "order" }
        cardPairs.removeAll { $0.0 == "dir" }
        cardPairs.append(("dir", .string(cards?["dir"]?.stringOrNull ?? "tools")))
        cardPairs.append(("order", .array(distinct(order + [name]).map { .string($0) })))
        pairs.append(("cards", .object(cardPairs)))
        guard write("workspace.json", JsonValue.object(pairs).serialized, in: dir) else {
            return Outcome(ok: false, message: "could not rewrite workspace.json")
        }
        return Outcome(ok: true, message: "card '\(name)' loaded into \(workspaceId)")
    }

    // MARK: - Collection

    /// Adds a collection schema. Accepts either one collection document or a schema package
    /// (`{"schema":{"collections":[...]}}`).
    public static func importCollection(
        workspaceId: String,
        text: String,
        filesDir: URL,
        devMode: Bool = true
    ) -> Outcome {
        guard devMode else { return Outcome(ok: false, message: productionRefusal) }
        guard let root = JsonValue.parse(text), root.objectPairs != nil else {
            return Outcome(ok: false, message: "collection is not a JSON object")
        }
        let documents: [JsonValue]
        if let collections = root["schema"]?["collections"]?.arrayValue {
            documents = collections.filter { $0.objectPairs != nil }
        } else if let collections = root["collections"]?.arrayValue {
            documents = collections.filter { $0.objectPairs != nil }
        } else if root["name"] != nil {
            documents = [root]
        } else {
            return Outcome(ok: false, message: "collection needs 'name' or a 'schema.collections' array")
        }
        guard !documents.isEmpty else {
            return Outcome(ok: false, message: "collection document has no collections")
        }
        guard let dir = materialize(workspaceId, filesDir: filesDir) else {
            return Outcome(ok: false, message: "unknown workspace '\(workspaceId)'")
        }

        let collectionsDir = dir.appendingPathComponent("collections", isDirectory: true)
        try? FileManager.default.createDirectory(at: collectionsDir, withIntermediateDirectories: true)

        var added: [String] = []
        for (index, document) in documents.enumerated() {
            let name = document["name"]?.stringOrNull ?? "collection_\(index)"
            let file = "\(name).json"
            guard write(file, document.serialized, in: collectionsDir) else {
                return Outcome(ok: false, message: "could not write collections/\(file)")
            }
            added.append(file)
        }

        let indexFile = collectionsDir.appendingPathComponent("index.json")
        let existing: [String]
        if let text = try? String(contentsOf: indexFile, encoding: .utf8),
           let doc = JsonValue.parse(text) {
            existing = (doc["collections"]?.arrayValue ?? []).compactMap { $0.stringOrNull }
        } else {
            existing = []
        }
        let index = JsonValue.object([
            ("version", .int(1)),
            ("collections", .array(distinct(existing + added).map { .string($0) })),
        ])
        guard write("index.json", index.serialized, in: collectionsDir) else {
            return Outcome(ok: false, message: "could not rewrite collections/index.json")
        }
        return Outcome(ok: true, message: "collection \(added.joined(separator: ", ")) loaded into \(workspaceId)")
    }

    // MARK: - Icons

    /// Unpacks a zip of custom icons: `icons.json` (`{"name":"file.png"}`) plus image files.
    /// Icons are stored as base64 PNG/JPEG so the renderer needs no extra dependency.
    public static func importIconPack(
        workspaceId: String,
        zip: Data,
        filesDir: URL,
        devMode: Bool = true
    ) -> Outcome {
        guard devMode else { return Outcome(ok: false, message: productionRefusal) }
        let entries: [WorkspaceZip.Entry]
        do {
            entries = try WorkspaceZip.entries(zip)
        } catch {
            return Outcome(ok: false, message: "icon pack is not a readable zip: \(error)")
        }
        guard !entries.isEmpty else { return Outcome(ok: false, message: "icon pack is empty") }
        guard let manifestEntry = entries.first(where: { $0.name.hasSuffix("icons.json") }),
              let manifest = JsonValue.parse(String(decoding: manifestEntry.bytes, as: UTF8.self)),
              manifest.objectPairs != nil else {
            return Outcome(ok: false, message: "icon pack needs icons.json")
        }
        guard let dir = materialize(workspaceId, filesDir: filesDir) else {
            return Outcome(ok: false, message: "unknown workspace '\(workspaceId)'")
        }

        let iconsDir = dir.appendingPathComponent("icons", isDirectory: true)
        try? FileManager.default.createDirectory(at: iconsDir, withIntermediateDirectories: true)

        let existingFile = iconsDir.appendingPathComponent("icons.json")
        var merged: [String: String] = [:]
        if let text = try? String(contentsOf: existingFile, encoding: .utf8),
           let doc = JsonValue.parse(text) {
            for (name, value) in doc.objectPairs ?? [] {
                if let base64 = value.stringOrNull { merged[name] = base64 }
            }
        }

        var loaded = 0
        for (name, value) in manifest.objectPairs ?? [] {
            guard let fileName = value.stringOrNull,
                  let bytes = entries.first(where: { $0.name == fileName })?.bytes
                    ?? entries.first(where: { $0.name.hasSuffix("/\(fileName)") })?.bytes else { continue }
            merged[name] = bytes.base64EncodedString()
            try? bytes.write(to: iconsDir.appendingPathComponent(fileName))
            loaded += 1
        }
        guard loaded > 0 else {
            return Outcome(ok: false, message: "icons.json names no files present in the zip")
        }
        let document = JsonValue.object(merged.sorted { $0.key < $1.key }.map { ($0.key, .string($0.value)) })
        _ = write("icons.json", document.serialized, in: iconsDir)

        let manifestFile = dir.appendingPathComponent("workspace.json")
        if let text = try? String(contentsOf: manifestFile, encoding: .utf8),
           let workspace = JsonValue.parse(text),
           workspace["icons"] == nil {
            var pairs = workspace.objectPairs ?? []
            pairs.append(("icons", .string("icons/icons.json")))
            _ = write("workspace.json", JsonValue.object(pairs).serialized, in: dir)
        }
        return Outcome(ok: true, message: "\(loaded) icon(s) loaded into \(workspaceId)")
    }

    // MARK: - Gateway

    /// Downloads a workspace from the authoring gateway and materialises it under
    /// `filesDir/workspaces/<id>`, so card work never needs a rebuild.
    public static func importFromUrl(
        workspaceId: String,
        url: String,
        filesDir: URL,
        devMode: Bool = true
    ) -> Outcome {
        guard devMode else { return Outcome(ok: false, message: productionRefusal) }
        let text: String
        do {
            text = try fetchText(url)
        } catch {
            return Outcome(ok: false, message: "fetch failed: \(error)")
        }
        return importBundleText(workspaceId: workspaceId, text: text, filesDir: filesDir, devMode: devMode)
    }

    /// Imports the workspace a scanned/copied share link points at. The bundle names its own
    /// workspace, so a QR code needs no target selection; a `share` document is followed once.
    public static func importShareLink(
        url: String,
        filesDir: URL,
        devMode: Bool = true
    ) -> Outcome {
        guard devMode else { return Outcome(ok: false, message: productionRefusal) }
        guard let target = WorkspaceShareLink.resolve(raw: url) else {
            return Outcome(ok: false, message: "not a workspace link: \(url)")
        }
        let body: Data
        do {
            body = try fetchBytes(target)
        } catch {
            return Outcome(ok: false, message: "fetch failed: \(error)")
        }
        let outcome = importFromBytes(workspaceId: "", body: body, filesDir: filesDir, devMode: devMode)
        if outcome.ok { return outcome }
        // A gateway `share` answer is a JSON document pointing at the bundle; follow it once.
        guard let redirect = shareDocumentTarget(String(decoding: body, as: UTF8.self)) else { return outcome }
        let text: String
        do {
            text = try fetchText(redirect)
        } catch {
            return Outcome(ok: false, message: "fetch failed: \(error)")
        }
        return importBundleText(workspaceId: "", text: text, filesDir: filesDir, devMode: devMode)
    }

    /// Installs a fetched body by its container rather than by its URL: a zip is unpacked into
    /// the authoring folder, anything else is read as a bundle document.
    ///
    /// An `APXW` blob is refused here: it belongs to the update path (`WorkspaceUpdate`), which
    /// decrypts it and pins it above the packaged copy.
    public static func importFromBytes(
        workspaceId: String,
        body: Data,
        filesDir: URL,
        devMode: Bool = true
    ) -> Outcome {
        guard devMode else { return Outcome(ok: false, message: productionRefusal) }
        if WorkspaceCipher.isEncrypted(body) {
            return Outcome(ok: false, message: "this is an encrypted workspace.bin — apply it as a workspace update")
        }
        if WorkspaceZip.isZip(body) {
            return importZip(workspaceId: workspaceId, zip: body, filesDir: filesDir, devMode: devMode)
        }
        return importBundleText(
            workspaceId: workspaceId,
            text: String(decoding: body, as: UTF8.self),
            filesDir: filesDir,
            devMode: devMode
        )
    }

    /// Imports a `workspace.zip`: a whole `apex.workspace/1` folder packed as a zip.
    ///
    /// The archive names its own workspace through `workspace.json`, and a single wrapping
    /// directory (`owner_pos/workspace.json`) is tolerated, which is what "compress this folder"
    /// produces on every desktop. Only JSON documents are read, so an icon pack inside the zip is
    /// ignored rather than decoded into the manifest.
    public static func importZip(
        workspaceId: String,
        zip: Data,
        filesDir: URL,
        devMode: Bool = true
    ) -> Outcome {
        guard devMode else { return Outcome(ok: false, message: productionRefusal) }
        let entries: [WorkspaceZip.Entry]
        do {
            entries = try WorkspaceZip.entries(zip)
        } catch {
            return Outcome(ok: false, message: "workspace zip is not readable: \(error)")
        }
        let documents = entries.filter { $0.name.lowercased().hasSuffix(".json") }
        guard !documents.isEmpty else {
            return Outcome(ok: false, message: "workspace zip contains no JSON documents")
        }
        guard let manifestEntry = documents.first(where: { $0.name.hasSuffix("workspace.json") }) else {
            return Outcome(ok: false, message: "workspace zip has no workspace.json")
        }
        let prefix = String(manifestEntry.name.dropLast("workspace.json".count))

        var files: [String: String] = [:]
        for entry in documents {
            let relative = entry.name.hasPrefix(prefix) ? String(entry.name.dropFirst(prefix.count)) : entry.name
            guard !relative.isEmpty else { continue }
            files[relative] = String(decoding: entry.bytes, as: UTF8.self)
        }

        let bundle: WorkspaceBundle
        do {
            bundle = try WorkspaceBundleCodec.fromDirectory(source: MapWorkspaceSource(files), dir: "")
        } catch {
            return Outcome(ok: false, message: "workspace zip is invalid: \(error)")
        }
        let id = workspaceId.isEmpty ? bundle.id : workspaceId
        return importBundleText(
            workspaceId: id,
            text: bundle.toJson().serialized,
            filesDir: filesDir,
            devMode: devMode
        )
    }

    /// A blank `workspaceId` takes the id the bundle carries, so a share link is self-describing.
    public static func importBundleText(
        workspaceId: String,
        text: String,
        filesDir: URL,
        devMode: Bool = true
    ) -> Outcome {
        guard devMode else { return Outcome(ok: false, message: productionRefusal) }
        let bundle: WorkspaceBundle
        do {
            bundle = try WorkspaceBundleCodec.decodeAny(text)
        } catch {
            return Outcome(ok: false, message: "not a workspace bundle: \(error)")
        }
        let id = workspaceId.isEmpty ? bundle.id : workspaceId
        guard !id.isEmpty else { return Outcome(ok: false, message: "bundle does not name a workspace") }

        var target = bundle
        if bundle.id != id {
            var pairs = (bundle.manifest.objectPairs ?? []).filter { $0.0 != "id" }
            pairs.insert(("id", .string(id)), at: 0)
            target = WorkspaceBundle(
                manifest: .object(pairs),
                hub: bundle.hub,
                catalog: bundle.catalog,
                cards: bundle.cards,
                collections: bundle.collections,
                icons: bundle.icons,
                origin: bundle.origin
            )
        }

        // Replace, don't merge: a card the gateway dropped must not survive from an older import.
        _ = WorkspaceRepository.unload(id, filesDir: filesDir)
        do {
            _ = try WorkspaceRepository.materialize(target, filesDir: filesDir)
        } catch {
            return Outcome(ok: false, message: "import failed: \(error)")
        }
        guard let stored = importedBundle(id, filesDir: filesDir) else {
            return Outcome(ok: false, message: "import failed: import did not materialise")
        }
        return Outcome(
            ok: true,
            message: "\(id) loaded from gateway (\(stored.cards.count) card(s))",
            id: id
        )
    }

    /// `index.json` as published by the gateway: returns the ids it advertises.
    public static func parseCatalogue(_ text: String) -> [GatewayWorkspace] {
        guard let root = JsonValue.parse(text) else { return [] }
        return (root["workspaces"]?.arrayValue ?? []).compactMap { element in
            guard let slug = element["slug"]?.stringOrNull else { return nil }
            return GatewayWorkspace(
                slug: slug,
                title: element["title"]?.stringOrNull ?? "",
                subtitle: element["subtitle"]?.stringOrNull ?? ""
            )
        }
    }

    public static func unload(workspaceId: String, filesDir: URL) -> Outcome {
        WorkspaceRepository.unload(workspaceId, filesDir: filesDir)
            ? Outcome(ok: true, message: "\(workspaceId) unloaded; packaged version restored")
            : Outcome(ok: false, message: "\(workspaceId) has no imported copy")
    }

    // MARK: - Helpers

    static func materialize(_ workspaceId: String, filesDir: URL) -> URL? {
        if let imported = importedBundle(workspaceId, filesDir: filesDir) {
            return try? WorkspaceRepository.materialize(imported, filesDir: filesDir)
        }
        return nil
    }

    static func importedBundle(_ id: String, filesDir: URL) -> WorkspaceBundle? {
        let folder = WorkspaceRepository.importRoot(filesDir).appendingPathComponent(id, isDirectory: true)
        guard FileManager.default.fileExists(
            atPath: folder.appendingPathComponent("workspace.json").path
        ) else { return nil }
        return try? WorkspaceBundleCodec.fromDirectory(
            source: DirectoryWorkspaceSource(root: folder),
            origin: "imported"
        )
    }

    /// A gateway `share` answer (`{url, qr}`) points at the bundle; a bundle is returned as nil.
    static func shareDocumentTarget(_ text: String) -> String? {
        guard let root = JsonValue.parse(text), root.objectPairs != nil else { return nil }
        if root["manifest"] != nil || root["format"] != nil { return nil }
        guard let url = root["url"]?.stringOrNull else { return nil }
        let lower = url.lowercased()
        return lower.hasPrefix("http://") || lower.hasPrefix("https://") ? url : nil
    }

    static func fetchText(_ url: String) throws -> String {
        String(decoding: try fetchBytes(url), as: UTF8.self)
    }

    static func fetchBytes(_ url: String) throws -> Data {
        guard let parsed = URL(string: url), let scheme = parsed.scheme?.lowercased(),
              scheme == "http" || scheme == "https" else {
            throw ImportError("not an http(s) url: \(url)")
        }
        var request = URLRequest(url: parsed)
        request.httpMethod = "GET"
        request.timeoutInterval = 15

        let semaphore = DispatchSemaphore(value: 0)
        let box = ResultBox()
        URLSession.shared.dataTask(with: request) { data, response, error in
            defer { semaphore.signal() }
            if let error {
                box.result = .failure(error)
                return
            }
            if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
                box.result = .failure(ImportError("HTTP \(http.statusCode)"))
                return
            }
            box.result = .success(data ?? Data())
        }.resume()
        semaphore.wait()
        guard let result = box.result else { throw ImportError("network error") }
        return try result.get()
    }

    /// Holds the URLSession answer across the semaphore without a captured `var`.
    private final class ResultBox: @unchecked Sendable {
        var result: Result<Data, Error>?
    }

    struct ImportError: Error, CustomStringConvertible {
        let message: String
        init(_ message: String) { self.message = message }
        var description: String { message }
    }

    @discardableResult
    static func write(_ relative: String, _ text: String, in dir: URL) -> Bool {
        let url = dir.appendingPathComponent(relative)
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try text.write(to: url, atomically: true, encoding: .utf8)
            return true
        } catch {
            return false
        }
    }

    static func distinct(_ values: [String]) -> [String] {
        var seen = Set<String>()
        return values.filter { seen.insert($0).inserted }
    }

    static func normalise(_ raw: String, fallback: String) -> String {
        var base = raw
        if let slash = base.lastIndex(of: "/") { base = String(base[base.index(after: slash)...]) }
        if let backslash = base.lastIndex(of: "\\") { base = String(base[base.index(after: backslash)...]) }
        if base.lowercased().hasSuffix(".json") { base = String(base.dropLast(5)) }
        base = base.lowercased()
        let cleaned = base.map { character -> Character in
            (character.isLetter && character.isASCII) || character.isNumber && character.isASCII || character == "_"
                ? character
                : "_"
        }
        var text = String(cleaned)
        while text.hasPrefix("_") { text.removeFirst() }
        while text.hasSuffix("_") { text.removeLast() }
        return text.isEmpty ? fallback : text
    }
}
