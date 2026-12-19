import Foundation

/// The scoped-variable vocabulary a workspace owns (`owner.catalog_json`, `cust.scan_ok`).
///
/// Mirrors `engine.state.WorkspaceVariableScope`. The scope belongs to the workspace, so a new
/// workspace needs no engine change: the runtime only insists on `<scope>.<name>` and keeps its
/// own scopes (`engine`, `system`, `internal`, `runtime`) unwritable.
public enum WorkspaceVariableScope {
    public static let reserved: Set<String> = ["engine", "system", "internal", "runtime"]

    private static let pattern = try! NSRegularExpression(pattern: "^[A-Za-z][A-Za-z0-9_]*\\.[A-Za-z0-9_.]+$")

    public static func scopeOf(_ name: String) -> String? {
        guard let dot = name.firstIndex(of: ".") else { return nil }
        let scope = String(name[..<dot])
        return scope.isEmpty ? nil : scope
    }

    public static func isReserved(_ name: String) -> Bool {
        guard let scope = scopeOf(name) else { return false }
        return reserved.contains(scope)
    }

    public static func isValid(_ name: String) -> Bool {
        guard !name.isEmpty, name.count <= 128 else { return false }
        let range = NSRange(name.startIndex..<name.endIndex, in: name)
        return pattern.firstMatch(in: name, range: range) != nil && !isReserved(name)
    }

    public static func requireValid(_ name: String) {
        precondition(
            isValid(name),
            "Variable '\(name)' must be '<scope>.<name>' in a non-reserved scope; "
                + "\(reserved.sorted().joined(separator: ", ")) are runtime-owned"
        )
    }
}
