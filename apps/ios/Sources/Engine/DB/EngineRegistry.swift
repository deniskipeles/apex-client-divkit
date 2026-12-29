import Foundation

/// Database op outcome. Mirrors `engine.db.OpResult`.
public enum OpResult: Sendable {
    case rows([[String: JsonValue]])
    case row([String: JsonValue]?)
    case scalar(JsonValue)
    case rowId(String)
    case count(Int64)
    case schemaImported(Int)
    case empty

    /// The case and its size, for the host's log: a seed query that answers the wrong shape is
    /// otherwise indistinguishable from one that never ran.
    var shape: String {
        switch self {
        case let .rows(rows): return "rows(\(rows.count))"
        case let .row(row): return "row(\(row?.keys.count ?? 0))"
        case let .scalar(value): return "scalar(\(value.serialized.prefix(40)))"
        case .rowId: return "rowId"
        case let .count(count): return "count(\(count))"
        case let .schemaImported(count): return "schema(\(count))"
        case .empty: return "empty"
        }
    }
}

/// Routes `local-db://op/<name>` operations to the ApexKit engine. Mirrors
/// `engine.db.EngineRegistry`.
public final class EngineRegistry {
    public static let hardMaxLimit: Int64 = 500
    public static let maxPayloadBytes = 128 * 1024

    private let clock: () -> Int64

