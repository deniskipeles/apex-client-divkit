import Foundation

/// Runtime registry for workspace icon packs. Mirrors `engine.icons.CustomIconRegistry`.
///
/// Icons travel as base64 PNG/JPEG so the renderer needs no SVG or network dependency. Dev
/// builds fill this from an imported zip; packaged workspaces fill it from their
/// `icons/icons.json`.
public final class CustomIconRegistry {

    public static let shared = CustomIconRegistry()

    private var icons: [(String, [UInt8])] = []
    private let lock = NSRecursiveLock()

    public init() {}

    public func setAll(_ source: [(String, [UInt8])]) {
        lock.lock(); defer { lock.unlock() }
        icons = source.filter { !$0.0.isEmpty && !$0.1.isEmpty }
    }

    public func add(name: String, bytes: [UInt8]) {
        guard !name.trimmingCharacters(in: .whitespaces).isEmpty, !bytes.isEmpty else { return }
        lock.lock(); defer { lock.unlock() }
        if let index = icons.firstIndex(where: { $0.0 == name }) {
            icons[index] = (name, bytes)
        } else {
            icons.append((name, bytes))
        }
    }

    /// Decodes an `icons.json` `{ "name": "<base64>" }` document. An entry that is not valid
    /// base64 is dropped rather than failing the whole pack.
    public func fromBase64(_ source: [String: String]) -> [(String, [UInt8])] {
        source.compactMap { name, value in
            guard let data = Data(base64Encoded: value) else { return nil }
            return (name, [UInt8](data))
        }
    }

    public func bytes(_ name: String) -> [UInt8]? {
        lock.lock(); defer { lock.unlock() }
        return icons.first { $0.0 == name }?.1
    }

    public func contains(_ name: String) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return icons.contains { $0.0 == name }
    }

    public func names() -> [String] {
        lock.lock(); defer { lock.unlock() }
        return icons.map(\.0)
    }

    public func clear() {
        lock.lock(); defer { lock.unlock() }
        icons = []
    }

    /// Loads a bundle's `icons/icons.json` into the shared registry.
    public func load(from directory: URL) {
        let file = directory.appendingPathComponent("icons/icons.json")
        guard let data = try? Data(contentsOf: file),
              let doc = JsonValue.parse(String(decoding: data, as: UTF8.self)) else { return }
        let entries = doc["icons"]?.asDictionary ?? doc.asDictionary
        var decoded: [(String, String)] = []
        for (name, value) in entries {
            if let text = value.stringOrNull { decoded.append((name, text)) }
        }
        setAll(fromBase64(Dictionary(decoded, uniquingKeysWith: { first, _ in first })))
    }
}
