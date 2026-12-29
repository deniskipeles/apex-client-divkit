import XCTest
@testable import Engine

/// The schema-interpreting ops the owner/kiosk cards drive: roll-ups, child lists, commit,
/// lookups and transfer packing. The rules below are the shapes the shipped bundles declare
/// (`orders.aggregates`, `order_lines.append`, `orders.canonical`, `inventory.lookup`).
final class SchemaOpsTests: XCTestCase {

    private let workspace = "owner_pos"

    private func manager() -> WorkspaceManager {
        WorkspaceManager(rootDir: NSTemporaryDirectory(), useMemory: true)
    }

    private func policies() -> JsonValue {
        .object([
            ("read", .string("public")), ("create", .string("public")),
            ("update", .string("public")), ("delete", .string("public"))
        ])
    }

    private func field(_ type: String, required: Bool = false, uid: String) -> JsonValue {
        .object([("type", .string(type)), ("required", .bool(required)), ("uid", .string(uid))])
    }

    private func schema() -> JsonValue {
        let inventory = JsonValue.object([
            ("id", .int(1)),
            ("name", .string("inventory")),
            ("schema", .object([
                ("fields", .object([
                    ("sku", field("string", required: true, uid: "inventory_sku")),
                    ("item_name", field("string", uid: "inventory_item_name")),
                    ("barcode", field("string", uid: "inventory_barcode")),
                    ("stock", field("number", uid: "inventory_stock"))
                ])),
                ("policies", policies()),
                ("lookup", .object([("field", .string("barcode")), ("secondary_field", .string("sku"))]))
            ]))
        ])
        let orders = JsonValue.object([
            ("id", .int(2)),
            ("name", .string("orders")),
            ("schema", .object([
                ("fields", .object([
                    ("status", field("string", uid: "orders_status")),
                    ("total", field("number", uid: "orders_total")),
                    ("item_count", field("number", uid: "orders_item_count")),
                    ("payment_method", field("string", uid: "orders_payment"))
                ])),
                ("policies", policies()),
                ("aggregates", .array([
                    .object([
                        ("target", .string("order_lines")),
                        ("foreign_field", .string("order_id")),
                        ("outputs", .object([
                            ("item_count", .string("sum(quantity)")),
                            ("line_count", .string("count()")),
                            ("total", .string("round2(sum(unit_price * quantity))"))
                        ])),
                        ("require_non_empty", .bool(true)),
                        ("commit_status", .string("submitted")),
                        ("editable_status", .array([.string("draft")]))
                    ])
                ])),
                ("canonical", .object([
                    ("fields", .array([.string("id"), .string("status"), .string("total"), .string("payment_method")])),
                    ("child", .string("lines")),
                    ("child_foreign_field", .string("order_id")),
                    ("child_fields", .array([.string("sku"), .string("item_name"), .string("unit_price"), .string("quantity")])),
                    ("child_computed", .object([("line_total_display", .string("round2(unit_price * quantity)"))])),
                    ("child_json_key", .string("lines_json")),
                    ("child_count_key", .string("lines_count")),
                    ("chunk_bytes", .int(120))
                ]))
            ]))
        ])
        let lines = JsonValue.object([
            ("id", .int(3)),
            ("name", .string("order_lines")),
            ("schema", .object([
                ("fields", .object([
                    ("order_id", field("string", required: true, uid: "lines_order")),
                    ("sku", field("string", uid: "lines_sku")),
                    ("item_name", field("string", uid: "lines_name")),
                    ("unit_price", field("number", uid: "lines_price")),
                    ("quantity", field("number", uid: "lines_qty"))
                ])),
                ("policies", policies()),
                ("append", .object([
                    ("parent", .string("orders")),
                    ("parent_field", .string("order_id")),
                    ("merge_key", .string("sku")),
                    ("quantity_field", .string("quantity")),
                    ("balance", .object([
                        ("collection", .string("inventory")),
                        ("match_field", .string("sku")),
                        ("value_field", .string("stock")),
                        ("min", .int(0)),
                        ("mode", .string("decrement")),
                        ("enforce_on_write", .bool(true)),
                        ("apply_on_commit", .bool(true)),
                        ("message", .string("Only {available} left — quantity unchanged"))
                    ]))
                ]))
            ]))
        ])
        return .object([("schema", .object([("collections", .array([inventory, orders, lines]))]))])
    }

    private func run(_ op: String, _ payload: [String: JsonValue], db: WorkspaceDatabase, registry: EngineRegistry) throws -> OpResult {
        try registry.execute(opName: op, db: db, workspaceId: workspace, payload: .object(payload.map { ($0.key, $0.value) }))
    }

