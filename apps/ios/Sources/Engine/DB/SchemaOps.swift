import Foundation

/// Schema-interpreting operations, mirroring `engine.db.SchemaOps` on Android.
///
/// Nothing here knows what a product, an order or a receipt is: validation, roll-ups,
/// lookups, child lists and transfer packing all read their rules from the collection schema,
/// so a workspace can declare any of them as data.
public enum SchemaOps {

    static let separator: Character = "|"

    public struct Packed {
        public let headerId: String
        public let payload: String
        public let checksum: String
        public let chunks: [String]
        public let chunkBytes: Int
    }

    public struct Appended {
        public let accepted: Bool
        public let corrupt: Bool
        public let chunks: [String]
        public let reason: String?
    }

    public struct Unpacked {
        public let ok: Bool
        public let payload: String?
        public let checksumOk: Bool
        public let missing: [Int]
        public let reason: String?
    }

    public struct ChildWrite {
        public let parentId: String
        public let childId: String
        public let child: JsonValue
        public let parent: [String: JsonValue]
        public let removedJson: String
    }

    // MARK: - validation

    public static func validate(
        engine: ApexKitDatabaseEngine,
        collection: String,
        schema: CollectionSchema,
        data: [String: JsonValue],
        existingId: String? = nil
    ) -> [(String, String)] {
        var errors: [(String, String)] = []
        for (name, field) in schema.fields {
            let raw = data[name]
            if field.required && !field.auto && (raw == nil || raw!.isNull) {
                errors.append((name, "Required"))
                continue
            }
            guard let raw, !raw.isNull else { continue }
            let text = raw.contentOrNull ?? ""
            switch field.type {
            case .number:
                guard let number = raw.doubleOrNull else {
                    errors.append((name, "Must be a number"))
                    continue
                }
                if let min = field.min, number < min { errors.append((name, "Must be at least \(trim(min))")) }
                if let max = field.max, number > max { errors.append((name, "Must be at most \(trim(max))")) }
            case .boolean:
                if raw.boolOrNull == nil { errors.append((name, "Must be true or false")) }
            case .select:
                if !field.options.isEmpty && !field.options.contains(text) {
                    errors.append((name, "Choose one of \(field.options.joined(separator: ", "))"))
                }
            default:
                if let minLength = field.minLength, text.count < minLength { errors.append((name, "Too short")) }
                if let maxLength = field.maxLength, text.count > maxLength {
                    errors.append((name, "Use \(maxLength) characters or fewer"))
                }
                if let pattern = field.pattern, !text.isEmpty,
                   text.range(of: pattern, options: .regularExpression) == nil {
                    errors.append((name, "Invalid format"))
                }
            }
        }
        for (name, field) in schema.fields where field.unique == true {
            guard let value = data[name]?.contentOrNull, !value.trimmingCharacters(in: .whitespaces).isEmpty else { continue }
            let clash = engine.queryRecords(collection, filters: [QueryFilter(field: name, value: value)], limit: 2)
                .first { $0.id != existingId }
            if clash != nil { errors.append((name, "Already in use")) }
        }
        return errors
    }

    // MARK: - writes

