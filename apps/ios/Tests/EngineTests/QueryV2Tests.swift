import XCTest
@testable import Engine

final class QueryV2Tests: XCTestCase {
    var temp: URL!
    var manager: WorkspaceManager!
    var engine: ApexKitDatabaseEngine!

    override func setUpWithError() throws {
        temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        manager = WorkspaceManager(rootDir: temp.path, useMemory: true)
        engine = ApexKitDatabaseEngine(driver: manager.getDriver("motorbike"))
        let bundle = try WorkspaceBundleCodec.fromDirectory(
            source: DirectoryWorkspaceSource(root: WorkspaceBundleTests.devServer.appendingPathComponent("motorbike"))
        )
        let schema: JsonValue = .object([("collections", .array(bundle.collections))])
        _ = try engine.importTenantSchemaJson(schema.serialized)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: temp)
    }

    func run(_ payload: JsonValue) throws -> [[String: JsonValue]] {
        let result = try QueryV2.execute(payload, driver: manager.getDriver("motorbike"), engine: engine)
        guard case let .rows(rows) = result else {
            XCTFail("expected rows, got \(result)")
            return []
        }
        return rows
    }

    func testAliasMapSelectWithOrderByArray() throws {
        let payload: JsonValue = .object([
            ("collection", .string("routes")),
            ("select", .object([
                ("id", .string("id")),
                ("label", .string("label")),
                ("use_count", .string("use_count")),
                ("last_fare", .string("last_fare"))
            ])),
            ("orderBy", .array([
                .object([("use_count", .string("desc"))]),
                .object([("label", .string("asc"))])
            ])),
            ("limit", .int(20))
        ])
        let rows = try run(payload)
        XCTAssertEqual(rows.count, 5)
        XCTAssertEqual(rows.first?["label"]?.stringOrNull, "Stage -> Market")
        XCTAssertEqual(rows.first?["use_count"]?.intOrNull, 14)
    }

    func testFilterAndAggregateGroupBy() throws {
        _ = try engine.insertRecord("trips", data: .object([
            ("route_label", .string("Depot -> Market")),
            ("fare", .int(120)),
            ("method", .string("cash"))
        ]))
        _ = try engine.insertRecord("trips", data: .object([
            ("route_label", .string("Market -> Depot")),
            ("fare", .int(80)),
            ("method", .string("cash"))
        ]))
        let payload: JsonValue = .object([
            ("collection", .string("trips")),
            ("select", .object([("method", .string("method"))])),
            ("groupBy", .array([.string("method")])),
            ("aggregate", .object([
                ("trip_count", .object([("$count", .string("id"))])),
                ("total", .object([("$sum", .string("fare"))]))
            ])),
            ("filter", .object([("fare", .object([("$gt", .int(0))]))])),
            ("orderBy", .array([.object([("method", .string("asc"))])]))
        ])
        let rows = try run(payload)
        XCTAssertEqual(rows.count, 1)
        XCTAssertEqual(rows.first?["method"]?.stringOrNull, "cash")
        XCTAssertEqual(rows.first?["trip_count"]?.intOrNull, 2)
        XCTAssertEqual(rows.first?["total"]?.intOrNull, 200)
    }

    func testValuesCteWithCorrelatedQuery() throws {
        for (index, method) in ["cash", "cash", "mpesa"].enumerated() {
            _ = try engine.insertRecord("trips", data: .object([
                ("route_label", .string("Trip \(index)")),
                ("fare", .int(100)),
                ("method", .string(method))
            ]))
        }
        let payload: JsonValue = .object([
            ("queries", .object([
                ("methods", .object([
                    ("@values", .object([
                        ("columns", .array([.string("method")])),
                        ("rows", .array([.array([.string("cash")])]))
                    ]))
                ])),
                ("totals", .object([
                    ("collection", .string("trips")),
                    ("select", .object([("method", .string("method"))])),
                    ("groupBy", .array([.string("method")])),
                    ("aggregate", .object([("route_count", .object([("$count", .string("id"))]))]))
                ]))
            ])),
            ("collection", .object([("@ref", .string("methods"))])),
            ("select", .object([
                ("method", .string("method")),
                ("cash_count", .object([
                    ("$coalesce", .array([
                        .object([
                            ("@query", .object([
                                ("collection", .object([("@ref", .string("totals"))])),
                                ("field", .string("route_count")),
                                ("filter", .object([("method", .object([("$eq", .string("cash"))]))]))
                            ]))
                        ]),
                        .int(0)
                    ]))
                ])),
                ("card_count", .object([
                    ("$coalesce", .array([
                        .object([
                            ("@query", .object([
                                ("collection", .object([("@ref", .string("totals"))])),
                                ("field", .string("route_count")),
                                ("filter", .object([("method", .object([("$eq", .string("card"))]))]))
                            ]))
                        ]),
                        .int(0)
                    ]))
                ]))
            ])),
            ("single", .bool(true))
        ])
        let result = try QueryV2.execute(payload, driver: manager.getDriver("motorbike"), engine: engine)
        guard case let .row(row) = result else {
            XCTFail("expected a single row, got \(result)")
            return
        }
        XCTAssertEqual(row?["method"]?.stringOrNull, "cash")
        XCTAssertEqual(row?["cash_count"]?.intOrNull, 2)
        XCTAssertEqual(row?["card_count"]?.intOrNull, 0)
    }

    /// A grouped CTE whose `select` names its own aggregate, read through a `@values` bucket.
    ///
    /// The customer workspace's receipt totals are written this way: `select` carries
    /// `{"total_spent": {"$fn": {"name": "coalesce", "args": ["total_spent", 0]}}}` where
    /// `total_spent` is the aggregate, not a record field. Compiling that name as a field made
    /// SQLite answer NULL, so every total and count read 0 while the rows were right there.
    func testGroupedSelectThatNamesItsAggregate() throws {
        for (index, method) in ["cash", "cash", "mpesa"].enumerated() {
            _ = try engine.insertRecord("trips", data: .object([
                ("route_label", .string("Trip \(index)")),
                ("fare", .int(100)),
                ("method", .string(method))
            ]))
        }
        let payload: JsonValue = .object([
            ("queries", .object([
                ("buckets", .object([
                    ("@values", .object([
                        ("columns", .array([.string("method")])),
                        ("rows", .array([.array([.string("cash")])]))
                    ]))
                ])),
                ("totals", .object([
                    ("collection", .string("trips")),
                    ("select", .object([
                        ("method", .string("method")),
                        ("trip_count", .string("trip_count")),
                        ("total_fare", .object([
                            ("$fn", .object([
                                ("name", .string("coalesce")),
                                ("args", .array([.string("total_fare"), .int(0)]))
                            ]))
                        ]))
                    ])),
                    ("groupBy", .array([.object([("expr", .string("method")), ("as", .string("method"))])])),
                    ("aggregate", .object([
                        ("trip_count", .object([("$count", .string("id"))])),
                        ("total_fare", .object([("$sum", .string("fare"))]))
                    ]))
                ]))
            ])),
            ("collection", .object([("@ref", .string("buckets"))])),
            ("select", .object([
                ("method", .string("method")),
                ("trip_count", .object([
                    ("$coalesce", .array([
                        .object([
                            ("@query", .object([
                                ("collection", .object([("@ref", .string("totals"))])),
                                ("field", .string("trip_count")),
                                ("filter", .object([("method", .object([("$eq", .string("cash"))]))]))
                            ]))
                        ]),
                        .int(0)
                    ]))
                ])),
                ("total_fare", .object([
                    ("$coalesce", .array([
                        .object([
                            ("@query", .object([
                                ("collection", .object([("@ref", .string("totals"))])),
                                ("field", .string("total_fare")),
                                ("filter", .object([("method", .object([("$eq", .string("cash"))]))]))
                            ]))
                        ]),
                        .int(0)
                    ]))
                ])),
                ("card_count", .object([
                    ("$coalesce", .array([
                        .object([
                            ("@query", .object([
                                ("collection", .object([("@ref", .string("totals"))])),
                                ("field", .string("trip_count")),
                                ("filter", .object([("method", .object([("$eq", .string("card"))]))]))
                            ]))
                        ]),
                        .int(0)
                    ]))
                ]))
            ])),
            ("single", .bool(true))
        ])
        let result = try QueryV2.execute(payload, driver: manager.getDriver("motorbike"), engine: engine)
        guard case let .row(row) = result else {
            XCTFail("expected a single row, got \(result)")
            return
        }
        XCTAssertEqual(row?["method"]?.stringOrNull, "cash")
        XCTAssertEqual(row?["trip_count"]?.intOrNull, 2)
        // The aggregate named in `select` carries its own COALESCE, and the correlated read of a
        // group with no row still answers 0 rather than dropping the bucket.
        XCTAssertEqual(row?["total_fare"]?.doubleOrNull, 200)
        XCTAssertEqual(row?["card_count"]?.intOrNull, 0)
    }

    func testUnionAllWithJoin() throws {
        let tripId = try engine.insertRecord("trips", data: .object([
            ("route_label", .string("Depot -> Market")),
            ("fare", .int(150)),
            ("method", .string("cash"))
        ]))
        _ = try engine.insertRecord("expenses", data: .object([
            ("trip_id", .string(tripId)),
            ("category", .string("fuel")),
            ("amount", .int(50))
        ]))
        let payload: JsonValue = .object([
            ("queries", .object([
                ("repay_totals", .object([
                    ("collection", .string("expenses")),
                    ("groupBy", .array([.string("trip_id")])),
                    ("aggregate", .object([
                        ("total_paid", .object([("$sum", .string("amount"))]))
                    ]))
                ]))
            ])),
            ("unionAll", .array([
                .object([
                    ("collection", .string("trips")),
                    ("join", .object([
                        ("collection", .object([("@ref", .string("repay_totals"))])),
                        ("on", .object([
                            ("trips.id", .object([("$ref", .string("repay_totals.trip_id"))]))
                        ]))
                    ])),
                    ("select", .object([
                        ("id", .string("id")),
                        ("route_label", .string("route_label")),
                        ("paid", .string("repay_totals.total_paid"))
                    ]))
                ]),
                .object([
                    ("collection", .string("trips")),
                    ("select", .object([
                        ("id", .string("id")),
                        ("route_label", .string("route_label")),
                        ("paid", .int(0))
                    ]))
                ])
            ])),
            ("orderBy", .array([.object([("route_label", .string("asc"))])])),
            ("limit", .int(50))
        ])
        let rows = try run(payload)
        XCTAssertEqual(rows.count, 2)
        XCTAssertEqual(rows.first?["paid"]?.intOrNull, 50)
        XCTAssertEqual(rows.last?["paid"]?.intOrNull, 0)
    }

    func testV1DocumentsStayOnTheV1Path() {
        let v1: JsonValue = .object([
            ("table", .string("routes")),
            ("order_by", .string("id")),
            ("limit", .int(5))
        ])
        XCTAssertFalse(QueryV2.isV2(v1))
        let v2: JsonValue = .object([
            ("collection", .string("routes")),
            ("select", .object([("id", .string("id"))]))
        ])
        XCTAssertTrue(QueryV2.isV2(v2))
    }
}