    private func seeded(registry: EngineRegistry, db: WorkspaceDatabase) throws -> String {
        _ = try run("db.import_schema", ["schema": schema()["schema"]!], db: db, registry: registry)
        _ = try run("db.insert", [
            "collection": .string("inventory"),
            "data": .object([
                ("id", .string("inv_toast")),
                ("sku", .string("TOAST")),
                ("item_name", .string("Toast")),
                ("barcode", .string("6001")),
                ("stock", .int(8))
            ])
        ], db: db, registry: registry)
        let created = try run("db.insert", [
            "collection": .string("orders"),
            "data": .object([("id", .string("ord_1")), ("status", .string("draft")), ("payment_method", .string("mpesa"))])
        ], db: db, registry: registry)
        guard case let .rowId(id) = created else {
            XCTFail("expected rowId, got \(created)")
            return ""
        }
        return id
    }

    func testAppendingChildrenMergesAndRollsUp() throws {
        let registry = EngineRegistry(clock: { 1_700_000_000_000 })
        try manager().useDatabase(workspace) { db in
            let orderId = try seeded(registry: registry, db: db)

            let first = try run("db.append_child", [
                "collection": .string("order_lines"),
                "parent_id": .string(orderId),
                "data": .object([
                    ("sku", .string("TOAST")),
                    ("item_name", .string("Toast")),
                    ("unit_price", .double(2.50)),
                    ("quantity", .int(2))
                ])
            ], db: db, registry: registry)
            guard case let .row(row) = first, let row else { return XCTFail("expected a row") }
            XCTAssertEqual(row["item_count"]?.doubleOrNull, 2)
            XCTAssertEqual(row["total"]?.doubleOrNull, 5)

            // The same sku merges into the existing line rather than adding a second one.
            let second = try run("db.append_child", [
                "collection": .string("order_lines"),
                "parent_id": .string(orderId),
                "data": .object([
                    ("sku", .string("TOAST")),
                    ("item_name", .string("Toast")),
                    ("unit_price", .double(2.50)),
                    ("quantity", .int(1))
                ])
            ], db: db, registry: registry)
            guard case let .row(merged) = second, let merged else { return XCTFail("expected a row") }
            XCTAssertEqual(merged["item_count"]?.doubleOrNull, 3)
            XCTAssertEqual(merged["total"]?.doubleOrNull, 7.5)
            XCTAssertEqual(merged["line_count"]?.doubleOrNull, 1)

            let lines = merged["lines_json"]?.stringOrNull.flatMap { JsonValue.parse($0) }
            XCTAssertEqual(lines?.arrayValue?.count, 1)
            XCTAssertEqual(lines?.arrayValue?.first?["line_total_display"]?.stringOrNull, "7.50")
        }
    }

    func testCommitWritesTheRollUpAndTheStatusAndTakesTheStock() throws {
        let registry = EngineRegistry(clock: { 1_700_000_000_000 })
        try manager().useDatabase(workspace) { db in
            let orderId = try seeded(registry: registry, db: db)
            _ = try run("db.append_child", [
                "collection": .string("order_lines"),
                "parent_id": .string(orderId),
                "data": .object([
                    ("sku", .string("TOAST")),
                    ("item_name", .string("Toast")),
                    ("unit_price", .double(2.00)),
                    ("quantity", .int(3))
                ])
            ], db: db, registry: registry)

            let committed = try run("db.commit", ["collection": .string("orders"), "id": .string(orderId)], db: db, registry: registry)
            guard case let .row(row) = committed, let row else { return XCTFail("expected a row") }
            XCTAssertEqual(row["status"]?.stringOrNull, "submitted")
            XCTAssertEqual(row["total"]?.doubleOrNull, 6)

            let stock = try run("db.query_one", [
                "collection": .string("inventory"),
                "where": .array([.object([("field", .string("sku")), ("value", .string("TOAST"))])])
            ], db: db, registry: registry)
            guard case let .row(inventory) = stock, let inventory else { return XCTFail("expected inventory") }
            XCTAssertEqual(inventory["stock"]?.stringOrNull, "5")
        }
    }

    func testACommittedOrderRefusesAnotherChild() throws {
        let registry = EngineRegistry(clock: { 1_700_000_000_000 })
        try manager().useDatabase(workspace) { db in
            let orderId = try seeded(registry: registry, db: db)
            _ = try run("db.append_child", [
                "collection": .string("order_lines"),
                "parent_id": .string(orderId),
                "data": .object([("sku", .string("TOAST")), ("unit_price", .double(2.0)), ("quantity", .int(1))])
            ], db: db, registry: registry)
            _ = try run("db.commit", ["collection": .string("orders"), "id": .string(orderId)], db: db, registry: registry)

            XCTAssertThrowsError(try run("db.append_child", [
                "collection": .string("order_lines"),
                "parent_id": .string(orderId),
                "data": .object([("sku", .string("TOAST")), ("unit_price", .double(2.0)), ("quantity", .int(1))])
            ], db: db, registry: registry)) { error in
                XCTAssertTrue("\(error)".contains("can no longer change"), "\(error)")
            }
        }
    }