    public static func upsert(
        engine: ApexKitDatabaseEngine,
        collection: String,
        data: JsonValue,
        id: String? = nil
    ) throws -> (id: String, row: [String: JsonValue], errors: [(String, String)]) {
        guard let col = engine.getCollection(collection) else {
            throw EngineError.validation("Collection '\(collection)' not found")
        }
        let schema = col.schema ?? CollectionSchema()
        var dict = data.asDictionary
        for (name, field) in schema.fields where dict[name] == nil {
            if let fallback = field.defaultValue { dict[name] = fallback }
        }
        let supplied = [id, dict["id"]?.contentOrNull]
            .compactMap { $0?.trimmingCharacters(in: .whitespaces) }
            .first { !$0.isEmpty }
        let errors = validate(engine: engine, collection: collection, schema: schema, data: dict, existingId: supplied)
        if !errors.isEmpty { return (supplied ?? "", scalars(dict), errors) }

        let resolved: String
        if let supplied, engine.queryRecords(collection, filters: [QueryFilter(field: "id", value: supplied)], limit: 1).first != nil {
            resolved = try engine.updateRecord(collection, supplied, data: JsonValue.object(dict.map { ($0.key, $0.value) }))
        } else if let supplied {
            var withId = dict
            withId["id"] = .string(supplied)
            resolved = try engine.insertRecord(collection, data: JsonValue.object(withId.map { ($0.key, $0.value) }))
        } else {
            resolved = try engine.insertRecord(collection, data: JsonValue.object(dict.map { ($0.key, $0.value) }))
        }
        let stored = engine.queryRecords(collection, filters: [QueryFilter(field: "id", value: resolved)], limit: 1).first?.data ?? .object(dict.map { ($0.key, $0.value) })
        return (resolved, scalars(stored.asDictionary), [])
    }

    /// Recomputes every declared roll-up for `id` from its child rows and writes the header.
    public static func commit(engine: ApexKitDatabaseEngine, collection: String, id: String) throws -> [String: JsonValue] {
        guard let col = engine.getCollection(collection) else {
            throw EngineError.validation("Collection '\(collection)' not found")
        }
        let schema = col.schema ?? CollectionSchema()
        let values = try engine.transaction {
            let computed = try recompute(engine: engine, collection: collection, id: id, enforceCommitRules: true)
            try applyBalancesOnCommit(engine: engine, parentSchema: schema, parentId: id)
            return computed
        }
        let status = schema.aggregates.compactMap { $0.commitStatus }.first
        if let status {
            _ = try engine.updateRecord(collection, id, data: .object([("status", .string(status))]))
        }
        var out = values
        if let status { out["status"] = .string(status) }
        return out
    }

    public static func recompute(engine: ApexKitDatabaseEngine, collection: String, id: String) throws -> [String: JsonValue] {
        try recompute(engine: engine, collection: collection, id: id, enforceCommitRules: false)
    }

    static func recompute(
        engine: ApexKitDatabaseEngine,
        collection: String,
        id: String,
        enforceCommitRules: Bool
    ) throws -> [String: JsonValue] {
        guard let col = engine.getCollection(collection) else {
            throw EngineError.validation("Collection '\(collection)' not found")
        }
        let schema = col.schema ?? CollectionSchema()
        guard !schema.aggregates.isEmpty else {
            throw EngineError.validation("Collection '\(collection)' declares no aggregates")
        }
        guard let header = engine.queryRecords(collection, filters: [QueryFilter(field: "id", value: id)], limit: 1).first else {
            throw EngineError.validation("Record '\(id)' not found")
        }

        var values: [String: JsonValue] = [:]
        for rule in schema.aggregates {
            let current = header.data["status"]?.contentOrNull
            if enforceCommitRules, !rule.editableStatus.isEmpty, let current, !rule.editableStatus.contains(current) {
                throw EngineError.validation("This record is \(current.lowercased()) and can no longer change")
            }
            let children = engine.queryRecords(rule.target, filters: [QueryFilter(field: rule.foreignField, value: id)], limit: 1000)
                .map { $0.data }
            if enforceCommitRules && rule.requireNonEmpty && children.isEmpty {
                throw EngineError.validation("Nothing to commit yet — add something first")
            }
            for (field, expr) in rule.outputs {
                let value = try evaluate(expr, rows: children)
                values[field] = .double(value)
                values["\(field)_display"] = .string(money(value))
            }
        }
        _ = try engine.updateRecord(collection, id, data: .object(values.map { ($0.key, $0.value) }))
        var out = scalars(header.data.asDictionary)
        for (k, v) in values { out[k] = v }
        for (k, v) in childProjection(engine: engine, schema: schema, parentId: id) { out[k] = v }
        out["id"] = .string(id)
        return out
    }

