import Foundation

/// Compiles an ApexQuery **v2** document to one SQLite statement.
///
/// The bundles use the v2 shape — `select` as an alias map, `orderBy` as an array, `filter`
/// objects, named `queries`, `@values` seeds, `@ref`/`@query` correlation, `groupBy` +
/// `aggregate` and `unionAll` — while the v1 path takes a flat select array. v2 is detected by
/// presence, exactly like `engine/db/query/V2Compiler.kt`, and never migrated to v1.
func quoteIdentifier(_ identifier: String) -> String {
    "\"" + identifier.replacingOccurrences(of: "\"", with: "\"\"") + "\""
}

public enum QueryV2 {

    public static func isV2(_ payload: JsonValue) -> Bool {
        if payload["select"]?.objectPairs != nil { return true }
        for key in ["orderBy", "groupBy", "aggregate", "queries", "unionAll", "join", "having"] {
            if payload[key] != nil { return true }
        }
        return false
    }

    public static func execute(
        _ payload: JsonValue,
        driver: SqlDriver,
        engine: ApexKitDatabaseEngine
    ) throws -> OpResult {
        let compiler = Compiler(payload: payload, engine: engine)
        let sql = try compiler.compile()
        let params = compiler.params

        let cursor = driver.executeQuery(identifier: nil, sql: sql, parameters: params.count) { statement in
            for (index, value) in params.enumerated() {
                switch value {
                case let .string(text): statement.bindString(index: index, string: text)
                case let .int(number): statement.bindLong(index: index, long: number)
                case let .double(number): statement.bindDouble(index: index, double: number)
                case let .bool(flag): statement.bindBoolean(index: index, boolean: flag)
                case .null: statement.bindNull(index: index)
                default: statement.bindString(index: index, string: value.serialized)
                }
            }
        }

        var rows: [[String: JsonValue]] = []
        while cursor.next() {
            var row: [String: JsonValue] = [:]
            for index in 0..<cursor.columnCount {
                let name = cursor.getColumnName(index: index)
                switch cursor.valueKind(index: index) {
                case .integer:
                    row[name] = .int(cursor.getLong(index: index) ?? 0)
                case .real:
                    row[name] = .double(cursor.getDouble(index: index) ?? 0)
                case .null:
                    row[name] = .null
                default:
                    row[name] = .string(cursor.getString(index: index) ?? "")
                }
            }
            rows.append(row)
        }
        if let error = driver.lastErrorMessage(), rows.isEmpty, sql.isEmpty == false, error.isEmpty == false {
            // A statement that failed to prepare returns no rows and a message; surface it so
            // the card's error variable explains the empty list.
            throw EngineError.validation(error)
        }
        return payload["single"]?.boolOrNull == true ? .row(rows.first) : .rows(rows)
    }

    // MARK: - Compiler

    final class Compiler {
        let payload: JsonValue
        let engine: ApexKitDatabaseEngine
        var params: [JsonValue] = []
        private var ctes: [(name: String, sql: String)] = []
        /// Aggregate aliases of the query being compiled, so a `select` entry that names one reads
        /// the aggregate instead of a record field that does not exist.
        private var aggregateRefs: [String: String] = [:]

        init(payload: JsonValue, engine: ApexKitDatabaseEngine) {
            self.payload = payload
            self.engine = engine
        }

        func compile() throws -> String {
            for (name, query) in payload["queries"]?.objectPairs ?? [] {
                let sql = try compileNamed(query)
                ctes.append((name, sql))
            }
            let body = try compileBody(payload)
            guard !ctes.isEmpty else { return body }
            let with = ctes.map { "\(quote($0.name)) AS (\($0.sql))" }.joined(separator: ", ")
            return "WITH \(with) \(body)"
        }

        // MARK: Queries

        private func compileNamed(_ query: JsonValue) throws -> String {
            if let values = query["@values"] {
                return compileValues(values)
            }
            if query["unionAll"]?.arrayValue != nil {
                return try compileUnion(query)
            }
            return try compileQuery(query, scope: nil)
        }

