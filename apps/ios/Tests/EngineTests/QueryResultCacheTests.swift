import XCTest
@testable import Engine

/// The result cache answers a repeated read until the workspace writes. Mirrors Android's
/// `QueryResultCacheTest`.
final class QueryResultCacheTests: XCTestCase {

    private let rows: [[String: JsonValue]] = [["id": .string("1"), "name": .string("Bike")]]

    func testARepeatedKeyIsAHit() {
        let cache = QueryResultCache()
        let key = QueryResultCache.key(workspaceId: "owner_pos", sql: "SELECT 1", params: [.int(7)])
        XCTAssertNil(cache.get(key))
        cache.put(key, rows: rows)
        XCTAssertEqual(cache.get(key), rows)
        let stats = cache.stats()
        XCTAssertEqual(stats.hits, 1)
        XCTAssertEqual(stats.misses, 1)
        XCTAssertEqual(stats.size, 1)
    }

    func testTheKeyCoversTheWorkspaceTheSqlAndTheParameters() {
        XCTAssertNotEqual(
            QueryResultCache.key(workspaceId: "a", sql: "SELECT 1"),
            QueryResultCache.key(workspaceId: "b", sql: "SELECT 1")
        )
        XCTAssertNotEqual(
            QueryResultCache.key(workspaceId: "a", sql: "SELECT 1", params: [.int(1)]),
            QueryResultCache.key(workspaceId: "a", sql: "SELECT 1", params: [.int(2)])
        )
        XCTAssertEqual(
            QueryResultCache.key(workspaceId: "a", sql: "SELECT 1", params: [.int(1)]),
            QueryResultCache.key(workspaceId: "a", sql: "SELECT 1", params: [.int(1)])
        )
    }

    func testInvalidatingOneWorkspaceLeavesTheOtherCached() {
        let cache = QueryResultCache()
        let mine = QueryResultCache.key(workspaceId: "mine", sql: "SELECT 1")
        let theirs = QueryResultCache.key(workspaceId: "theirs", sql: "SELECT 1")
        cache.put(mine, rows: rows)
        cache.put(theirs, rows: rows)

        cache.invalidate(workspaceId: "mine")
        XCTAssertNil(cache.get(mine))
        XCTAssertEqual(cache.get(theirs), rows)
    }

    func testTheCacheIsBounded() {
        let cache = QueryResultCache()
        for index in 0...QueryResultCache.maxEntries {
            cache.put("k\(index)", rows: rows)
        }
        XCTAssertEqual(cache.stats().size, QueryResultCache.maxEntries)
        XCTAssertNil(cache.get("k0"))
        XCTAssertEqual(cache.get("k\(QueryResultCache.maxEntries)"), rows)
    }

    func testClearResetsTheCounters() {
        let cache = QueryResultCache()
        cache.put("k", rows: rows)
        _ = cache.get("k")
        _ = cache.get("missing")
        cache.clear()
        let stats = cache.stats()
        XCTAssertEqual(stats.hits, 0)
        XCTAssertEqual(stats.misses, 0)
        XCTAssertEqual(stats.size, 0)
    }
}