    /// Adds the canonical child projection to a record read, so a card that loads an order from
    /// SQLite gets the same `lines_json`/`line_count` keys a write returns.
    public static func project(
        engine: ApexKitDatabaseEngine,
        collection: String,
        rowId: String,
        base: [String: JsonValue]
    ) -> [String: JsonValue] {
        guard let schema = engine.getCollection(collection)?.schema else { return base }
        var out = base
        for (key, value) in childProjection(engine: engine, schema: schema, parentId: rowId) { out[key] = value }
        return out
    }

    static func childProjection(
        engine: ApexKitDatabaseEngine,
        schema: CollectionSchema,
        parentId: String
    ) -> [String: JsonValue] {
        guard let view = schema.canonical, let childKey = view.child, let foreign = view.childForeignField else {
            return [:]
        }
        let child = childCollection(schema: schema, view: view)
        let rows = engine.queryRecords(child, filters: [QueryFilter(field: foreign, value: parentId)], limit: 1000)
            .sorted { ($0.created, $0.id) < ($1.created, $1.id) }
        let items: [JsonValue] = rows.map { row in
            var pairs: [(String, JsonValue)] = [("id", .string(row.id))]
            for field in view.childFields {
                pairs.append((field, row.data[field] ?? .null))
            }
            for (field, expr) in view.childComputed {
                pairs.append((field, evaluateRow(expr, row: row.data.asDictionary)))
            }
            return .object(pairs)
        }
        return [
            (view.childJsonKey ?? "\(childKey)_json"): .string(JsonValue.array(items).serialized),
            (view.childCountKey ?? "\(childKey)_count"): .int(Int64(rows.count))
        ]
    }

    static func childCollection(schema: CollectionSchema, view: CanonicalView) -> String {
        if let match = schema.aggregates.first(where: { $0.foreignField == view.childForeignField }) {
            return match.target
        }
        return view.child ?? ""
    }

    // MARK: - child lists

    public static func appendChild(
        engine: ApexKitDatabaseEngine,
        collection: String,
        parentId: String,
        data: JsonValue
    ) throws -> ChildWrite {
        guard let col = engine.getCollection(collection) else {
            throw EngineError.validation("Collection '\(collection)' not found")
        }
        guard let rule = col.schema?.append else {
            throw EngineError.validation("Collection '\(collection)' is not a child list")
        }
        guard engine.getCollection(rule.parent) != nil else {
            throw EngineError.validation("Collection '\(rule.parent)' not found")
        }
        var dict = data.asDictionary
        let quantity = Int(dict[rule.quantityField]?.doubleOrNull ?? 1)
        guard quantity > 0 else { throw EngineError.validation("Quantity must be at least 1") }
        guard let key = dict[rule.mergeKey]?.contentOrNull else {
            throw EngineError.validation("Missing '\(rule.mergeKey)'")
        }

        let siblings = engine.queryRecords(collection, filters: [QueryFilter(field: rule.parentField, value: parentId)], limit: 1000)
        let existing = siblings.first { $0.data[rule.mergeKey]?.contentOrNull == key }
        let requested = (Int(existing?.data[rule.quantityField]?.doubleOrNull ?? 0)) + quantity

        if let balance = rule.balance {
            try checkBalance(engine: engine, rule: balance, key: key, delta: Double(requested))
        }
        try requireEditableParent(engine: engine, parentCollection: rule.parent, parentId: parentId)

        let childId: String
        if let existing {
            childId = try engine.updateRecord(collection, existing.id, data: .object([
                (rule.quantityField, .int(Int64(requested))),
                (rule.mergeKey, dict[rule.mergeKey] ?? .string(key))
            ]))
        } else {
            dict[rule.parentField] = .string(parentId)
            dict[rule.quantityField] = .int(Int64(requested))
            childId = try engine.insertRecord(collection, data: .object(dict.map { ($0.key, $0.value) }))
        }
        let stored = engine.queryRecords(collection, filters: [QueryFilter(field: "id", value: childId)], limit: 1).first?.data
            ?? .object(dict.map { ($0.key, $0.value) })
        let parent = try recompute(engine: engine, collection: rule.parent, id: parentId)
        return ChildWrite(parentId: parentId, childId: childId, child: stored, parent: parent, removedJson: "")
    }