        private func compileBody(_ query: JsonValue) throws -> String {
            if query["unionAll"]?.arrayValue != nil {
                return try compileUnion(query)
            }
            return try compileQuery(query, scope: nil)
        }

        private func compileValues(_ values: JsonValue) -> String {
            let columns = (values["columns"]?.arrayValue ?? []).compactMap { $0.stringOrNull }
            let rows = values["rows"]?.arrayValue ?? []
            guard !columns.isEmpty else { return "SELECT 1 WHERE 0" }
            guard !rows.isEmpty else {
                return "SELECT " + columns.map { "NULL AS \(quote($0))" }.joined(separator: ", ") + " WHERE 0"
            }
            let selects = rows.map { row -> String in
                let cells = row.arrayValue ?? []
                return "SELECT " + columns.enumerated().map { index, name in
                    let cell = index < cells.count ? cells[index] : .null
                    return "\(literal(cell)) AS \(quote(name))"
                }.joined(separator: ", ")
            }
            return selects.joined(separator: " UNION ALL ")
        }

        private func compileUnion(_ query: JsonValue) throws -> String {
            let parts = try (query["unionAll"]?.arrayValue ?? []).map { try compileQuery($0, scope: nil) }
            guard !parts.isEmpty else { return "SELECT 1 WHERE 0" }
            var sql = "SELECT * FROM (" + parts.joined(separator: " UNION ALL ") + ")"
            let order = orderBy(query["orderBy"])
            if !order.isEmpty { sql += " ORDER BY " + order }
            let limit = query["limit"]?.longOrNull ?? (query["single"]?.boolOrNull == true ? 1 : nil)
            if let limit { sql += " LIMIT \(limit)" }
            return sql
        }

        private func compileQuery(_ query: JsonValue, scope: Scope?) throws -> String {
            let (source, scope, collectionFilter) = try sourceScope(query, outer: scope)
            var sql = "SELECT "

            var selects: [String] = []
            var selectedAliases = Set<String>()
            let aggregates = query["aggregate"]?.objectPairs ?? []
            let outerRefs = aggregateRefs
            aggregateRefs = [:]
            for (alias, aggregate) in aggregates {
                aggregateRefs[alias] = aggregateSql(aggregate, scope)
            }
            for (alias, expression) in query["select"]?.objectPairs ?? [] {
                // `select: {total: {$fn: {args: ["total", 0]}}}` names an aggregate the query
                // defines; emitting the field again made SQLite answer NULL for it and the
                // aggregate arrived as a second column of the same name, so every total read 0.
                if let aggregate = aggregateRefs[alias], expression.stringOrNull == alias {
                    selects.append("\(aggregate) AS \(quote(alias))")
                    selectedAliases.insert(alias)
                    continue
                }
                selects.append("\(expr(expression, scope)) AS \(quote(alias))")
                selectedAliases.insert(alias)
            }
            // A grouped query must project its group keys: `groupBy: [trip_id]` with only an
            // aggregate otherwise hides `trip_id` from the CTE a join reads.
            for group in query["groupBy"]?.arrayValue ?? [] {
                if let name = group.stringOrNull, !selectedAliases.contains(name) {
                    selects.append("\(scope.column(name)) AS \(quote(name))")
                    selectedAliases.insert(name)
                } else if let alias = group["as"]?.stringOrNull, !selectedAliases.contains(alias),
                          let expression = group["expr"] {
                    selects.append("\(expr(expression, scope)) AS \(quote(alias))")
                    selectedAliases.insert(alias)
                }
            }
            for (alias, aggregate) in aggregates where !selectedAliases.contains(alias) {
                selects.append("\(aggregateSql(aggregate, scope)) AS \(quote(alias))")
                selectedAliases.insert(alias)
            }
            if selects.isEmpty { selects.append("*") }
            sql += selects.joined(separator: ", ")

            sql += " FROM \(source)"
            for join in joinClauses(query["join"], scope: scope) { sql += " " + join }
            var conditions: [String] = []
            if let collectionFilter { conditions.append(collectionFilter) }
            if let filter = query["filter"] ?? query["where"],
               let clause = filterSql(filter, scope: scope) {
                conditions.append(clause)
            }
            if !conditions.isEmpty { sql += " WHERE " + conditions.joined(separator: " AND ") }

            let groups = (query["groupBy"]?.arrayValue ?? []).compactMap { element -> String? in
                if let name = element.stringOrNull { return scope.column(name) }
                if let expression = element["expr"] { return expr(expression, scope) }
                return nil
            }
            if !groups.isEmpty { sql += " GROUP BY " + groups.joined(separator: ", ") }
            if let having = query["having"], let clause = filterSql(having, scope: scope) {
                sql += " HAVING \(clause)"
            }

            let order = orderBy(query["orderBy"], scope: scope)
            if !order.isEmpty { sql += " ORDER BY " + order }
            if let limit = query["limit"]?.longOrNull {
                sql += " LIMIT \(limit)"
            } else if query["single"]?.boolOrNull == true {
                sql += " LIMIT 1"
            }
            aggregateRefs = outerRefs
            return sql
        }