    public init(clock: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }) {
        self.clock = clock
    }

    public func execute(
        opName: String,
        db: WorkspaceDatabase,
        workspaceId: String,
        payload: JsonValue
    ) throws -> OpResult {
        let payloadBytes = payload.serialized.utf8.count
        if payloadBytes > EngineRegistry.maxPayloadBytes {
            throw EngineError.accessDenied("Payload exceeds limit of \(EngineRegistry.maxPayloadBytes) bytes")
        }

        let apexEngine = ApexKitDatabaseEngine(driver: db.driver)
        let started = clock()

        do {
            let result = try dispatch(opName: opName, apexEngine: apexEngine, db: db, payload: payload)
            db.queries.insertOpLog(
                ts: clock(),
                op: opName,
                durationMs: clock() - started,
                rowcount: rowcount(result),
                error: nil
            )
            return result
        } catch {
            db.queries.insertOpLog(
                ts: clock(),
                op: opName,
                durationMs: clock() - started,
                rowcount: nil,
                error: "\(error)"
            )
            throw error
        }
    }

    private func rowcount(_ result: OpResult) -> Int64? {
        switch result {
        case let .rows(rows): return Int64(rows.count)
        case let .count(n): return n
        case .rowId: return 1
        default: return nil
        }
    }

    private func dispatch(opName: String, apexEngine: ApexKitDatabaseEngine, db: WorkspaceDatabase, payload: JsonValue) throws -> OpResult {
        switch opName {
        case "db.import_schema", "schema.import":
            let schemaObj = payload["schema"] ?? payload
            let count = try apexEngine.importTenantSchemaJson(schemaObj.serialized)
            return .schemaImported(count)

        case "db.list_collections", "schema.collections":
            let rows = apexEngine.listCollections().map { col -> [String: JsonValue] in
                ["id": .int(col.id), "name": .string(col.name), "index": .string(col.index ?? "")]
            }
            return .rows(rows)

        case "db.insert", "records.create":
            let col = try require(payload["collection"]?.stringOrNull ?? payload["table"]?.stringOrNull, "Missing 'collection' parameter")
            let data = try require(payload["data"] ?? payload["values"], "Missing 'data' or 'values' object")
            let user = Claims(
                uid: payload["auth_uid"]?.longOrNull ?? 0,
                role: payload["auth_role"]?.stringOrNull ?? "public"
            )
            let newId = try apexEngine.insertRecord(col, data: data, user: user)

            let enqueueSync = payload["enqueue_sync"]?.boolOrNull ?? false
            if enqueueSync {
                let clientUuid = payload["client_uuid"]?.stringOrNull ?? UUID().uuidString
                db.driver.executeUpdate(
                    identifier: nil,
                    sql: "INSERT OR IGNORE INTO pending_sync (client_uuid, op, payload, created_at) VALUES (?, ?, ?, ?)",
                    parameters: 4
                ) { st in
                    st.bindString(index: 0, string: clientUuid)
                    st.bindString(index: 1, string: opName)
                    st.bindString(index: 2, string: payload.serialized)
                    st.bindLong(index: 3, long: self.clock())
                }
            }
            return .rowId(newId)

        case "db.update", "records.update":
            let col = try require(payload["collection"]?.stringOrNull ?? payload["table"]?.stringOrNull, "Missing 'collection' parameter")
            let recordId = try require(payload["id"]?.contentOrNull ?? payload["record_id"]?.contentOrNull, "Missing 'id' parameter for update operation")
            let data = try require(payload["data"] ?? payload["values"], "Missing 'data' or 'values' object")
            let user = Claims(
                uid: payload["auth_uid"]?.longOrNull ?? 0,
                role: payload["auth_role"]?.stringOrNull ?? "public"
            )
            return .rowId(try apexEngine.updateRecord(col, recordId, data: data, user: user))

        case "db.upsert", "records.upsert":
            let col = try require(payload["collection"]?.stringOrNull ?? payload["table"]?.stringOrNull, "Missing 'collection' parameter")
            let data = try require(payload["data"] ?? payload["values"], "Missing 'data' parameter")
            let result = try SchemaOps.upsert(engine: apexEngine, collection: col, data: data, id: payload["id"]?.contentOrNull)
            var row = result.row
            if !result.errors.isEmpty {
                row["errors_json"] = .string(JsonValue.object(result.errors.map { ($0.0, .string($0.1)) }).serialized)
                row["error_count"] = .int(Int64(result.errors.count))
            }
            row["id"] = .string(result.id)
            row["ok"] = .bool(result.errors.isEmpty)
            if apexEngine.getCollection(col)?.schema?.aggregates.isEmpty == false {
                for (key, value) in (try? SchemaOps.recompute(engine: apexEngine, collection: col, id: result.id)) ?? [:] {
                    row[key] = value
                }
            }
            return .row(row)

        case "db.append_child":
            let col = try require(payload["collection"]?.stringOrNull, "Missing 'collection' parameter")
            let parentId = try require(payload["parent_id"]?.contentOrNull, "Missing 'parent_id' parameter")
            let data = try require(payload["data"] ?? payload["values"], "Missing 'data' parameter")
            let write = try SchemaOps.appendChild(engine: apexEngine, collection: col, parentId: parentId, data: data)
            var row = childWriteRow(write)
            row["child_id"] = .string(write.childId)
            return .row(row)

        case "db.set_child_qty":
            let col = try require(payload["collection"]?.stringOrNull, "Missing 'collection' parameter")
            let childId = try require(payload["id"]?.contentOrNull, "Missing 'id' parameter")
            let quantity = try require(payload["quantity"]?.intOrNull, "Missing 'quantity' parameter")
            let write = try SchemaOps.setChildQuantity(engine: apexEngine, collection: col, childId: childId, quantity: Int(quantity))
            var row = childWriteRow(write)
            row["child_id"] = .string(childId)
            row["undo_json"] = .string(write.removedJson)
            return .row(row)

        case "db.remove_child":
            let col = try require(payload["collection"]?.stringOrNull, "Missing 'collection' parameter")
            let write: SchemaOps.ChildWrite
            if let childId = payload["id"]?.contentOrNull ?? payload["child_id"]?.contentOrNull, !childId.isEmpty {
                write = try SchemaOps.removeChild(engine: apexEngine, collection: col, childId: childId)
            } else {
                let parentId = try require(payload["parent_id"]?.contentOrNull, "Missing 'id' or 'parent_id' parameter")
                let data = try require(payload["data"] ?? payload["values"], "Missing 'data' parameter")
                write = try SchemaOps.removeChildByKey(engine: apexEngine, collection: col, parentId: parentId, data: data)
            }
            var row = childWriteRow(write)
            row["undo_json"] = .string(write.removedJson)
            return .row(row)

        case "db.commit":
            let col = try require(payload["collection"]?.stringOrNull ?? payload["table"]?.stringOrNull, "Missing 'collection' parameter")
            let recordId = try require(payload["id"]?.contentOrNull ?? payload["record_id"]?.contentOrNull, "Missing 'id' parameter")
            return .row(try SchemaOps.commit(engine: apexEngine, collection: col, id: recordId))

        case "lookup.resolve", "records.resolve":
            let col = try require(payload["collection"]?.stringOrNull, "Missing 'collection' parameter")
            let value = try require(payload["value"]?.contentOrNull ?? payload["raw"]?.contentOrNull, "Missing 'value' parameter")
            guard let hit = SchemaOps.lookup(engine: apexEngine, collection: col, value: value, fieldOverride: payload["field"]?.stringOrNull) else {
                return .row(["ok": .bool(false), "value": .string(value), "reason": .string("No record matches \(value)")])
            }
            var row = flattenRecordRow(hit.asDictionary)
            row["ok"] = .bool(true)
            row["value"] = .string(value)
            row["record_json"] = .string(hit.serialized)
            return .row(row)

        case "doc.pack", "doc.chunk":
            let col = try require(payload["collection"]?.stringOrNull, "Missing 'collection' parameter")
            let recordId = try require(payload["id"]?.contentOrNull ?? payload["record_id"]?.contentOrNull, "Missing 'id' parameter")
            let packed = try SchemaOps.pack(
                engine: apexEngine,
                collection: col,
                id: recordId,
                chunkBytes: payload["chunk_bytes"]?.intOrNull.map { Int($0) }
            )
            return .row([
                "id": .string(packed.headerId),
                "payload_json": .string(packed.payload),
                "checksum": .string(packed.checksum),
                "chunks_json": .string(JsonValue.array(packed.chunks.map { .string($0) }).serialized),
                "chunk_count": .int(Int64(packed.chunks.count)),
                "chunk_bytes": .int(Int64(packed.chunkBytes))
            ])

        case "doc.append":
            let chunks = (payload["chunks"]?.arrayValue ?? []).compactMap { $0.contentOrNull }
            let chunk = try require(payload["chunk"]?.contentOrNull, "Missing 'chunk' parameter")
            let appended = SchemaOps.append(chunks: chunks, chunk: chunk)
            var row: [String: JsonValue] = [
                "accepted": .bool(appended.accepted),
                "corrupt": .bool(appended.corrupt),
                "chunks_json": .string(JsonValue.array(appended.chunks.map { .string($0) }).serialized),
                "chunk_count": .int(Int64(appended.chunks.count))
            ]
            if let reason = appended.reason { row["reason"] = .string(reason) }
            return .row(row)

        case "doc.unpack", "doc.assemble":
            let chunks = (payload["chunks"]?.arrayValue ?? []).compactMap { $0.contentOrNull }
            let unpacked = SchemaOps.unpack(chunks: chunks, expectedChecksum: payload["checksum"]?.contentOrNull)
            var row: [String: JsonValue] = [
                "ok": .bool(unpacked.ok),
                "checksum_ok": .bool(unpacked.checksumOk),
                "missing": .array(unpacked.missing.map { .int(Int64($0)) })
            ]
            if let payloadText = unpacked.payload { row["payload_json"] = .string(payloadText) }
            if let reason = unpacked.reason { row["reason"] = .string(reason) }
            return .row(row)

        case "db.query", "records.query":
            // v2 documents (alias-map select, orderBy array, queries/@values/unionAll) are
            // detected by presence and compiled to one statement; v1 is never migrated.
            if QueryV2.isV2(payload) {
                return try QueryV2.execute(payload, driver: db.driver, engine: apexEngine)
            }
            let colName = try require(payload["from"]?.stringOrNull ?? payload["collection"]?.stringOrNull ?? payload["table"]?.stringOrNull, "Missing 'from' or 'collection' parameter")
            let colId = apexEngine.getCollection(colName)?.id

            let select: [SelectField] = (payload["select"]?.arrayValue ?? []).compactMap { el in
                switch el {
                case let .string(s): return .simple(s)
                case let .object(pairs):
                    let dict = Dictionary(pairs, uniquingKeysWith: { a, _ in a })
                    return .complex(
                        field: dict["field"]?.stringOrNull,
                        expr: dict["expr"]?.stringOrNull,
                        fn: dict["fn"]?.stringOrNull,
                        alias: dict["as"]?.stringOrNull
                    )
                default: return nil
                }
            }

            let limit = payload["limit"]?.longOrNull ?? 100
            let offset = payload["offset"]?.longOrNull ?? 0
            let query = ApexQuery(
                from: colName,
                select: select,
                where: payload["where"] ?? payload["filter"],
                sort: payload["sort"]?.stringOrNull ?? payload["order_by"]?.stringOrNull,
                limit: limit,
                offset: offset
            )
            let resultArray = QueryEngine.execute(db.driver, query, collectionId: colId)
            let rows: [[String: JsonValue]] = (resultArray.arrayValue ?? []).map { el in
                flattenRecordRow(el.asDictionary)
            }
            return .rows(rows)

        case "db.query_one", "records.get":
            let col = try require(payload["collection"]?.stringOrNull ?? payload["table"]?.stringOrNull, "Missing 'collection' parameter")
            let filters = parseFilters(payload["where"]?.arrayValue)
            let user = Claims(
                uid: payload["auth_uid"]?.longOrNull ?? 0,
                role: payload["auth_role"]?.stringOrNull ?? "public"
            )
            let records = apexEngine.queryRecords(col, filters: filters, limit: 1, user: user)
            guard let first = records.first else { return .row(nil) }
            var map = first.data.asDictionary.mapValues { v in
                v.contentOrNull.map { JsonValue.string($0) } ?? .string(v.serialized)
            }
            map["id"] = .string(first.id)
            // A card that opens a receipt reads its lines from this row, so the canonical child
            // projection rides along with the read exactly as it does with a write.
            return .row(SchemaOps.project(engine: apexEngine, collection: col, rowId: first.id, base: map))

        case "db.count", "records.count":
            let col = try require(payload["collection"]?.stringOrNull ?? payload["table"]?.stringOrNull, "Missing 'collection' parameter")
            let filters = parseFilters(payload["where"]?.arrayValue)
            let user = Claims(
                uid: payload["auth_uid"]?.longOrNull ?? 0,
                role: payload["auth_role"]?.stringOrNull ?? "public"
            )
            return .count(apexEngine.countRecords(col, filters: filters, user: user))

        case "db.delete", "records.delete":
            let col = try require(payload["collection"]?.stringOrNull ?? payload["table"]?.stringOrNull, "Missing 'collection' parameter")
            let recordId = try require(payload["id"]?.contentOrNull ?? payload["record_id"]?.contentOrNull, "Missing 'id' parameter for delete operation")
            let user = Claims(
                uid: payload["auth_uid"]?.longOrNull ?? 0,
                role: payload["auth_role"]?.stringOrNull ?? "public"
            )
            if let refusal = SchemaOps.deleteRefusal(engine: apexEngine, collection: col, id: recordId) {
                throw EngineError.validation(refusal)
            }
            let deleted = try apexEngine.deleteRecord(col, recordId: recordId, user: user)
            return .count(deleted ? 1 : 0)

        default:
            throw EngineError.accessDenied("Unknown operation: \(opName)")
        }
    }

    /// A child write's result: the stored row, the parent's fresh roll-up and the parent id.
    private func childWriteRow(_ write: SchemaOps.ChildWrite) -> [String: JsonValue] {
        var row = flattenRecordRow(write.child.asDictionary)
        for (key, value) in write.parent { row[key] = value }
        row["parent_id"] = .string(write.parentId)
        return row
    }

    private func require<T>(_ value: T?, _ message: String) throws -> T {
        guard let value else { throw EngineError.validation(message) }
        return value
    }

    /// `db.query` projects the record store's `data` blob as one nested column, so a flat row
    /// would leave `@{item.item_name}` empty while `@{item.id}` still resolves. Merge the `data`
    /// object up into the row so json_list bindings can address the stored fields directly.
    private func flattenRecordRow(_ obj: [String: JsonValue]) -> [String: JsonValue] {
        var out: [String: JsonValue] = [:]
        for (key, value) in obj {
            if key == "data", case let .object(pairs) = value {
                for (field, fieldValue) in pairs {
                    out[field] = .string(fieldValue.contentOrNull ?? fieldValue.serialized)
                }
            } else {
                out[key] = .string(value.contentOrNull ?? value.serialized)
            }
        }
        return out
    }

    private func parseFilters(_ array: [JsonValue]?) -> [QueryFilter] {
        guard let array, !array.isEmpty else { return [] }
        return array.compactMap { el -> QueryFilter? in
            guard case let .object(pairs) = el else { return nil }
            let dict = Dictionary(pairs, uniquingKeysWith: { a, _ in a })
            guard let field = dict["field"]?.stringOrNull ?? dict["column"]?.stringOrNull else { return nil }
            let op = dict["op"]?.stringOrNull ?? "="
            let value = dict["value"]?.contentOrNull ?? dict["value"]?.serialized ?? ""
            return QueryFilter(field: field, op: op, value: value)
        }
    }
}