    public static func setChildQuantity(
        engine: ApexKitDatabaseEngine,
        collection: String,
        childId: String,
        quantity: Int
    ) throws -> ChildWrite {
        guard let col = engine.getCollection(collection) else {
            throw EngineError.validation("Collection '\(collection)' not found")
        }
        guard let rule = col.schema?.append else {
            throw EngineError.validation("Collection '\(collection)' is not a child list")
        }
        guard let child = engine.queryRecords(collection, filters: [QueryFilter(field: "id", value: childId)], limit: 1).first else {
            throw EngineError.validation("Row '\(childId)' not found")
        }
        guard let parentId = child.data[rule.parentField]?.contentOrNull else {
            throw EngineError.validation("Row '\(childId)' has no parent")
        }
        try requireEditableParent(engine: engine, parentCollection: rule.parent, parentId: parentId)
        if quantity <= 0 {
            _ = try engine.deleteRecord(collection, recordId: childId)
            return ChildWrite(
                parentId: parentId,
                childId: childId,
                child: child.data,
                parent: try recompute(engine: engine, collection: rule.parent, id: parentId),
                removedJson: child.data.serialized
            )
        }
        if let balance = rule.balance {
            try checkBalance(engine: engine, rule: balance, key: child.data[rule.mergeKey]?.contentOrNull ?? "", delta: Double(quantity))
        }
        _ = try engine.updateRecord(collection, childId, data: .object([(rule.quantityField, .int(Int64(quantity)))]))
        let stored = engine.queryRecords(collection, filters: [QueryFilter(field: "id", value: childId)], limit: 1).first?.data ?? child.data
        return ChildWrite(
            parentId: parentId,
            childId: childId,
            child: stored,
            parent: try recompute(engine: engine, collection: rule.parent, id: parentId),
            removedJson: ""
        )
    }

    public static func removeChild(engine: ApexKitDatabaseEngine, collection: String, childId: String) throws -> ChildWrite {
        guard let col = engine.getCollection(collection) else {
            throw EngineError.validation("Collection '\(collection)' not found")
        }
        guard let rule = col.schema?.append else {
            throw EngineError.validation("Collection '\(collection)' is not a child list")
        }
        guard let child = engine.queryRecords(collection, filters: [QueryFilter(field: "id", value: childId)], limit: 1).first else {
            throw EngineError.validation("Row '\(childId)' not found")
        }
        guard let parentId = child.data[rule.parentField]?.contentOrNull else {
            throw EngineError.validation("Row '\(childId)' has no parent")
        }
        try requireEditableParent(engine: engine, parentCollection: rule.parent, parentId: parentId)
        _ = try engine.deleteRecord(collection, recordId: childId)
        return ChildWrite(
            parentId: parentId,
            childId: childId,
            child: child.data,
            parent: try recompute(engine: engine, collection: rule.parent, id: parentId),
            removedJson: child.data.serialized
        )
    }

    public static func removeChildByKey(
        engine: ApexKitDatabaseEngine,
        collection: String,
        parentId: String,
        data: JsonValue
    ) throws -> ChildWrite {
        guard let col = engine.getCollection(collection) else {
            throw EngineError.validation("Collection '\(collection)' not found")
        }
        guard let rule = col.schema?.append else {
            throw EngineError.validation("Collection '\(collection)' is not a child list")
        }
        guard let key = data[rule.mergeKey]?.contentOrNull?.trimmingCharacters(in: .whitespaces) else {
            throw EngineError.validation("Missing '\(rule.mergeKey)' for '\(collection)'")
        }
        guard let existing = engine.queryRecords(
            collection,
            filters: [QueryFilter(field: rule.parentField, value: parentId), QueryFilter(field: rule.mergeKey, value: key)],
            limit: 1
        ).first else {
            throw EngineError.validation("No '\(collection)' row for \(rule.mergeKey)='\(key)'")
        }
        return try removeChild(engine: engine, collection: collection, childId: existing.id)
    }