        private func sourceScope(_ query: JsonValue, outer: Scope?) throws -> (String, Scope, String?) {
            guard let collection = query["collection"] else {
                if let outer { return (quote(outer.alias), outer, nil) }
                throw EngineError.validation("v2 query is missing 'collection'")
            }
            if let name = collection.stringOrNull {
                let id = engine.getCollection(name)?.id ?? 0
                params.append(.int(id))
                let scope = Scope(records: true, alias: name)
                return ("records AS \(quote(name))", scope, "\(quote(name)).collection_id = ?")
            }
            if let reference = collection["@ref"]?.stringOrNull {
                return (quote(reference), Scope(records: false, alias: reference), nil)
            }
            throw EngineError.validation("v2 query 'collection' must be a name or @ref")
        }

        private func joinClauses(_ join: JsonValue?, scope: Scope) -> [String] {
            guard let join else { return [] }
            let entries: [JsonValue]
            if let list = join.arrayValue {
                entries = list
            } else if let pairs = join.objectPairs {
                entries = [.object(pairs)]
            } else {
                entries = []
            }
            var out: [String] = []
            for entry in entries {
                guard let collection = entry["collection"] else { continue }
                let alias: String
                let source: String
                if let name = collection.stringOrNull {
                    let id = engine.getCollection(name)?.id ?? 0
                    params.append(.int(id))
                    source = "records"
                    alias = name
                } else if let reference = collection["@ref"]?.stringOrNull {
                    source = quote(reference)
                    alias = reference
                } else {
                    continue
                }
                var conditions: [String] = []
                if source == "records" {
                    conditions.append("\(quote(alias)).collection_id = ?")
                }
                for (left, right) in entry["on"]?.objectPairs ?? [] {
                    let rightName = right["$ref"]?.stringOrNull ?? right.stringOrNull ?? ""
                    conditions.append("\(scope.column(left)) = \(Scope(records: false, alias: alias).column(rightName))")
                }
                let on = conditions.isEmpty ? "1=1" : conditions.joined(separator: " AND ")
                // SQLite rejects aliasing a table to its own CTE name, so a CTE join stays bare.
                let joinSource = source == "records" ? "records AS \(quote(alias))" : source
                out.append("JOIN \(joinSource) ON \(on)")
            }
            return out
        }

        private func orderBy(_ orderBy: JsonValue?, scope: Scope? = nil) -> String {
            guard let orderBy else { return "" }
            if let text = orderBy.stringOrNull {
                return text.components(separatedBy: ",").map { part -> String in
                    let trimmed = part.trimmingCharacters(in: .whitespaces)
                    let descending = trimmed.hasPrefix("-")
                    let name = descending ? String(trimmed.dropFirst()) : trimmed
                    let column = scope?.column(name) ?? quote(name)
                    return "\(column) \(descending ? "DESC" : "ASC")"
                }.joined(separator: ", ")
            }
            return (orderBy.arrayValue ?? []).compactMap { element -> String? in
                guard let pair = element.objectPairs?.first else { return nil }
                let direction = pair.1.stringOrNull?.lowercased() == "desc" ? "DESC" : "ASC"
                let column = scope?.column(pair.0) ?? quote(pair.0)
                return "\(column) \(direction)"
            }.joined(separator: ", ")
        }

