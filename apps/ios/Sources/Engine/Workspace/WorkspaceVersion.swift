import Foundation

/// A workspace revision, `v<major>.<minor>.<patch>`. Mirrors `engine.workspace.WorkspaceVersion`.
///
/// The version is data the workspace ships (`workspace.json` → `version`); the handset only
/// reads it for the version chip, the launcher pill and the update banner.
public struct WorkspaceVersion: Sendable, Equatable, Comparable {
    public let major: Int
    public let minor: Int
    public let patch: Int

    public init(major: Int, minor: Int = 0, patch: Int = 0) {
        self.major = major
        self.minor = minor
        self.patch = patch
    }

    public var label: String { "v\(major).\(minor).\(patch)" }

    public static func < (lhs: WorkspaceVersion, rhs: WorkspaceVersion) -> Bool {
        (lhs.major, lhs.minor, lhs.patch) < (rhs.major, rhs.minor, rhs.patch)
    }

    public var json: JsonValue {
        .object([("major", .int(Int64(major))), ("minor", .int(Int64(minor))), ("patch", .int(Int64(patch)))])
    }

    /// Parses `{major, minor, patch}`; a bare `"1.7"` or `"v1.7.0"` string also works.
    public static func parse(_ element: JsonValue?) -> WorkspaceVersion? {
        guard let element else { return nil }
        if case let .object(pairs) = element {
            let object = Dictionary(pairs, uniquingKeysWith: { a, _ in a })
            guard let major = object["major"]?.intOrNull else { return nil }
            return WorkspaceVersion(
                major: Int(major),
                minor: Int(object["minor"]?.intOrNull ?? 0),
                patch: Int(object["patch"]?.intOrNull ?? 0)
            )
        }
        if let text = element.stringOrNull { return parseText(text) }
        return nil
    }

    /// `"1.7"`, `"v1.7.0"`, `"1"` — the legacy `schemaVersion` strings.
    public static func parseText(_ text: String?) -> WorkspaceVersion? {
        guard let raw = text?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else { return nil }
        let cleaned = raw.hasPrefix("v") ? String(raw.dropFirst()) : raw
        let parts = cleaned.split(whereSeparator: { $0 == "." || $0 == "-" || $0 == "+" })
        guard let major = Int(parts.first ?? "") else { return nil }
        let minor = parts.count > 1 ? Int(parts[1]) ?? 0 : 0
        let patch = parts.count > 2 ? Int(parts[2]) ?? 0 : 0
        return WorkspaceVersion(major: major, minor: minor, patch: patch)
    }
}

public extension JsonValue {
    /// The revision a manifest declares: `version` first, then the legacy `schemaVersion`
    /// string, so a workspace authored before the structured field still reports a label.
    var workspaceVersion: WorkspaceVersion? {
        WorkspaceVersion.parse(self["version"]) ?? WorkspaceVersion.parseText(self["schemaVersion"]?.stringOrNull)
    }

    /// `v1.7.0`, or `v1.0.0` when the manifest declares no revision.
    var workspaceVersionLabel: String { workspaceVersion?.label ?? "v1.0.0" }
}