    static func requireEditableParent(engine: ApexKitDatabaseEngine, parentCollection: String, parentId: String) throws {
        guard let schema = engine.getCollection(parentCollection)?.schema else { return }
        let editable = schema.aggregates.flatMap { $0.editableStatus }
        guard !editable.isEmpty else { return }
        guard let status = engine.queryRecords(parentCollection, filters: [QueryFilter(field: "id", value: parentId)], limit: 1)
            .first?.data["status"]?.contentOrNull else { return }
        if !editable.contains(status) {
            throw EngineError.validation("This record is \(status.lowercased()) and can no longer change")
        }
    }

    static func checkBalance(engine: ApexKitDatabaseEngine, rule: BalanceRule, key: String, delta: Double) throws {
        guard rule.enforceOnWrite else { return }
        guard let row = engine.queryRecords(rule.collection, filters: [QueryFilter(field: rule.matchField, value: key)], limit: 1).first else {
            return
        }
        guard let current = row.data[rule.valueField]?.doubleOrNull else { return }
        let projected = rule.mode.lowercased() == "increment" ? current + delta : current - delta
        if let lower = rule.min, projected < lower {
            throw EngineError.validation(balanceMessage(rule: rule, available: current - lower, key: key))
        }
        if let upper = rule.max, projected > upper {
            throw EngineError.validation(balanceMessage(rule: rule, available: upper - current, key: key))
        }
    }

    static func balanceMessage(rule: BalanceRule, available: Double, key: String) -> String {
        (rule.message ?? "Value exceeds limit ({available} available for '{key}')")
            .replacingOccurrences(of: "{available}", with: trim(available))
            .replacingOccurrences(of: "{key}", with: key)
    }

    /// Applies each declared balance delta for a committing header: the rows are the survivors
    /// of the write checks, and the whole header commits or nothing does.
    static func applyBalancesOnCommit(engine: ApexKitDatabaseEngine, parentSchema: CollectionSchema, parentId: String) throws {
        for agg in parentSchema.aggregates {
            guard let childAppend = engine.getCollection(agg.target)?.schema?.append,
                  let rule = childAppend.balance, rule.applyOnCommit else { continue }
            let children = engine.queryRecords(agg.target, filters: [QueryFilter(field: agg.foreignField, value: parentId)], limit: 1000)
            for child in children {
                guard let key = child.data[childAppend.mergeKey]?.contentOrNull,
                      let delta = child.data[childAppend.quantityField]?.doubleOrNull, delta > 0 else { continue }
                guard let target = engine.queryRecords(rule.collection, filters: [QueryFilter(field: rule.matchField, value: key)], limit: 1).first else {
                    throw EngineError.validation("No '\(rule.collection)' record matches \(rule.matchField)='\(key)'")
                }
                let current = target.data[rule.valueField]?.doubleOrNull ?? 0
                let next = rule.mode.lowercased() == "increment" ? current + delta : current - delta
                if let lower = rule.min, next < lower {
                    throw EngineError.validation(balanceMessage(rule: rule, available: current - lower, key: key))
                }
                if let upper = rule.max, next > upper {
                    throw EngineError.validation(balanceMessage(rule: rule, available: upper - current, key: key))
                }
                let value: JsonValue = next == next.rounded() ? .int(Int64(next)) : .double(next)
                _ = try engine.updateRecord(rule.collection, target.id, data: .object([(rule.valueField, value)]))
            }
        }
    }

    // MARK: - lookup and delete guards