        // MARK: Expressions

        private func expr(_ value: JsonValue, _ scope: Scope) -> String {
            switch value {
            case let .string(text):
                if let aggregate = aggregateRefs[text] { return "(\(aggregate))" }
                return scope.column(text)
            case let .int(number):
                return String(number)
            case let .double(number):
                return String(number)
            case let .bool(flag):
                return flag ? "1" : "0"
            case .null:
                return "NULL"
            case let .array(items):
                return items.map { expr($0, scope) }.joined(separator: ", ")
            case let .object(pairs):
                guard let first = pairs.first else { return "NULL" }
                let key = first.0
                let argument = first.1
                switch key {
                case "$coalesce":
                    return "COALESCE(" + (argument.arrayValue ?? []).map { expr($0, scope) }.joined(separator: ", ") + ")"
                case "$add", "$sub", "$mul", "$div":
                    let parts = (argument.arrayValue ?? []).map { expr($0, scope) }
                    guard let head = parts.first else { return "NULL" }
                    let symbol = ["$add": "+", "$sub": "-", "$mul": "*", "$div": "/"][key]!
                    return "(" + parts.dropFirst().reduce(head) { "\($0) \(symbol) \($1)" } + ")"
                case "$round":
                    let parts = argument.arrayValue ?? []
                    let value = parts.first.map { expr($0, scope) } ?? "NULL"
                    let digits = parts.count > 1 ? (parts[1].intOrNull ?? 0) : 0
                    return "ROUND(\(value), \(digits))"
                case "$concat":
                    let parts = (argument.arrayValue ?? []).map { expr($0, scope) }
                    return "(" + parts.joined(separator: " || ") + ")"
                case "$fn":
                    let name = (argument["name"]?.stringOrNull ?? "").lowercased()
                    let args = (argument["args"]?.arrayValue ?? []).map { expr($0, scope) }
                    return "\(name.uppercased())(\(args.joined(separator: ", ")))"
                case "$count", "$sum", "$avg", "$min", "$max":
                    return aggregateSql(.object([(key, argument)]), scope)
                case "@query":
                    return subquery(argument, scope)
                case "@ref":
                    return quote(argument.stringOrNull ?? "")
                default:
                    return "NULL"
                }
            }
        }

        private func aggregateSql(_ aggregate: JsonValue, _ scope: Scope) -> String {
            guard let pair = aggregate.objectPairs?.first else { return "NULL" }
            let fn: String
            switch pair.0 {
            case "$count": fn = "COUNT"
            case "$countDistinct": fn = "COUNT(DISTINCT"
            case "$sum": fn = "SUM"
            case "$avg": fn = "AVG"
            case "$min": fn = "MIN"
            case "$max": fn = "MAX"
            default: return expr(aggregate, scope)
            }
            let field = pair.1.stringOrNull ?? "*"
            let argument = field == "*" ? "*" : scope.column(field)
            if fn == "COUNT(DISTINCT" {
                return "COUNT(DISTINCT \(argument))"
            }
            return "\(fn)(\(argument))"
        }

        private func subquery(_ spec: JsonValue, _ scope: Scope) -> String {
            let reference = spec["collection"]?["@ref"]?.stringOrNull ?? spec["collection"]?.stringOrNull
            guard let reference else { return "NULL" }
            let field = spec["field"]?.stringOrNull
            let projection = field.map { Scope(records: false, alias: reference).column($0) } ?? "*"
            var sql = "(SELECT \(projection) FROM \(quote(reference))"
            if let filter = spec["filter"], let clause = filterSql(filter, scope: Scope(records: false, alias: reference)) {
                sql += " WHERE \(clause)"
            }
            sql += " LIMIT 1)"
            return sql
        }

        // MARK: Filters