    func testPackAndUnpackRoundTripAndARepeatedChunkIsIgnored() throws {
        let registry = EngineRegistry(clock: { 1_700_000_000_000 })
        try manager().useDatabase(workspace) { db in
            let orderId = try seeded(registry: registry, db: db)
            for index in 0..<4 {
                _ = try run("db.append_child", [
                    "collection": .string("order_lines"),
                    "parent_id": .string(orderId),
                    "data": .object([
                        ("sku", .string("SKU-\(index)")),
                        ("item_name", .string("Item \(index)")),
                        ("unit_price", .double(12.25)),
                        ("quantity", .int(Int64(index + 1)))
                    ])
                ], db: db, registry: registry)
            }

            let packed = try run("doc.pack", ["collection": .string("orders"), "id": .string(orderId), "chunk_bytes": .int(120)], db: db, registry: registry)
            guard case let .row(result) = packed, let result else { return XCTFail("expected a packed row") }
            let payload = try XCTUnwrap(result["payload_json"]?.stringOrNull)
            let checksum = try XCTUnwrap(result["checksum"]?.stringOrNull)
            XCTAssertFalse(checksum.isEmpty)
            let chunks = try XCTUnwrap(result["chunks_json"]?.stringOrNull.flatMap { JsonValue.parse($0)?.arrayValue })
            XCTAssertGreaterThan(chunks.count, 1)
            XCTAssertTrue(payload.contains("\"lines\""))

            let textChunks = chunks.compactMap { $0.stringOrNull }
            let unpacked = try run("doc.unpack", ["chunks": .array(textChunks.map { .string($0) }), "checksum": .string(checksum)], db: db, registry: registry)
            guard case let .row(unpackedRow) = unpacked, let unpackedRow else { return XCTFail("expected an unpacked row") }
            XCTAssertEqual(unpackedRow["ok"]?.boolOrNull, true)
            XCTAssertEqual(unpackedRow["payload_json"]?.stringOrNull, payload)

            let appended = try run("doc.append", ["chunks": .array([.string(textChunks[0])]), "chunk": .string(textChunks[0])], db: db, registry: registry)
            guard case let .row(appendedRow) = appended, let appendedRow else { return XCTFail("expected an append row") }
            XCTAssertEqual(appendedRow["accepted"]?.boolOrNull, false)
            XCTAssertEqual(appendedRow["corrupt"]?.boolOrNull, false)
        }
    }

    func testUpdateWritesThePatchAndKeepsTheRest() throws {
        let registry = EngineRegistry(clock: { 1_700_000_000_000 })
        try manager().useDatabase(workspace) { db in
            let orderId = try seeded(registry: registry, db: db)
            _ = try run("db.update", [
                "collection": .string("orders"),
                "id": .string(orderId),
                "data": .object([("status", .string("void"))])
            ], db: db, registry: registry)

            let read = try run("db.query_one", ["collection": .string("orders"), "where": .array([.object([("field", .string("id")), ("value", .string(orderId))])])], db: db, registry: registry)
            guard case let .row(row) = read, let row else { return XCTFail("expected a row") }
            XCTAssertEqual(row["status"]?.stringOrNull, "void")
            XCTAssertEqual(row["payment_method"]?.stringOrNull, "mpesa")
        }
    }

    func testLookupResolvesABarcodeThenTheSku() throws {
        let registry = EngineRegistry(clock: { 1_700_000_000_000 })
        try manager().useDatabase(workspace) { db in
            _ = try seeded(registry: registry, db: db)
            let byBarcode = try run("lookup.resolve", ["collection": .string("inventory"), "value": .string("6001")], db: db, registry: registry)
            guard case let .row(hit) = byBarcode, let hit else { return XCTFail("expected a hit") }
            XCTAssertEqual(hit["ok"]?.boolOrNull, true)
            XCTAssertEqual(hit["matched_field"]?.stringOrNull, "barcode")

            let bySku = try run("lookup.resolve", ["collection": .string("inventory"), "value": .string("toast")], db: db, registry: registry)
            guard case let .row(skuHit) = bySku, let skuHit else { return XCTFail("expected a hit") }
            XCTAssertEqual(skuHit["matched_field"]?.stringOrNull, "sku")
        }
    }

    func testQueryOneProjectsTheCanonicalChildRows() throws {
        let registry = EngineRegistry(clock: { 1_700_000_000_000 })
        try manager().useDatabase(workspace) { db in
            let orderId = try seeded(registry: registry, db: db)
            _ = try run("db.append_child", [
                "collection": .string("order_lines"),
                "parent_id": .string(orderId),
                "data": .object([("sku", .string("TOAST")), ("item_name", .string("Toast")), ("unit_price", .double(2.0)), ("quantity", .int(2))])
            ], db: db, registry: registry)

            let read = try run("db.query_one", ["collection": .string("orders"), "where": .array([.object([("field", .string("id")), ("value", .string(orderId))])])], db: db, registry: registry)
            guard case let .row(row) = read, let row else { return XCTFail("expected a row") }
            let lines = try XCTUnwrap(row["lines_json"]?.stringOrNull.flatMap { JsonValue.parse($0)?.arrayValue })
            XCTAssertEqual(lines.count, 1)
            XCTAssertEqual(lines.first?["sku"]?.stringOrNull, "TOAST")
            XCTAssertEqual(row["lines_count"]?.intOrNull, 1)
        }
    }
}