    public static func lookup(
        engine: ApexKitDatabaseEngine,
        collection: String,
        value: String,
        fieldOverride: String? = nil
    ) -> JsonValue? {
        guard let col = engine.getCollection(collection) else { return nil }
        let rule = col.schema?.lookup
        let needle = value.trimmingCharacters(in: .whitespaces)
        guard !needle.isEmpty else { return nil }
        var candidates: [String] = []
        for candidate in [fieldOverride, rule?.field, rule?.secondaryField].compactMap({ $0 }) where !candidates.contains(candidate) {
            candidates.append(candidate)
        }
        guard !candidates.isEmpty else { return nil }
        for field in candidates {
            let exact = engine.queryRecords(collection, filters: [QueryFilter(field: field, value: needle)], limit: 1).first
                ?? engine.queryRecords(collection, filters: [QueryFilter(field: field, value: needle.uppercased())], limit: 1).first
                ?? legacyNumericMatch(engine: engine, collection: collection, field: field, needle: needle)
            guard let exact else { continue }
            var pairs = exact.data.objectPairs ?? []
            pairs.append(("id", .string(exact.id)))
            pairs.append(("matched_field", .string(field)))
            return .object(pairs)
        }
        return nil
    }

    static func legacyNumericMatch(engine: ApexKitDatabaseEngine, collection: String, field: String, needle: String) -> Record? {
        guard !needle.isEmpty, needle.allSatisfy({ $0.isNumber }) else { return nil }
        return engine.queryRecords(collection, filters: [QueryFilter(field: field, op: "TEXT=", value: needle)], limit: 1).first
    }

    public static func deleteRefusal(engine: ApexKitDatabaseEngine, collection: String, id: String) -> String? {
        guard let col = engine.getCollection(collection) else { return nil }
        guard let record = engine.queryRecords(collection, filters: [QueryFilter(field: "id", value: id)], limit: 1).first?.data else { return nil }
        for rule in col.schema?.references ?? [] where rule.restrictDelete {
            guard let value = record[rule.match]?.contentOrNull ?? Optional(id), !value.isEmpty else { continue }
            let used = engine.countRecords(rule.collection, filters: [QueryFilter(field: rule.field, value: value)])
            if used > 0 {
                return rule.message ?? "Still used by \(used) row\(used == 1 ? "" : "s") in \(rule.collection)"
            }
        }
        return nil
    }

    // MARK: - transfer packing

    public static func pack(
        engine: ApexKitDatabaseEngine,
        collection: String,
        id: String,
        chunkBytes: Int? = nil
    ) throws -> Packed {
        guard let col = engine.getCollection(collection) else {
            throw EngineError.validation("Collection '\(collection)' not found")
        }
        guard let view = col.schema?.canonical else {
            throw EngineError.validation("Collection '\(collection)' declares no canonical view")
        }
        guard let header = engine.queryRecords(collection, filters: [QueryFilter(field: "id", value: id)], limit: 1).first else {
            throw EngineError.validation("Record '\(id)' not found")
        }

        let payload = try canonicalPayload(
            engine: engine,
            schema: col.schema ?? CollectionSchema(),
            view: view,
            headerId: header.id,
            headerData: header.data
        )
        let checksum = sha256(payload)
        let encoded = Base45.encode(Array(payload.utf8))
        let size = min(max(chunkBytes ?? view.chunkBytes, 50), 2000)
        let parts = encoded.isEmpty ? [""] : chunked(encoded, size: size)
        let chunks = parts.enumerated().map { "\($0.offset + 1)\(separator)\(parts.count)\(separator)\($0.element)" }

        if !view.store.isEmpty {
            var patch: [(String, JsonValue)] = []
            for (key, field) in view.store {
                switch key {
                case "payload": patch.append((field, .string(payload)))
                case "checksum": patch.append((field, .string(checksum)))
                case "chunks": patch.append((field, .string(JsonValue.array(chunks.map { .string($0) }).serialized)))
                case "chunk_bytes": patch.append((field, .int(Int64(size))))
                case "chunk_count": patch.append((field, .int(Int64(chunks.count))))
                default: break
                }
            }
            if !patch.isEmpty {
                _ = try engine.updateRecord(collection, header.id, data: .object(patch))
            }
        }
        return Packed(headerId: header.id, payload: payload, checksum: checksum, chunks: chunks, chunkBytes: size)
    }

