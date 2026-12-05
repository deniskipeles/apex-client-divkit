package com.example

import engine.db.query.FilterNode
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FilterNodeOperatorsTest {

    /** Dollar sign as data: raw strings interpolate this so `$and` is not read as a template. */
    private val D = "$"

    private fun json(text: String): JsonElement = Json.parseToJsonElement(text)

    private fun sql(where: String): Pair<String, List<Any?>> {
        val params = mutableListOf<Any?>()
        val clause = FilterNode.parse(json(where)).toSql(params) ?: ""
        return clause to params
    }

    private fun record(vararg pairs: Pair<String, JsonElement>): Map<String, JsonElement> =
        mapOf(*pairs)

    // ---------------------------------------------------------------- wire forms

    @Test
    fun flatArrayFormCompilesToAndOfConditions() {
        val (clause, params) = sql(
            """[
              {"field": "status", "op": "=", "value": "OPEN"},
              {"field": "total", "op": "between", "value": [1, 100]}
            ]"""
        )
        assertTrue(clause, clause.contains("json_extract(records.data, '$.status') = ?"))
        assertTrue(clause, clause.contains("json_extract(records.data, '$.total') BETWEEN ? AND ?"))
        assertEquals(listOf<Any?>("OPEN", 1, 100), params)
    }

    @Test
    fun flatArrayFormAcceptsColumnAndDefaultsOpToEquals() {
        val (clause, params) = sql("""[{"column": "sku", "value": "ACM-101"}]""")
        assertEquals("json_extract(records.data, '$.sku') = ?", clause)
        assertEquals(listOf<Any?>("ACM-101"), params)
    }

    @Test
    fun objectFormStillParses() {
        val (clause, params) = sql("""{"${D}and": [{"status": "OPEN"}, {"total": {"${D}gte": 5}}]}""")
        assertEquals(
            "(json_extract(records.data, '$.status') = ? AND json_extract(records.data, '$.total') >= ?)",
            clause
        )
        assertEquals(listOf<Any?>("OPEN", 5), params)
    }

    // ---------------------------------------------------------------- new operators

    @Test
    fun betweenEmitsParameterisedRange() {
        val (clause, params) = sql("""{"total": {"${D}between": [1, 100000]}}""")
        assertEquals("json_extract(records.data, '$.total') BETWEEN ? AND ?", clause)
        assertEquals(listOf<Any?>(1, 100000), params)
    }

    @Test
    fun betweenRejectsMalformedOperand() {
        val failure = runCatching { sql("""{"total": {"${D}between": [1]}}""") }
        assertTrue(failure.exceptionOrNull() is IllegalArgumentException)
    }

    @Test
    fun nullAndNotNullEmitNativePredicates() {
        assertEquals(
            "json_extract(records.data, '$.customer_id') IS NULL",
            sql("""{"customer_id": {"${D}null": true}}""").first
        )
        assertEquals(
            "json_extract(records.data, '$.customer_id') IS NOT NULL",
            sql("""{"customer_id": {"${D}null": false}}""").first
        )
        assertEquals(
            "json_extract(records.data, '$.customer_id') IS NOT NULL",
            sql("""{"customer_id": {"${D}notNull": true}}""").first
        )
    }

    @Test
    fun arrayMembershipUsesJsonEach() {
        val (anyClause, anyParams) = sql("""{"tags": {"${D}anyIn": ["premium", "exclusive"]}}""")
        assertTrue(anyClause, anyClause.startsWith("EXISTS (SELECT 1 FROM json_each("))
        assertTrue(anyClause, anyClause.contains("json_each.value IN (?, ?)"))
        assertEquals(listOf<Any?>("premium", "exclusive"), anyParams)

        val noneClause = sql("""{"tags": {"${D}noneIn": ["discontinued"]}}""").first
        assertTrue(noneClause, noneClause.startsWith("NOT EXISTS (SELECT 1 FROM json_each("))

        val allClause = sql("""{"tags": {"${D}allIn": ["featured"]}}""").first
        assertTrue(allClause, allClause.contains("COUNT(DISTINCT json_each.value)"))
        assertTrue(allClause, allClause.endsWith("= 1"))
    }

    @Test
    fun emptyArrayOperandIsDecidedAtPlanTime() {
        assertEquals("1=0", sql("""{"tags": {"${D}anyIn": []}}""").first)
        assertEquals("1=1", sql("""{"tags": {"${D}noneIn": []}}""").first)
        assertEquals("1=1", sql("""{"tags": {"${D}allIn": []}}""").first)
    }

    // ---------------------------------------------------------------- failure mode

    @Test
    fun unknownDollarOperatorFailsInsteadOfMatchingNothing() {
        val failure = runCatching { sql("""{"tags": {"${D}regex": "^a"}}""") }
        val error = failure.exceptionOrNull()
        assertTrue(error is IllegalArgumentException)
        assertTrue(error!!.message!!.contains("${D}regex"))
    }

    @Test
    fun unknownFlatOperatorFails() {
        val failure = runCatching { sql("""[{"field": "tags", "op": "regex", "value": "^a"}]""") }
        assertTrue(failure.exceptionOrNull() is IllegalArgumentException)
    }

    @Test
    fun plainObjectValueIsStillEquality() {
        // A JSON-valued field filters by equality; only `$`/`_` keys mean "operator".
        val (clause, _) = sql("""{"metadata": {"a": 1}}""")
        assertEquals("json_extract(records.data, '$.metadata') = ?", clause)
    }

    // ---------------------------------------------------------------- in-memory parity

    @Test
    fun inMemoryMatchesAgreesWithTheOperators() {
        val row = record(
            "total" to JsonPrimitive(42),
            "tags" to JsonArray(listOf(JsonPrimitive("premium"), JsonPrimitive("featured")))
        )

        assertTrue(FilterNode.parse(json("""{"total": {"${D}between": [1, 100]}}""")).matches(row))
        assertFalse(FilterNode.parse(json("""{"total": {"${D}between": [50, 100]}}""")).matches(row))

        assertTrue(FilterNode.parse(json("""{"tags": {"${D}anyIn": ["premium"]}}""")).matches(row))
        assertFalse(FilterNode.parse(json("""{"tags": {"${D}anyIn": ["discontinued"]}}""")).matches(row))
        assertTrue(FilterNode.parse(json("""{"tags": {"${D}allIn": ["premium", "featured"]}}""")).matches(row))
        assertFalse(FilterNode.parse(json("""{"tags": {"${D}allIn": ["premium", "discontinued"]}}""")).matches(row))
        assertTrue(FilterNode.parse(json("""{"tags": {"${D}noneIn": ["discontinued"]}}""")).matches(row))
        assertFalse(FilterNode.parse(json("""{"tags": {"${D}noneIn": ["premium"]}}""")).matches(row))

        assertTrue(FilterNode.parse(json("""{"missing": {"${D}null": true}}""")).matches(row))
        assertFalse(FilterNode.parse(json("""{"missing": {"${D}null": false}}""")).matches(row))
        assertFalse(FilterNode.parse(json("""{"total": {"${D}null": true}}""")).matches(row))
    }

    @Test
    fun inMemoryArrayOperatorsHandleMissingColumns() {
        val row = record("total" to JsonPrimitive(42))
        assertFalse(FilterNode.parse(json("""{"tags": {"${D}anyIn": ["premium"]}}""")).matches(row))
        assertFalse(FilterNode.parse(json("""{"tags": {"${D}allIn": ["premium"]}}""")).matches(row))
        assertTrue(FilterNode.parse(json("""{"tags": {"${D}noneIn": ["premium"]}}""")).matches(row))
    }

    @Test
    fun flatArrayFormMatchesInMemoryToo() {
        val node = FilterNode.parse(
            json("""[{"field": "status", "op": "=", "value": "OPEN"}, {"field": "total", "op": ">", "value": 10}]""")
        )
        assertTrue(node.matches(record("status" to JsonPrimitive("OPEN"), "total" to JsonPrimitive(42))))
        assertFalse(node.matches(record("status" to JsonPrimitive("OPEN"), "total" to JsonPrimitive(5))))
    }
}
