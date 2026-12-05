package com.example

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import engine.db.EngineRegistry
import engine.db.OpResult
import engine.db.WorkspaceDriverFactory
import engine.db.WorkspaceManager
import engine.db.query.QueryResultCache
import engine.db.query.V2Compiler
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** ApexQuery v2: aggregates, windows, expand, refs, recursion, set ops and the result cache. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ApexQueryV2Test {

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val workspace = "v2_ws"
    private lateinit var manager: WorkspaceManager
    private lateinit var registry: EngineRegistry

    @Before
    fun setUp() {
        QueryResultCache.clear()
        manager = WorkspaceManager(WorkspaceDriverFactory(context))
        registry = EngineRegistry()
        runBlocking {
            manager.useDatabase(workspace) { db ->
                registry.execute("db.import_schema", db, workspace, schema())
            }
        }
    }

    // ------------------------------------------------------------------ helpers

    private fun run(payload: String): OpResult = runBlocking {
        manager.useDatabase(workspace) { db ->
            registry.execute("db.query", db, workspace, Json.parseToJsonElement(payload).jsonObject)
        }
    }

    private fun rows(payload: String): List<Map<String, Any?>> = (run(payload) as OpResult.Rows).rows

    private fun ids(payload: String): List<String> = rows(payload).map { it["id"].toString() }

    private fun number(row: Map<String, Any?>, field: String): Double =
        (row[field] as Number).toDouble()

    private fun schema() = Json.parseToJsonElement(SCHEMA).jsonObject

    // ------------------------------------------------------------------ tests

    @Test
    fun `filters compile with schema-aware casts and sort`() {
        val result = rows(
            """{"collection":"orders",
               "select":{"id":"id","total":"total"},
               "filter":{"${D}and":[{"status":"completed"},{"total":{"${D}between":[1,500]}}]},
               "orderBy":[{"total":"desc"}]}""",
        )
        assertEquals(listOf("o4", "o1", "o2"), result.map { it["id"].toString() })
        assertEquals(400.0, number(result[0], "total"), 0.001)
    }

    @Test
    fun `expand traverses the relation and inlines renamed fields`() {
        val result = rows(
            """{"collection":"orders",
               "filter":{"status":"completed"},
               "expand":{"customer":{"required":true,
                 "select":{"tier":"tier","customer_name":"name"},
                 "filter":{"active":true}}},
               "select":{"id":"id","tier":"customer.tier","customer_name":"customer.customer_name"},
               "orderBy":[{"id":"asc"}]}""",
        )
        assertEquals(listOf("o1", "o2"), result.map { it["id"].toString() })
        assertEquals("gold", result[0]["tier"])
        assertEquals("Alice", result[0]["customer_name"])
        assertEquals("silver", result[1]["tier"])
    }

    @Test
    fun `case and cast project per row`() {
        val result = rows(
            """{"collection":"orders","filter":{"status":"completed"},
               "select":{"id":"id",
                 "band":{"${D}case":{"cases":[{"when":{"${D}lt":["total",50]},"then":"small"}],"else":"large"}},
                 "cents":{"${D}cast":{"to":"bigint","value":{"${D}mul":["total",100]}}}},
               "orderBy":[{"id":"asc"}]}""",
        )
        assertEquals(listOf("o1", "o2", "o4"), result.map { it["id"].toString() })
        assertEquals(listOf("large", "small", "large"), result.map { it["band"] })
        assertEquals(listOf(12000L, 3000L, 40000L), result.map { (it["cents"] as Number).toLong() })
    }

    @Test
    fun `group by aggregate and having keep only the surviving groups`() {
        val result = rows(
            """{"collection":"orders","filter":{"status":"completed"},
               "groupBy":["customer"],
               "aggregate":{"orders":{"${D}count":"*"},"revenue":{"${D}sum":"total"}},
               "having":{"revenue":{"${D}gt":100}},
               "orderBy":[{"revenue":"desc"}]}""",
        )
        assertEquals(listOf("c3", "c1"), result.map { it["customer"].toString() })
        assertEquals(400.0, number(result[0], "revenue"), 0.001)
    }

    @Test
    fun `window runs over the aggregated stage`() {
        val result = rows(
            """{"queries":{
                 "agg":{"collection":"orders","filter":{"status":"completed"},
                   "groupBy":["customer"],
                   "aggregate":{"revenue":{"${D}sum":"total"}}}},
               "collection":{"${D}ref":"agg"},
               "window":{"rank":{"fn":"dense_rank","partitionBy":[],"orderBy":[{"revenue":"desc"}]}},
               "select":{"customer":"customer","revenue":"revenue","rank":"rank"},
               "orderBy":[{"rank":"asc"}]}""",
        )
        assertEquals(listOf("c3", "c1", "c2"), result.map { it["customer"].toString() })
        assertEquals(listOf(1L, 2L, 3L), result.map { (it["rank"] as Number).toLong() })
    }

    @Test
    fun `in and nin against a referenced query`() {
        val result = ids(
            """{"queries":{
                 "vip":{"collection":"customers","select":{"id":"id"},"filter":{"tier":"gold"}},
                 "banned":{"collection":"customers","select":{"id":"id"},"filter":{"name":"Cara"}}},
               "collection":"orders",
               "filter":{"${D}and":[
                 {"customer":{"${D}in":{"${D}ref":"vip"}}},
                 {"customer":{"${D}nin":{"${D}ref":"banned"}}}]},
               "select":{"id":"id"},"orderBy":[{"id":"asc"}]}""",
        )
        assertEquals(listOf("o1", "o3"), result)
    }

    @Test
    fun `recursive cte walks the manager relation`() {
        val result = rows(
            """{"queries":{
                 "org":{"${D}recursive":{"unionAll":true,
                   "base":{"collection":"reps","filter":{"manager":{"${D}null":true}},
                     "select":{"id":"id","depth":{"${D}cast":{"to":"int","value":0}}}},
                   "step":{"collection":"reps",
                     "join":{"collection":"org","on":{"reps.manager":{"${D}ref":"org.id"}}},
                     "select":{"id":"id","depth":{"${D}add":["org.depth",1]}}}}}},
               "collection":{"${D}ref":"org"},
               "select":{"id":"id","depth":"depth"},
               "orderBy":[{"depth":"asc"}]}""",
        )
        assertEquals(listOf("r1", "r2", "r3"), result.map { it["id"].toString() })
        assertEquals(listOf(0L, 1L, 2L), result.map { (it["depth"] as Number).toLong() })
    }

    @Test
    fun `union all combines two collections`() {
        val result = rows(
            """{"unionAll":[
                 {"collection":"orders","filter":{"status":"completed"},"select":{"id":"id"}},
                 {"collection":"order_items","select":{"id":"id"}}]}""",
        )
        assertEquals(6, result.size)
    }

    @Test
    fun `values and query project a derived bound`() {
        val result = ids(
            """{"queries":{"bands":{"${D}values":{"columns":["band","floor"],"rows":[["small",0],["large",50]]}}},
               "collection":"orders",
               "filter":{"total":{"${D}gte":{"${D}query":{"collection":{"${D}ref":"bands"},
                 "field":"floor","filter":{"band":"large"}}}}},
               "select":{"id":"id"},"orderBy":[{"id":"asc"}]}""",
        )
        assertEquals(listOf("o1", "o3", "o4"), result)
    }

    @Test
    fun `cache serves the second read and a write invalidates it`() {
        val payload = """{"collection":"orders","filter":{"status":"completed"},"select":{"id":"id"}}"""
        val before = QueryResultCache.stats()
        run(payload)
        val afterFirst = QueryResultCache.stats()
        run(payload)
        val afterSecond = QueryResultCache.stats()

        assertTrue("a repeated read must hit the cache", afterSecond.hits > afterFirst.hits)
        assertEquals(afterFirst.size, afterSecond.size)
        assertTrue(afterSecond.hits + afterSecond.misses > before.hits + before.misses)

        runBlocking {
            manager.useDatabase(workspace) { db ->
                registry.execute(
                    "db.insert", db, workspace,
                    Json.parseToJsonElement(
                        """{"collection":"orders","data":{"id":"o9","status":"completed","total":10}}""",
                    ).jsonObject,
                )
            }
        }
        val hitsBeforeReread = QueryResultCache.stats().hits
        run(payload)
        assertEquals("a write must drop the cached entry", hitsBeforeReread, QueryResultCache.stats().hits)
    }

    @Test
    fun `nin over a reference compiles to not exists`() {
        val compiled = V2Compiler({ 1L }, { null }).compile(
            Json.parseToJsonElement(
                """{"queries":{"banned":{"collection":"customers","select":{"id":"id"}}},
                   "collection":"orders",
                   "filter":{"customer":{"${D}nin":{"${D}ref":"banned"}}},
                   "select":{"id":"id"}}""",
            ).jsonObject,
        )
        assertTrue(compiled.sql.contains("NOT EXISTS"))
        assertFalse(compiled.sql.contains("NOT IN (SELECT"))
    }

    @Test
    fun `window over a raw collection is refused`() {
        val failure = runCatching {
            V2Compiler({ 1L }, { null }).compile(
                Json.parseToJsonElement(
                    """{"collection":"orders","window":{"r":{"fn":"rank"}},"select":{"id":"id"}}""",
                ).jsonObject,
            )
        }.exceptionOrNull()
        assertTrue(failure is IllegalArgumentException)
    }

    @Test
    fun `a cached analytic report stays fast`() {
        val payload = """{"collection":"orders","filter":{"status":"completed"},
            "groupBy":["customer"],
            "aggregate":{"orders":{"${D}count":"*"},"revenue":{"${D}sum":"total"}}}"""
        run(payload)
        val started = System.nanoTime()
        repeat(200) { run(payload) }
        val elapsedMs = (System.nanoTime() - started) / 1_000_000
        println("v2 cached: 200 reads in ${elapsedMs}ms")
        assertTrue("200 cached reads took ${elapsedMs}ms", elapsedMs < 2_000)
    }

    @Test
    fun `an uncached analytic report compiles and runs quickly`() {
        val payload = """{"collection":"orders","filter":{"status":"completed"},
            "groupBy":["customer"],
            "aggregate":{"orders":{"${D}count":"*"},"revenue":{"${D}sum":"total"}}}"""
        // Warm the SQLite page cache so the measurement is the compiler, not the first read.
        run(payload)
        val started = System.nanoTime()
        repeat(50) {
            QueryResultCache.clear()
            run(payload)
        }
        val elapsedMs = (System.nanoTime() - started) / 1_000_000
        println("v2 uncached: 50 compile+execute cycles in ${elapsedMs}ms")
        assertTrue("50 uncached cycles took ${elapsedMs}ms", elapsedMs < 5_000)
    }

    private companion object {
        const val D = "$"

        val SCHEMA = """
        {"collections":[
          {"id":1,"name":"customers","schema":{"fields":{
             "name":{"type":"string","uid":"c_name"},
             "tier":{"type":"string","uid":"c_tier"},
             "active":{"type":"boolean","uid":"c_active"},
             "region":{"type":"string","uid":"c_region"},
             "status":{"type":"string","uid":"c_status"}}},
           "seed":[
             {"id":"c1","name":"Alice","tier":"gold","active":true,"region":"EU","status":"active"},
             {"id":"c2","name":"Bob","tier":"silver","active":true,"region":"EU","status":"active"},
             {"id":"c3","name":"Cara","tier":"gold","active":false,"region":"EU","status":"active"}]},
          {"id":2,"name":"orders","schema":{
             "fields":{
               "status":{"type":"string","uid":"o_status"},
               "total":{"type":"number","uid":"o_total"},
               "created_at":{"type":"string","uid":"o_created"},
               "channel":{"type":"string","uid":"o_channel"},
               "app_version":{"type":"string","uid":"o_app"}},
             "relations":{"customer":{"target_collection":"customers","relation_type":"one","uid":"o_customer"}}},
           "seed":[
             {"id":"o1","customer":"c1","status":"completed","total":120,"created_at":"1700000000000","channel":"web"},
             {"id":"o2","customer":"c2","status":"completed","total":30,"created_at":"1700100000000","channel":"mobile","app_version":"3.1"},
             {"id":"o3","customer":"c1","status":"cancelled","total":900,"created_at":"1700200000000","channel":"web"},
             {"id":"o4","customer":"c3","status":"completed","total":400,"created_at":"1700300000000","channel":"web"}]},
          {"id":3,"name":"order_items","schema":{
             "fields":{
               "quantity":{"type":"number","uid":"i_qty"},
               "unit_price":{"type":"number","uid":"i_price"}},
             "relations":{"order":{"target_collection":"orders","relation_type":"one","uid":"i_order"}}},
           "seed":[
             {"id":"i1","order":"o1","quantity":2,"unit_price":10},
             {"id":"i2","order":"o1","quantity":1,"unit_price":5},
             {"id":"i3","order":"o2","quantity":3,"unit_price":4}]},
          {"id":4,"name":"reps","schema":{
             "fields":{"name":{"type":"string","uid":"r_name"}},
             "relations":{"manager":{"target_collection":"reps","relation_type":"one","uid":"r_manager"}}},
           "seed":[
             {"id":"r1","name":"Root"},
             {"id":"r2","name":"Mid","manager":"r1"},
             {"id":"r3","name":"Leaf","manager":"r2"}]}
        ]}
        """.trimIndent()
    }
}