    public static func canonicalPayload(
        engine: ApexKitDatabaseEngine,
        schema: CollectionSchema,
        view: CanonicalView,
        headerId: String,
        headerData: JsonValue
    ) throws -> String {
        var pairs: [(String, JsonValue)] = []
        for field in view.fields {
            pairs.append((field, field == "id" ? .string(headerId) : (headerData[field] ?? .null)))
        }
        if let child = view.child {
            guard let foreign = view.childForeignField else {
                throw EngineError.validation("A canonical view with a child must declare child_foreign_field")
            }
            let rows = engine.queryRecords(childCollection(schema: schema, view: view), filters: [QueryFilter(field: foreign, value: headerId)], limit: 1000)
                .sorted { ($0.created, $0.id) < ($1.created, $1.id) }
            let items: [JsonValue] = rows.map { row in
                .object(view.childFields.map { ($0, row.data[$0] ?? .null) })
            }
            pairs.append((child, .array(items)))
        }
        return JsonValue.object(pairs).serialized
    }

    public static func append(chunks: [String], chunk: String) -> Appended {
        guard let parsed = parseChunk(chunk) else {
            return Appended(accepted: false, corrupt: true, chunks: chunks, reason: "This code is not a transfer chunk")
        }
        guard (try? Base45.decode(parsed.text)) != nil else {
            return Appended(accepted: false, corrupt: true, chunks: chunks, reason: "This chunk is corrupted — scan it again")
        }
        if chunks.contains(where: { parseChunk($0)?.index == parsed.index }) {
            return Appended(accepted: false, corrupt: false, chunks: chunks, reason: "Chunk \(parsed.index) already scanned — ignored")
        }
        return Appended(accepted: true, corrupt: false, chunks: chunks + [chunk], reason: nil)
    }

    public static func unpack(chunks: [String], expectedChecksum: String?) -> Unpacked {
        guard !chunks.isEmpty else {
            return Unpacked(ok: false, payload: nil, checksumOk: false, missing: [], reason: "No chunks scanned yet")
        }
        let parsed = chunks.compactMap { parseChunk($0) }
        guard parsed.count == chunks.count else {
            return Unpacked(ok: false, payload: nil, checksumOk: false, missing: [], reason: "A chunk is corrupted — scan it again")
        }
        let total = parsed[0].total
        guard parsed.allSatisfy({ $0.total == total }) else {
            return Unpacked(ok: false, payload: nil, checksumOk: false, missing: [], reason: "Chunks come from different transfers")
        }
        let byIndex = Dictionary(parsed.map { ($0.index, $0.text) }, uniquingKeysWith: { a, _ in a })
        let missing = (1...total).filter { byIndex[$0] == nil }
        guard missing.isEmpty else {
            return Unpacked(ok: false, payload: nil, checksumOk: false, missing: missing, reason: "Missing chunk \(missing.map(String.init).joined(separator: ", "))")
        }
        let joined = (1...total).map { byIndex[$0] ?? "" }.joined()
        guard let bytes = try? Base45.decode(joined), let payload = String(bytes: bytes, encoding: .utf8) else {
            return Unpacked(ok: false, payload: nil, checksumOk: false, missing: [], reason: "The transfer could not be decoded")
        }
        let checksumOk = (expectedChecksum ?? "").isEmpty || sha256(payload).lowercased() == expectedChecksum!.lowercased()
        guard checksumOk else {
            return Unpacked(ok: false, payload: nil, checksumOk: false, missing: [], reason: "Checksum mismatch — ask for a fresh code")
        }
        return Unpacked(ok: true, payload: payload, checksumOk: true, missing: [], reason: nil)
    }