        private func filterSql(_ filter: JsonValue, scope: Scope) -> String? {
            guard let pairs = filter.objectPairs else { return nil }
            var parts: [String] = []
            for (key, value) in pairs {
                if key.caseInsensitiveCompare("$and") == .orderedSame || key.caseInsensitiveCompare("$or") == .orderedSame {
                    let joiner = key.caseInsensitiveCompare("$and") == .orderedSame ? " AND " : " OR "
                    let children = (value.arrayValue ?? []).compactMap { filterSql($0, scope: scope) }
                    if !children.isEmpty { parts.append("(" + children.joined(separator: joiner) + ")") }
                    continue
                }
                if key.caseInsensitiveCompare("$not") == .orderedSame {
                    if let clause = filterSql(value, scope: scope) { parts.append("NOT (\(clause))") }
                    continue
                }
                parts.append(condition(field: key, value: value, scope: scope))
            }
            return parts.isEmpty ? nil : parts.joined(separator: " AND ")
        }

        private func condition(field: String, value: JsonValue, scope: Scope) -> String {
            let column = scope.column(field)
            guard let pair = value.objectPairs?.first, pair.0.hasPrefix("$") else {
                return "\(column) = \(literal(value))"
            }
            let op = pair.0.lowercased()
            let argument = pair.1
            switch op {
            case "$eq", "eq":
                return "\(column) = \(literal(argument))"
            case "$ne", "$neq", "ne":
                return "\(column) != \(literal(argument))"
            case "$gt", "gt":
                return "\(column) > \(literal(argument))"
            case "$gte", "gte":
                return "\(column) >= \(literal(argument))"
            case "$lt", "lt":
                return "\(column) < \(literal(argument))"
            case "$lte", "lte":
                return "\(column) <= \(literal(argument))"
            case "$like", "like":
                return "\(column) LIKE \(literal(argument))"
            case "$contains", "contains":
                return "\(column) LIKE \(literal(JsonValue.string("%\(argument.contentOrNull ?? "")%")))"
            case "$in", "$nin":
                if let reference = argument["@ref"]?.stringOrNull {
                    let keyword = op == "$nin" ? "NOT IN" : "IN"
                    return "\(column) \(keyword) (SELECT * FROM \(quote(reference)))"
                }
                let items = argument.arrayValue ?? []
                guard !items.isEmpty else { return op == "$nin" ? "1=1" : "1=0" }
                let placeholders = items.map { literal($0) }.joined(separator: ", ")
                return "\(column) \(op == "$nin" ? "NOT IN" : "IN") (\(placeholders))"
            default:
                return "\(column) = \(literal(value))"
            }
        }

        // MARK: Literals

        private func literal(_ value: JsonValue) -> String {
            switch value {
            case let .string(text): return sqlString(text)
            case let .int(number): return String(number)
            case let .double(number): return String(number)
            case let .bool(flag): return flag ? "1" : "0"
            case .null: return "NULL"
            case .array, .object:
                if let pair = value.objectPairs?.first, pair.0.hasPrefix("$") || pair.0.hasPrefix("@") {
                    return expr(value, Scope(records: true, alias: "records"))
                }
                return sqlString(value.serialized)
            }
        }

        private func sqlString(_ text: String) -> String {
            "'" + text.replacingOccurrences(of: "'", with: "''") + "'"
        }

        private func quote(_ identifier: String) -> String {
            "\"" + identifier.replacingOccurrences(of: "\"", with: "\"\"") + "\""
        }
    }

    struct Scope {
        let records: Bool
        let alias: String

        func column(_ name: String) -> String {
            if let dot = name.firstIndex(of: ".") {
                let prefix = String(name[..<dot])
                let rest = String(name[name.index(after: dot)...])
                return "\(quoteIdentifier(prefix)).\(quoteIdentifier(rest))"
            }
            if records {
                switch name {
                case "id": return "\(quoteIdentifier(alias)).id"
                case "created", "updated": return "\(quoteIdentifier(alias)).\(name)"
                default:
                    let field = name.replacingOccurrences(of: "'", with: "''")
                    return "json_extract(\(quoteIdentifier(alias)).data, '$.\(field)')"
                }
            }
            return "\(quoteIdentifier(alias)).\(quoteIdentifier(name))"
        }
    }
}