    static func parseChunk(_ chunk: String) -> (index: Int, total: Int, text: String)? {
        let parts = chunk.split(separator: separator, maxSplits: 2, omittingEmptySubsequences: false)
        guard parts.count == 3, let index = Int(parts[0]), let total = Int(parts[1]) else { return nil }
        let text = String(parts[2])
        guard index >= 1, total >= 1, index <= total, !text.isEmpty else { return nil }
        return (index, total, text)
    }

    // MARK: - expressions

    public static func evaluate(_ expr: String, rows: [JsonValue]) throws -> Double {
        let cleaned = expr.replacingOccurrences(of: " ", with: "")
        if cleaned.lowercased() == "count()" { return Double(rows.count) }
        if cleaned.lowercased().hasPrefix("round2(") && cleaned.hasSuffix(")") {
            return round2(try evaluate(String(cleaned.dropFirst(7).dropLast()), rows: rows))
        }
        if cleaned.lowercased().hasPrefix("sum(") && cleaned.hasSuffix(")") {
            let inner = String(cleaned.dropFirst(4).dropLast())
            if inner.contains("*") {
                let parts = inner.split(separator: "*", maxSplits: 1, omittingEmptySubsequences: false)
                return rows.reduce(0) { $0 + number($1, String(parts[0])) * number($1, String(parts[1])) }
            }
            return rows.reduce(0) { $0 + number($1, inner) }
        }
        throw EngineError.validation("Unsupported aggregate expression: \(expr)")
    }

    static func evaluateRow(_ expr: String, row: [String: JsonValue]) -> JsonValue {
        let cleaned = expr.replacingOccurrences(of: " ", with: "")
        if cleaned.lowercased().hasPrefix("round2(") && cleaned.hasSuffix(")") {
            let inner = String(cleaned.dropFirst(7).dropLast())
            return .string(money(round2(rowProduct(inner, row: row))))
        }
        let value = rowProduct(cleaned, row: row)
        return value == value.rounded() ? .int(Int64(value)) : .double(value)
    }

    static func rowProduct(_ expr: String, row: [String: JsonValue]) -> Double {
        if expr.contains("*") {
            let parts = expr.split(separator: "*", maxSplits: 1, omittingEmptySubsequences: false)
            return number(.object(row.map { ($0.key, $0.value) }), String(parts[0]))
                * number(.object(row.map { ($0.key, $0.value) }), String(parts[1]))
        }
        return number(.object(row.map { ($0.key, $0.value) }), expr)
    }

    static func number(_ row: JsonValue, _ field: String) -> Double {
        guard let value = row[field] else { return 0 }
        if let d = value.doubleOrNull { return d }
        return Double(value.contentOrNull ?? "") ?? 0
    }

    static func round2(_ value: Double) -> Double {
        (value * 100).rounded(.toNearestOrAwayFromZero) / 100
    }

    public static func money(_ value: Double) -> String {
        String(format: "%.2f", round2(value))
    }

    static func trim(_ value: Double) -> String {
        value == value.rounded() ? String(Int64(value)) : money(value)
    }

    /// `records.data` as plain JSON scalars, the shape the write results return.
    static func scalars(_ dict: [String: JsonValue]) -> [String: JsonValue] {
        var out: [String: JsonValue] = [:]
        for (key, value) in dict {
            switch value {
            case .string, .bool, .int, .double, .null:
                out[key] = value
            default:
                out[key] = .string(value.serialized)
            }
        }
        return out
    }

    static func sha256(_ text: String) -> String {
        WorkspaceCipher.sha256Hex(Data(text.utf8))
    }

    static func chunked(_ text: String, size: Int) -> [String] {
        guard size > 0, !text.isEmpty else { return [text] }
        var out: [String] = []
        var current = ""
        for character in text {
            current.append(character)
            if current.count == size {
                out.append(current)
                current = ""
            }
        }
        if !current.isEmpty { out.append(current) }
        return out
    }
}
