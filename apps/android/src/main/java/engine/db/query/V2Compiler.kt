package engine.db.query

import engine.db.models.CollectionSchema
import engine.db.models.FieldType
import engine.db.models.RelationType
import kotlinx.serialization.json.*
import java.time.Instant
import java.time.ZoneOffset

/**
 * ApexQuery v2 — a single analytic document compiled to one SQLite statement.
 *
 * v1 (`docs/tools/local-db.md` §4) is the flat sibling object; v2 adds `params`, `queries`,
 * `expand`, `groupBy` / `aggregate` / `having`, `window`, set operations, `@recursive`,
 * `@values`, `@ref`, `@query` and one `$fn` expression grammar. Detection is by presence, so a
 * v1 card never takes this path.
 *
 * The physical model is `records` (id, collection_id, data, created, updated) plus the
 * `_relations` index; a relation field is an id (or an array of ids) stored in
 * `records.data[<relation>]`, so `expand` is a join on that value.
 */
object V2Query {
    private val DIRECTIVES = setOf(
        "params", "queries", "expand", "aggregate", "having", "window",
        "groupBy", "union", "unionAll", "union_all", "intersect", "except",
        "@recursive", "@union", "@unionAll", "@intersect", "@except", "@values", "@query", "@ref",
        "\$recursive", "\$union", "\$unionAll", "\$intersect", "\$except", "\$values", "\$query", "\$ref",
    )

    fun isV2(payload: JsonObject): Boolean {
        if (DIRECTIVES.any { payload.containsKey(it) }) return true
        if (payload["select"] is JsonObject) return true
        if (payload["collection"] is JsonObject || payload["from"] is JsonObject) return true
        return false
    }
}

class V2Compiler(
    private val collectionId: (String) -> Long?,
    private val schemaOf: (String) -> CollectionSchema?,
    private val clock: () -> Long = { System.currentTimeMillis() },
) {
    data class Compiled(val sql: String, val params: List<Any?>, val columns: List<String>)

    private class Ctx(val paramsDoc: JsonObject) {
        val params = mutableListOf<Any?>()
        val ctes = mutableListOf<Cte>()
        val named = mutableMapOf<String, Cte>()
        var aliasSeq = 0
        var recursive = false
        fun alias(prefix: String): String = "$prefix${aliasSeq++}"
    }

    private data class Cte(val ref: String, val decl: String, val sql: String, val columns: List<String>)

    private data class Source(
        val alias: String,
        val collection: String?,
        val columns: List<String>,
        val isCte: Boolean,
        val from: String,
        val projected: Set<String> = emptySet(),
    )

    private data class Node(val sql: String, val columns: List<String>)

    private data class FieldRef(val sql: String, val json: String, val numeric: Boolean)

    fun compile(doc: JsonObject): Compiled {
        val ctx = Ctx(doc["params"] as? JsonObject ?: JsonObject(emptyMap()))
        val root = compileNode(doc, ctx)
        var sql = root.sql

        val order = compileOrderBy(doc)
        val limit = doc.long("limit") ?: doc.long("take")
        val offset = doc.long("offset") ?: doc.long("skip")
        if (order != null || limit != null || offset != null) {
            sql = "SELECT * FROM ($sql) r" +
                (order?.let { " ORDER BY $it" } ?: "") +
                " LIMIT ${limit ?: -1L} OFFSET ${offset ?: 0L}"
        }

        val withClause = if (ctx.ctes.isEmpty()) {
            ""
        } else {
            "WITH " + (if (ctx.recursive) "RECURSIVE " else "") +
                ctx.ctes.joinToString(", ") { "${it.decl} AS (${it.sql})" } + " "
        }
        return Compiled(withClause + sql, ctx.params, root.columns)
    }

    // ------------------------------------------------------------------ nodes

    private fun compileNode(doc: JsonObject, ctx: Ctx): Node {
        (doc["queries"] as? JsonObject)?.forEach { (name, spec) -> registerNamed(name, spec, ctx) }

        if (doc.hasDirective("recursive")) {
            throw IllegalArgumentException("@recursive belongs in a named query under 'queries'")
        }
        if (setOpKey(doc) != null) return compileSetOp(doc, ctx)

        val sources = LinkedHashMap<String, Source>()
        val expands = LinkedHashMap<String, Source>()
        val base = openSource(doc["collection"] ?: doc["from"], ctx, sources)
        val joins = StringBuilder()
        doc["join"]?.let { joins.append(compileJoin(it, ctx, sources)) }

        (doc["expand"] as? JsonObject)?.forEach { (name, spec) ->
            joins.append(compileExpand(name, spec, base, ctx, sources, expands))
        }

        val fromSql = "${base.from}$joins"
        val filterSpec = doc["filter"] ?: doc["where"]

        val aggregated = doc.containsKey("aggregate")
        if (doc.containsKey("window") && !aggregated && !base.isCte) {
            // A window is a stage over an aggregated source; grouping first is structural.
            throw IllegalArgumentException("'window' needs an aggregated source: group first, then window")
        }
        if (aggregated || doc.containsKey("window")) {
            var stage = if (aggregated) {
                compileAggregateStage(doc, ctx, base, sources, expands, fromSql, filterSpec)
            } else {
                // Parameters bind in SQL text order, so the projection compiles before the
                // predicate that follows it in the statement.
                val predicate = filterSpec?.let { compilePredicate(it, ctx, base, sources, expands) }
                Node("SELECT * FROM $fromSql" + (predicate?.let { " WHERE $it" } ?: ""), base.columns)
            }
            doc["window"]?.let { stage = applyWindow(stage, it, ctx) }
            doc["select"]?.let { stage = applySelect(stage, it, ctx) }
            return stage
        }
        if (doc.containsKey("groupBy")) {
            throw IllegalArgumentException("'groupBy' requires 'aggregate'")
        }
        if (doc.containsKey("having")) {
            throw IllegalArgumentException("'having' requires 'aggregate'")
        }

        // `{"@query": {..., "field": "units"}}` projects one column without a select block.
        val selectSpec = doc["select"] ?: doc["field"]?.jsonPrimitive?.contentOrNull?.let { field ->
            JsonObject(mapOf(field to JsonPrimitive(field)))
        }
        val (selectSql, columns) = compileSelect(selectSpec, ctx, base, sources, expands, null)
        val predicate = filterSpec?.let { compilePredicate(it, ctx, base, sources, expands) }
        val whereClause = if (predicate != null) " WHERE $predicate" else ""
        val distinct = if (doc["distinct"]?.jsonPrimitive?.booleanOrNull == true) "DISTINCT " else ""
        return Node("SELECT $distinct$selectSql FROM $fromSql$whereClause", columns)
    }

    private fun openSource(
        spec: JsonElement?,
        ctx: Ctx,
        sources: MutableMap<String, Source>,
    ): Source {
        val (name, source) = when {
            spec is JsonPrimitive && spec.isString -> spec.content to collectionSource(spec.content, ctx)
            spec is JsonObject && spec.hasDirective("ref") -> {
                val ref = spec.directive("ref")!!.jsonPrimitive.content
                ref to cteSource(ref, ctx)
            }
            spec is JsonObject && spec.hasDirective("values") -> {
                val alias = spec["as"]?.jsonPrimitive?.contentOrNull ?: "values${ctx.named.size}"
                val cte = valuesCte(alias, spec.directive("values")!!, ctx)
                ctx.ctes.add(cte)
                ctx.named[alias] = cte
                alias to cteSource(alias, ctx)
            }
            else -> throw IllegalArgumentException("Missing 'collection' (a name or {\"@ref\": …})")
        }
        sources[name] = source
        return source
    }

    private fun collectionSource(name: String, ctx: Ctx): Source {
        val id = collectionId(name) ?: throw IllegalArgumentException("Unknown collection '$name'")
        val alias = ctx.alias("c")
        // The collection id is an internal Long, so it is inlined rather than bound: the FROM
        // clause follows the projection, and a bound id would reorder every select parameter.
        return Source(
            alias = alias,
            collection = name,
            columns = schemaColumns(name),
            isCte = false,
            from = "(SELECT * FROM records WHERE collection_id = $id) AS $alias",
        )
    }

    private fun cteSource(name: String, ctx: Ctx): Source {
        val cte = ctx.named[name] ?: throw IllegalArgumentException("Unknown query '@ref $name'")
        val alias = ctx.alias("q")
        return Source(alias, null, cte.columns, true, "${cte.ref} AS $alias")
    }

    private fun compileJoin(spec: JsonElement, ctx: Ctx, sources: MutableMap<String, Source>): String {
        val obj = spec as? JsonObject ?: throw IllegalArgumentException("'join' must be an object")
        val name = obj["collection"]?.jsonPrimitive?.contentOrNull
            ?: obj.directive("ref")?.jsonPrimitive?.contentOrNull
            ?: throw IllegalArgumentException("'join' needs a collection")
        val source = if (ctx.named.containsKey(name)) cteSource(name, ctx) else collectionSource(name, ctx)
        sources[name] = source
        val on = obj["on"] ?: throw IllegalArgumentException("'join' needs 'on'")
        val predicate = compilePredicate(on, ctx, source, sources, emptyMap())
        return " JOIN ${source.from} ON ($predicate)"
    }

    private fun compileExpand(
        name: String,
        spec: JsonElement,
        base: Source,
        ctx: Ctx,
        sources: MutableMap<String, Source>,
        expands: MutableMap<String, Source>,
    ): String {
        val collection = base.collection
            ?: throw IllegalArgumentException("'expand' needs a collection source")
        val schema = schemaOf(collection)
            ?: throw IllegalArgumentException("Collection '$collection' has no schema; expand needs one")
        val relation = schema.relations[name]
            ?: throw IllegalArgumentException("'$name' is not a relation on '$collection'")
        val targetId = collectionId(relation.target_collection)
            ?: throw IllegalArgumentException("Unknown collection '${relation.target_collection}'")
        val options = spec as? JsonObject ?: JsonObject(emptyMap())
        val alias = ctx.alias("e")
        val fk = "json_extract(${base.alias}.data, '$.${sanitize(name)}')"
        val condition = if (relation.relation_type == RelationType.MANY) {
            "$alias.id IN (SELECT value FROM json_each($fk))"
        } else {
            "$alias.id = $fk"
        }

        val target = Source(alias, relation.target_collection, schemaColumns(relation.target_collection), false, "")
        val filter = options["filter"]?.let {
            val predicate = compilePredicate(it, ctx, target, sources + (relation.target_collection to target), expands)
            " AND ($predicate)"
        } ?: ""
        val keyword = if (options["required"]?.jsonPrimitive?.booleanOrNull == true) "JOIN" else "LEFT JOIN"
        // An expand `select` renames target fields (`{name: customer_name}`); the projection
        // becomes a real column of the join so `customer.customer_name` resolves.
        val projection = (options["select"] as? JsonObject)?.entries?.map { (output, input) ->
            val field = input.jsonPrimitive.contentOrNull ?: output
            "json_extract(data, '$.${sanitize(field)}') AS ${ident(output)}"
        } ?: emptyList()
        val from = if (projection.isEmpty()) {
            "(SELECT * FROM records WHERE collection_id = $targetId) AS $alias"
        } else {
            "(SELECT *, ${projection.joinToString(", ")} FROM records WHERE collection_id = $targetId) AS $alias"
        }
        val source = Source(
            alias,
            relation.target_collection,
            schemaColumns(relation.target_collection) + projection.map { it.substringAfterLast(" AS ").trim('"') },
            false,
            from,
            projection.map { it.substringAfterLast(" AS ").trim('"') }.toSet(),
        )
        sources[name] = source
        expands[name] = source
        return " $keyword ${source.from} ON $condition$filter"
    }

    // ------------------------------------------------------------------ stages

    private fun compileAggregateStage(
        doc: JsonObject,
        ctx: Ctx,
        base: Source,
        sources: Map<String, Source>,
        expands: Map<String, Source>,
        fromSql: String,
        filterSpec: JsonElement?,
    ): Node {
        val groups = parseGroupBy(doc["groupBy"], base)
        if (groups.isEmpty()) throw IllegalArgumentException("'aggregate' needs 'groupBy'")
        val aggregates = (doc["aggregate"] as? JsonObject
            ?: throw IllegalArgumentException("'aggregate' must be an object"))
            .map { (alias, expr) -> alias to compileAggregate(expr, ctx, base, sources, expands) }

        val groupSql = groups.joinToString(", ") { "${it.second} AS ${ident(it.first)}" }
        val aggregateSql = aggregates.joinToString(", ") { "${it.second} AS ${ident(it.first)}" }
        val aliasExprs = LinkedHashMap<String, String>()
        groups.forEach { aliasExprs[it.first] = it.second }
        aggregates.forEach { aliasExprs[it.first] = it.second }

        // SQL text order: projection, then WHERE, then HAVING.
        val predicate = filterSpec?.let { compilePredicate(it, ctx, base, sources, expands) }
        val whereClause = if (predicate != null) " WHERE $predicate" else ""
        val having = doc["having"]?.let {
            " HAVING " + compilePredicate(it, ctx, base, sources, expands, aliasExprs)
        } ?: ""

        val groupBySql = groups.joinToString(", ") { it.second }
        val inner = "SELECT $groupSql, $aggregateSql FROM $fromSql$whereClause" +
            " GROUP BY $groupBySql$having"
        return Node(inner, groups.map { it.first } + aggregates.map { it.first })
    }

    private fun applyWindow(stage: Node, spec: JsonElement, ctx: Ctx): Node {
        val windows = spec as? JsonObject ?: throw IllegalArgumentException("'window' must be an object")
        val expressions = windows.map { (alias, body) -> "${compileWindow(body)} AS ${ident(alias)}" }
        return Node(
            "SELECT *, ${expressions.joinToString(", ")} FROM (${stage.sql}) w",
            stage.columns + windows.keys,
        )
    }

    private fun applySelect(stage: Node, spec: JsonElement, ctx: Ctx): Node {
        val source = Source("s", null, stage.columns, true, "")
        val (selectSql, columns) = compileSelect(spec, ctx, source, mapOf("" to source), emptyMap(), null)
        return Node("SELECT $selectSql FROM (${stage.sql}) s", columns)
    }

    private fun compileWindow(spec: JsonElement): String {
        val obj = spec as? JsonObject ?: throw IllegalArgumentException("window entry must be an object")
        val fn = obj["fn"]?.jsonPrimitive?.contentOrNull
            ?: throw IllegalArgumentException("window entry needs 'fn'")
        val field = obj["field"]?.jsonPrimitive?.contentOrNull
        val partition = (obj["partitionBy"] as? JsonArray)?.takeIf { it.isNotEmpty() }?.joinToString(", ") {
            "w.${ident(it.jsonPrimitive.content)}"
        }
        val order = (obj["orderBy"] as? JsonArray)?.takeIf { it.isNotEmpty() }?.joinToString(", ") { entry ->
            val pair = (entry as? JsonObject)?.entries?.firstOrNull()
                ?: throw IllegalArgumentException("window 'orderBy' entries are {field: dir}")
            "w.${ident(pair.key)} ${direction(pair.value)}"
        }
        val frame = (obj["frame"] as? JsonObject)?.let {
            val preceding = it.long("preceding") ?: 0L
            val following = it.long("following") ?: 0L
            val start = if (preceding == 0L) "CURRENT ROW" else "$preceding PRECEDING"
            val end = if (following == 0L) "CURRENT ROW" else "$following FOLLOWING"
            "ROWS BETWEEN $start AND $end"
        }
        val body = when (fn.lowercase()) {
            "row_number" -> "ROW_NUMBER()"
            "rank" -> "RANK()"
            "dense_rank" -> "DENSE_RANK()"
            "ntile" -> "NTILE(${obj["buckets"]?.jsonPrimitive?.longOrNull ?: 4L})"
            "lag" -> "LAG(w.${ident(requireField(field))}, ${obj["offset"]?.jsonPrimitive?.longOrNull ?: 1L})"
            "lead" -> "LEAD(w.${ident(requireField(field))}, ${obj["offset"]?.jsonPrimitive?.longOrNull ?: 1L})"
            "first_value" -> "FIRST_VALUE(w.${ident(requireField(field))})"
            "last_value" -> "LAST_VALUE(w.${ident(requireField(field))})"
            else -> "${fn.uppercase()}(${field?.let { "w.${ident(it)}" } ?: "*"})"
        }
        val parts = listOfNotNull(
            partition?.let { "PARTITION BY $it" },
            order?.let { "ORDER BY $it" },
            frame,
        )
        return "($body OVER (${parts.joinToString(" ")}))"
    }

    private fun requireField(field: String?): String =
        field ?: throw IllegalArgumentException("this window function needs 'field'")

    // ------------------------------------------------------------------ projections

    private fun compileSelect(
        spec: JsonElement?,
        ctx: Ctx,
        base: Source,
        sources: Map<String, Source>,
        expands: Map<String, Source>,
        aliasExprs: Map<String, String>?,
    ): Pair<String, List<String>> {
        if (spec == null || spec is JsonNull) {
            if (base.isCte) return "${base.alias}.*" to base.columns
            return listOf(
                "${base.alias}.id AS id",
                "${base.alias}.data AS data",
                "${base.alias}.created AS created",
                "${base.alias}.updated AS updated",
            ).joinToString(", ") to listOf("id", "data", "created", "updated")
        }
        if (spec is JsonObject) {
            val entries = spec.entries.map { (alias, expr) ->
                "${compileExpr(expr, ctx, base, sources, expands, aliasExprs)} AS ${ident(alias)}" to alias
            }
            return entries.joinToString(", ") { it.first } to entries.map { it.second }
        }
        if (spec is JsonArray) {
            val entries = spec.mapIndexed { index, entry ->
                when (entry) {
                    is JsonPrimitive -> {
                        val alias = entry.content.substringAfterLast('.')
                        "${compileExpr(entry, ctx, base, sources, expands, aliasExprs)} AS ${ident(alias)}" to alias
                    }
                    is JsonObject -> {
                        val expr = entry["expr"] ?: entry["field"]
                            ?: throw IllegalArgumentException("select entry needs 'expr' or 'field'")
                        val alias = entry["as"]?.jsonPrimitive?.contentOrNull
                            ?: entry["field"]?.jsonPrimitive?.contentOrNull?.substringAfterLast('.')
                            ?: "col$index"
                        "${compileExpr(expr, ctx, base, sources, expands, aliasExprs)} AS ${ident(alias)}" to alias
                    }
                    else -> throw IllegalArgumentException("Unsupported select entry $entry")
                }
            }
            return entries.joinToString(", ") { it.first } to entries.map { it.second }
        }
        throw IllegalArgumentException("'select' must be an object or an array")
    }

    private fun parseGroupBy(spec: JsonElement?, base: Source): List<Pair<String, String>> {
        val array = spec as? JsonArray ?: return emptyList()
        return array.mapIndexed { index, entry ->
            when (entry) {
                is JsonPrimitive -> {
                    val name = entry.content
                    name to fieldExpression(base, name)
                }
                is JsonObject -> {
                    val expr = entry["expr"] ?: throw IllegalArgumentException("groupBy entry needs 'expr'")
                    val alias = entry["as"]?.jsonPrimitive?.contentOrNull ?: "group$index"
                    alias to compileStaticExpr(base, expr)
                }
                else -> throw IllegalArgumentException("Unsupported groupBy entry $entry")
            }
        }
    }

    /**
     * `groupBy` runs against the base collection, so a bare name compiles to the collection's
     * JSON accessor without a table alias.
     */
    private fun fieldExpression(base: Source, name: String): String = when (name) {
        "id" -> "${base.alias}.id"
        "created" -> "${base.alias}.created"
        "updated" -> "${base.alias}.updated"
        else -> "json_extract(${base.alias}.data, '$.${sanitize(name)}')"
    }

    private fun compileStaticExpr(base: Source, expr: JsonElement): String = when {
        expr is JsonPrimitive && expr.isString -> fieldExpression(base, expr.content)
        expr is JsonObject && expr.containsKey("\$date_trunc") -> {
            val args = expr["\$date_trunc"]!!.jsonArray
            dateTrunc(args[0].jsonPrimitive.content, fieldExpression(base, args[1].jsonPrimitive.content))
        }
        expr is JsonObject && expr.containsKey("\$year") ->
            dateTrunc("year", fieldExpression(base, expr["\$year"]!!.jsonPrimitive.content))
        expr is JsonObject && expr.containsKey("\$month") ->
            dateTrunc("month", fieldExpression(base, expr["\$month"]!!.jsonPrimitive.content))
        else -> throw IllegalArgumentException("Unsupported groupBy expression $expr")
    }

    // ------------------------------------------------------------------ expressions

    private fun compileExpr(
        expr: JsonElement,
        ctx: Ctx,
        base: Source,
        sources: Map<String, Source>,
        expands: Map<String, Source>,
        aliasExprs: Map<String, String>?,
    ): String {
        if (expr is JsonNull) return "NULL"
        if (expr is JsonPrimitive) {
            if (!expr.isString) return literal(expr)
            aliasExprs?.get(expr.content)?.let { return it }
            return resolveRef(expr.content, base, sources, expands)
        }
        if (expr is JsonArray) {
            return "(" + expr.joinToString(", ") { compileExpr(it, ctx, base, sources, expands, aliasExprs) } + ")"
        }
        val obj = expr as? JsonObject ?: throw IllegalArgumentException("Unsupported expression $expr")
        val (key, value) = obj.entries.firstOrNull() ?: throw IllegalArgumentException("Empty expression")
        return when (key.removePrefix("@").removePrefix("$")) {
            "param" -> bindParam(value, ctx)
            "now" -> bindMillis(clock(), ctx)
            "interval" -> bindMillis(intervalMillis(value), ctx)
            "literal" -> {
                ctx.params.add(value.jsonPrimitive.contentOrNull ?: value.toString())
                "?"
            }
            "raw" -> rawSql(value)
            "ref" -> {
                val ref = value.jsonPrimitive.content
                val cte = ctx.named[ref] ?: throw IllegalArgumentException("Unknown query '@ref $ref'")
                val column = cte.columns.firstOrNull()
                    ?: throw IllegalArgumentException("'@ref $ref' has no columns")
                "(SELECT ${ident(column)} FROM ${cte.ref})"
            }
            "query" -> {
                val node = compileNode(value as? JsonObject ?: throw IllegalArgumentException("@query needs an object"), ctx)
                "(${node.sql})"
            }
            "case" -> compileCase(value, ctx, base, sources, expands, aliasExprs)
            "cast" -> {
                val cast = value as? JsonObject ?: throw IllegalArgumentException("@cast needs an object")
                val to = cast["to"]?.jsonPrimitive?.contentOrNull
                    ?: throw IllegalArgumentException("@cast needs 'to'")
                val inner = cast["value"] ?: throw IllegalArgumentException("@cast needs 'value'")
                "CAST(${compileExpr(inner, ctx, base, sources, expands, aliasExprs)} AS ${castType(to)})"
            }
            "fn" -> compileFunction(value, ctx, base, sources, expands, aliasExprs)
            "values" -> throw IllegalArgumentException("@values is a named query, not an expression")
            else -> if (key.startsWith("$") || key.startsWith("_")) {
                compileOperator(key, value, ctx, base, sources, expands, aliasExprs)
            } else {
                val ref = resolveRef(key, base, sources, expands)
                "($ref = ${compileValue(value, ctx, base, sources, expands)})"
            }
        }
    }

    private fun compileOperator(
        key: String,
        value: JsonElement,
        ctx: Ctx,
        base: Source,
        sources: Map<String, Source>,
        expands: Map<String, Source>,
        aliasExprs: Map<String, String>?,
    ): String {
        val op = key.trim().lowercase().removePrefix("$").removePrefix("_")
        val args = if (value is JsonArray) value else JsonArray(listOf(value))
        fun arg(index: Int): String = compileExpr(
            args.getOrNull(index) ?: throw IllegalArgumentException("$key needs argument ${index + 1}"),
            ctx, base, sources, expands, aliasExprs,
        )
        return when (op) {
            "add", "sub", "mul", "div", "mod" -> {
                if (args.size < 2) throw IllegalArgumentException("$key needs two arguments")
                val sqlOp = mapOf("add" to "+", "sub" to "-", "mul" to "*", "div" to "/", "mod" to "%")[op]
                    ?: throw IllegalArgumentException("Unknown operator '$key'")
                "(" + args.indices.joinToString(" $sqlOp ") { arg(it) } + ")"
            }
            "neg" -> "(-${arg(0)})"
            "not" -> "(NOT ${arg(0)})"
            "eq" -> "(${arg(0)} = ${arg(1)})"
            "ne" -> "(${arg(0)} != ${arg(1)})"
            "gt" -> "(${arg(0)} > ${arg(1)})"
            "gte" -> "(${arg(0)} >= ${arg(1)})"
            "lt" -> "(${arg(0)} < ${arg(1)})"
            "lte" -> "(${arg(0)} <= ${arg(1)})"
            "and" -> "(" + args.joinToString(" AND ") { compileExpr(it, ctx, base, sources, expands, aliasExprs) } + ")"
            "or" -> "(" + args.joinToString(" OR ") { compileExpr(it, ctx, base, sources, expands, aliasExprs) } + ")"
            "round" -> "ROUND(${arg(0)}, ${if (args.size > 1) arg(1) else "0"})"
            "abs" -> "ABS(${arg(0)})"
            "lower" -> "LOWER(${arg(0)})"
            "upper" -> "UPPER(${arg(0)})"
            "length" -> "LENGTH(${arg(0)})"
            "trim" -> "TRIM(${arg(0)})"
            "coalesce" -> "COALESCE(" + args.joinToString(", ") {
                compileExpr(it, ctx, base, sources, expands, aliasExprs)
            } + ")"
            "concat" -> "(" + args.joinToString(" || ") {
                compileExpr(it, ctx, base, sources, expands, aliasExprs)
            } + ")"
            "date_trunc" -> dateTrunc(
                args[0].jsonPrimitive.content,
                compileExpr(args[1], ctx, base, sources, expands, aliasExprs),
            )
            "year", "month", "day" -> dateTrunc(op, arg(0))
            "count", "sum", "avg", "min", "max", "countdistinct" ->
                compileAggregate(JsonObject(mapOf(key to value)), ctx, base, sources, expands)
            else -> throw IllegalArgumentException("Unknown operator '$key'")
        }
    }

    private fun compileFunction(
        spec: JsonElement,
        ctx: Ctx,
        base: Source,
        sources: Map<String, Source>,
        expands: Map<String, Source>,
        aliasExprs: Map<String, String>?,
    ): String {
        val obj = spec as? JsonObject ?: throw IllegalArgumentException("@fn needs {name, args}")
        val name = obj["name"]?.jsonPrimitive?.contentOrNull
            ?: throw IllegalArgumentException("@fn needs 'name'")
        val args = obj["args"] as? JsonArray ?: JsonArray(emptyList())
        return compileOperator("\$$name", args, ctx, base, sources, expands, aliasExprs)
    }

    private fun compileCase(
        spec: JsonElement,
        ctx: Ctx,
        base: Source,
        sources: Map<String, Source>,
        expands: Map<String, Source>,
        aliasExprs: Map<String, String>?,
    ): String {
        val obj = spec as? JsonObject ?: throw IllegalArgumentException("@case needs an object")
        val cases = obj["cases"] as? JsonArray ?: throw IllegalArgumentException("@case needs 'cases'")
        val builder = StringBuilder("CASE")
        for (entry in cases) {
            val caseObj = entry as? JsonObject ?: continue
            val whenExpr = caseObj["when"] ?: throw IllegalArgumentException("@case entry needs 'when'")
            val thenExpr = caseObj["then"] ?: throw IllegalArgumentException("@case entry needs 'then'")
            builder.append(" WHEN ")
                .append(compilePredicate(whenExpr, ctx, base, sources, expands, aliasExprs))
                .append(" THEN ")
                .append(compileCaseValue(thenExpr, ctx, base, sources, expands, aliasExprs))
        }
        obj["else"]?.let {
            builder.append(" ELSE ")
                .append(compileCaseValue(it, ctx, base, sources, expands, aliasExprs))
        }
        return builder.append(" END").toString()
    }

    /** A `@case` branch is a value: a bare string is the literal, not a column reference. */
    private fun compileCaseValue(
        expr: JsonElement,
        ctx: Ctx,
        base: Source,
        sources: Map<String, Source>,
        expands: Map<String, Source>,
        aliasExprs: Map<String, String>?,
    ): String {
        if (expr is JsonPrimitive && expr.isString) {
            ctx.params.add(expr.content)
            return "?"
        }
        return compileExpr(expr, ctx, base, sources, expands, aliasExprs)
    }

    private fun compileAggregate(
        expr: JsonElement,
        ctx: Ctx,
        base: Source,
        sources: Map<String, Source>,
        expands: Map<String, Source>,
    ): String {
        val obj = expr as? JsonObject ?: throw IllegalArgumentException("aggregate needs an operator")
        val (key, value) = obj.entries.first()
        val op = key.trim().lowercase().removePrefix("$")
        if (value is JsonPrimitive && value.isString && value.content == "*") {
            if (op != "count") throw IllegalArgumentException("'*' is only valid for \$count")
            return "COUNT(*)"
        }
        val argument = compileExpr(value, ctx, base, sources, expands, null)
        return when (op) {
            "sum" -> "SUM(CAST($argument AS REAL))"
            "avg" -> "AVG(CAST($argument AS REAL))"
            "min" -> "MIN($argument)"
            "max" -> "MAX($argument)"
            "count" -> "COUNT($argument)"
            "countdistinct" -> "COUNT(DISTINCT $argument)"
            else -> throw IllegalArgumentException("Unknown aggregate '$key'")
        }
    }

    // ------------------------------------------------------------------ predicates

    private fun compilePredicate(
        spec: JsonElement,
        ctx: Ctx,
        base: Source,
        sources: Map<String, Source>,
        expands: Map<String, Source>,
        aliasExprs: Map<String, String>? = null,
    ): String {
        if (spec is JsonArray) {
            if (spec.isEmpty()) return "1=1"
            return "(" + spec.joinToString(" AND ") {
                compilePredicate(it, ctx, base, sources, expands, aliasExprs)
            } + ")"
        }
        if (spec is JsonPrimitive) {
            return "(${compileExpr(spec, ctx, base, sources, expands, aliasExprs)})"
        }
        val obj = spec as? JsonObject ?: throw IllegalArgumentException("Unsupported filter $spec")
        if (obj.isEmpty()) return "1=1"
        val parts = mutableListOf<String>()
        for ((key, value) in obj) {
            when (key.lowercase()) {
                "\$and", "and" -> {
                    val items = value as? JsonArray ?: throw IllegalArgumentException("$key needs an array")
                    parts.add("(" + items.joinToString(" AND ") {
                        compilePredicate(it, ctx, base, sources, expands, aliasExprs)
                    } + ")")
                }
                "\$or", "or" -> {
                    val items = value as? JsonArray ?: throw IllegalArgumentException("$key needs an array")
                    parts.add("(" + items.joinToString(" OR ") {
                        compilePredicate(it, ctx, base, sources, expands, aliasExprs)
                    } + ")")
                }
                "\$not", "not" -> parts.add("(NOT ${compilePredicate(value, ctx, base, sources, expands, aliasExprs)})")
                "\$expr" -> parts.add("(${compileExpr(value, ctx, base, sources, expands, aliasExprs)})")
                else -> if (key.startsWith("$") || key.startsWith("_")) {
                    // A bare operator object is an expression (`@case.when: {"$lt": […]}`),
                    // not a field whose name begins with `$`.
                    parts.add("(${compileExpr(obj, ctx, base, sources, expands, aliasExprs)})")
                } else {
                    parts.add(compileFieldCondition(key, value, ctx, base, sources, expands, aliasExprs))
                }
            }
        }
        return if (parts.size == 1) parts[0] else "(" + parts.joinToString(" AND ") + ")"
    }

    private fun compileFieldCondition(
        name: String,
        spec: JsonElement,
        ctx: Ctx,
        base: Source,
        sources: Map<String, Source>,
        expands: Map<String, Source>,
        aliasExprs: Map<String, String>?,
    ): String {
        val field = resolveField(name, base, sources, expands, aliasExprs)
        val column = if (field.numeric) "CAST(${field.sql} AS REAL)" else field.sql
        val operators = spec as? JsonObject
        val operatorKey = operators?.entries?.firstOrNull()?.key
        if (operators == null || operatorKey == null || !isOperator(operatorKey)) {
            return "$column = ${compileValue(spec, ctx, base, sources, expands)}"
        }
        val value = operators.entries.first().value
        return when (operatorKey.trim().lowercase().removePrefix("$").removePrefix("_")) {
            "ref" -> "$column = ${resolveRef(value.jsonPrimitive.content, base, sources, expands)}"
            "eq" -> "$column = ${compileValue(value, ctx, base, sources, expands)}"
            "neq", "ne" -> "$column != ${compileValue(value, ctx, base, sources, expands)}"
            "gt" -> "$column > ${compileValue(value, ctx, base, sources, expands)}"
            "gte" -> "$column >= ${compileValue(value, ctx, base, sources, expands)}"
            "lt" -> "$column < ${compileValue(value, ctx, base, sources, expands)}"
            "lte" -> "$column <= ${compileValue(value, ctx, base, sources, expands)}"
            "like" -> "$column LIKE ${compileValue(value, ctx, base, sources, expands)}"
            "contains" -> "$column LIKE '%' || ${compileValue(value, ctx, base, sources, expands)} || '%'"
            "null" -> if (value.jsonPrimitive.booleanOrNull == false) "$column IS NOT NULL" else "$column IS NULL"
            "notnull" -> "$column IS NOT NULL"
            "between" -> {
                val bounds = value as? JsonArray
                if (bounds == null || bounds.size != 2) {
                    throw IllegalArgumentException("\$between needs a [low, high] pair")
                }
                "$column BETWEEN ${compileValue(bounds[0], ctx, base, sources, expands)}" +
                    " AND ${compileValue(bounds[1], ctx, base, sources, expands)}"
            }
            "in" -> compileIn(column, value, ctx, base, sources, expands, negate = false)
            "nin" -> compileIn(column, value, ctx, base, sources, expands, negate = true)
            "anyin", "allin", "nonein" -> compileArrayMembership(field, operatorKey, value, ctx)
            else -> throw IllegalArgumentException("Unknown filter operator '$operatorKey'")
        }
    }

    private fun compileIn(
        column: String,
        value: JsonElement,
        ctx: Ctx,
        base: Source,
        sources: Map<String, Source>,
        expands: Map<String, Source>,
        negate: Boolean,
    ): String {
        if (value is JsonObject && value.hasDirective("ref")) {
            val ref = value.directive("ref")!!.jsonPrimitive.content
            val cte = ctx.named[ref] ?: throw IllegalArgumentException("Unknown query '@ref $ref'")
            val target = cte.columns.firstOrNull()
                ?: throw IllegalArgumentException("'@ref $ref' has no columns")
            return if (negate) {
                // $nin(@ref) is NOT EXISTS, never NOT IN: a NULL in the referenced set would
                // make NOT IN silently drop every row.
                "NOT EXISTS (SELECT 1 FROM ${cte.ref} n WHERE n.${ident(target)} = $column)"
            } else {
                "$column IN (SELECT ${ident(target)} FROM ${cte.ref})"
            }
        }
        if (value is JsonObject && value.hasDirective("query")) {
            val node = compileNode(value.directive("query") as? JsonObject
                ?: throw IllegalArgumentException("@query needs an object"), ctx)
            return if (negate) "$column NOT IN (${node.sql})" else "$column IN (${node.sql})"
        }
        if (value is JsonObject && value.hasDirective("param")) {
            val resolved = resolveParam(value.directive("param")!!, ctx)
            if (resolved is JsonArray) return bindList(column, resolved, ctx, negate)
        }
        val items = value as? JsonArray ?: return if (negate) {
            "$column != ${compileValue(value, ctx, base, sources, expands)}"
        } else {
            "$column = ${compileValue(value, ctx, base, sources, expands)}"
        }
        return bindList(column, items, ctx, negate)
    }

    private fun bindList(column: String, items: JsonArray, ctx: Ctx, negate: Boolean): String {
        if (items.isEmpty()) return if (negate) "1=1" else "1=0"
        val placeholders = items.joinToString(", ") {
            ctx.params.add(sqlValue(it))
            "?"
        }
        return "$column ${if (negate) "NOT IN" else "IN"} ($placeholders)"
    }

    private fun compileArrayMembership(
        field: FieldRef,
        operatorKey: String,
        value: JsonElement,
        ctx: Ctx,
    ): String {
        val items = when {
            value is JsonArray -> value
            value is JsonObject && value.containsKey("@param") -> {
                resolveParam(value["@param"]!!, ctx) as? JsonArray
                    ?: throw IllegalArgumentException("$operatorKey needs an array parameter")
            }
            else -> throw IllegalArgumentException("$operatorKey needs an array")
        }
        if (items.isEmpty()) {
            return if (operatorKey.contains("any", true)) "1=0" else "1=1"
        }
        val placeholders = items.joinToString(", ") {
            ctx.params.add(sqlValue(it))
            "?"
        }
        val matching = "SELECT 1 FROM json_each(${field.json}) WHERE json_each.value IN ($placeholders)"
        return when {
            operatorKey.contains("any", true) -> "EXISTS ($matching)"
            operatorKey.contains("none", true) -> "NOT EXISTS ($matching)"
            else -> {
                val wanted = items.mapNotNull { it.jsonPrimitive.contentOrNull }.distinct().size
                "(SELECT COUNT(DISTINCT json_each.value) FROM json_each(${field.json}) " +
                    "WHERE json_each.value IN ($placeholders)) = $wanted"
            }
        }
    }

    private fun isOperator(key: String): Boolean {
        val op = key.trim().lowercase().removePrefix("$").removePrefix("_")
        return op in OPERATORS
    }

    // ------------------------------------------------------------------ values

    private fun compileValue(
        value: JsonElement,
        ctx: Ctx,
        base: Source,
        sources: Map<String, Source>,
        expands: Map<String, Source>,
    ): String {
        if (value is JsonObject) {
            return when {
                value.hasDirective("param") -> bindParam(value.directive("param")!!, ctx)
                value.hasDirective("now") -> bindMillis(clock(), ctx)
                value.hasDirective("interval") -> bindMillis(intervalMillis(value.directive("interval")!!), ctx)
                value.hasDirective("ref") -> resolveRef(
                    value.directive("ref")!!.jsonPrimitive.content, base, sources, expands,
                )
                value.hasDirective("query") -> {
                    val node = compileNode(value.directive("query") as? JsonObject
                        ?: throw IllegalArgumentException("@query needs an object"), ctx)
                    "(${node.sql})"
                }
                value.hasDirective("literal") -> {
                    ctx.params.add(value.directive("literal")!!.jsonPrimitive.contentOrNull ?: "")
                    "?"
                }
                else -> {
                    ctx.params.add(value.toString())
                    "?"
                }
            }
        }
        if (value is JsonArray) {
            ctx.params.add(value.toString())
            return "?"
        }
        ctx.params.add(sqlValue(value))
        return "?"
    }

    private fun bindParam(spec: JsonElement, ctx: Ctx): String {
        val name = spec.jsonPrimitive.content
        val resolved = resolveParam(spec, ctx)
        return when {
            resolved is JsonObject && resolved.hasDirective("now") -> bindMillis(clock(), ctx)
            resolved is JsonObject && resolved.hasDirective("interval") ->
                bindMillis(intervalMillis(resolved.directive("interval")!!), ctx)
            resolved is JsonArray -> throw IllegalArgumentException(
                "Parameter '$name' is an array; use it with \$in / \$anyIn",
            )
            else -> {
                ctx.params.add(sqlValue(resolved))
                "?"
            }
        }
    }

    private fun resolveParam(spec: JsonElement, ctx: Ctx): JsonElement {
        val name = spec.jsonPrimitive.content
        return ctx.paramsDoc[name]
            ?: throw IllegalArgumentException("Unknown parameter '$name'")
    }

    private fun bindMillis(millis: Long, ctx: Ctx): String {
        // `records.created/updated` are epoch-millisecond text, so time bounds bind as text;
        // an integer bound would compare as INTEGER < TEXT in SQLite and always be true.
        ctx.params.add(millis.toString())
        return "?"
    }

    private fun intervalMillis(spec: JsonElement): Long {
        val obj = spec as? JsonObject ?: throw IllegalArgumentException("@interval needs an object")
        val unit = obj["unit"]?.jsonPrimitive?.contentOrNull
            ?: throw IllegalArgumentException("@interval needs 'unit'")
        val amount = obj["amount"]?.jsonPrimitive?.longOrNull
            ?: throw IllegalArgumentException("@interval needs 'amount'")
        val anchor = obj["anchor"]?.let {
            if (it is JsonObject && it.containsKey("@now")) clock() else it.jsonPrimitive.longOrNull
        } ?: clock()
        val base = Instant.ofEpochMilli(anchor).atZone(ZoneOffset.UTC)
        val shifted = when (unit.lowercase()) {
            "year" -> base.plusYears(amount)
            "month" -> base.plusMonths(amount)
            "week" -> base.plusWeeks(amount)
            "day" -> base.plusDays(amount)
            "hour" -> base.plusHours(amount)
            "minute" -> base.plusMinutes(amount)
            else -> base.plusSeconds(amount)
        }
        return shifted.toInstant().toEpochMilli()
    }

    // ------------------------------------------------------------------ named queries

    private fun registerNamed(name: String, spec: JsonElement, ctx: Ctx) {
        val doc = spec as? JsonObject
            ?: throw IllegalArgumentException("Query '$name' must be an object")
        val cte = when {
            doc.hasDirective("recursive") -> compileRecursive(name, doc.directive("recursive")!!, ctx)
            doc.hasDirective("values") -> valuesCte(name, doc.directive("values")!!, ctx)
            setOpKey(doc) != null -> {
                val node = compileSetOp(doc, ctx)
                Cte(ident(name), ident(name), node.sql, node.columns)
            }
            else -> {
                val node = compileNode(doc, ctx)
                Cte(ident(name), ident(name), node.sql, node.columns)
            }
        }
        ctx.ctes.add(cte)
        ctx.named[name] = cte
    }

    private fun compileRecursive(name: String, spec: JsonElement, ctx: Ctx): Cte {
        val obj = spec as? JsonObject ?: throw IllegalArgumentException("@recursive needs an object")
        val baseDoc = obj["base"] as? JsonObject ?: throw IllegalArgumentException("@recursive needs 'base'")
        val stepDoc = obj["step"] as? JsonObject ?: throw IllegalArgumentException("@recursive needs 'step'")
        val base = compileNode(baseDoc, ctx)

        // The step joins the CTE being defined, so it must resolve before the step compiles.
        ctx.named[name] = Cte(ident(name), ident(name), "", base.columns)
        val step = compileNode(stepDoc, ctx)
        ctx.recursive = true

        val unionAll = obj["unionAll"]?.jsonPrimitive?.booleanOrNull ?: true
        val columns = if (base.columns.isNotEmpty()) base.columns else step.columns
        return Cte(
            ident(name),
            ident(name),
            "${base.sql} ${if (unionAll) "UNION ALL" else "UNION"} ${step.sql}",
            columns,
        )
    }

    private fun valuesCte(name: String, spec: JsonElement, ctx: Ctx): Cte {
        val obj = spec as? JsonObject ?: throw IllegalArgumentException("@values needs an object")
        val columns = (obj["columns"] as? JsonArray)?.map { it.jsonPrimitive.content }
            ?: throw IllegalArgumentException("@values needs 'columns'")
        val rows = obj["rows"] as? JsonArray ?: throw IllegalArgumentException("@values needs 'rows'")
        val placeholders = columns.joinToString(", ") { "?" }
        val values = rows.joinToString(", ") { row ->
            val items = row as? JsonArray ?: throw IllegalArgumentException("@values rows are arrays")
            require(items.size == columns.size) { "@values row width must match 'columns'" }
            items.forEach { ctx.params.add(sqlValue(it)) }
            "($placeholders)"
        }
        val decl = "${ident(name)}(${columns.joinToString(", ") { ident(it) }})"
        return Cte(ident(name), decl, "VALUES $values", columns)
    }

    private fun setOpKey(doc: JsonObject): String? = SET_OPS.firstOrNull { doc.containsKey(it) }

    private fun compileSetOp(doc: JsonObject, ctx: Ctx): Node {
        val key = setOpKey(doc) ?: throw IllegalArgumentException("Missing set operator")
        val raw = doc[key]!!
        val parts = when (raw) {
            is JsonArray -> raw
            is JsonObject -> JsonArray(listOf(raw))
            else -> throw IllegalArgumentException("'$key' needs a query or an array of queries")
        }
        val sqlOp = when {
            key.contains("unionAll", true) || key.contains("union_all", true) -> " UNION ALL "
            key.contains("union", true) -> " UNION "
            key.contains("intersect", true) -> " INTERSECT "
            else -> " EXCEPT "
        }
        val nodes = parts.map {
            compileNode(it as? JsonObject ?: throw IllegalArgumentException("'$key' entries must be objects"), ctx)
        }
        if (nodes.isEmpty()) throw IllegalArgumentException("'$key' needs at least one query")
        val columns = nodes.first().columns
        return Node(nodes.joinToString(sqlOp) { "SELECT * FROM (${it.sql})" }, columns)
    }

    // ------------------------------------------------------------------ helpers

    private fun resolveField(
        name: String,
        base: Source,
        sources: Map<String, Source>,
        expands: Map<String, Source>,
        aliasExprs: Map<String, String>?,
    ): FieldRef {
        aliasExprs?.get(name)?.let { return FieldRef(it, it, false) }
        val dot = name.indexOf('.')
        if (dot > 0) {
            val prefix = name.substring(0, dot)
            val field = name.substring(dot + 1)
            val source = expands[prefix] ?: sources[prefix]
                ?: throw IllegalArgumentException("Unknown source '$prefix' in '$name'")
            return fieldRef(source, field)
        }
        return fieldRef(base, name)
    }

    private fun resolveRef(
        name: String,
        base: Source,
        sources: Map<String, Source>,
        expands: Map<String, Source>,
    ): String = resolveField(name, base, sources, expands, null).sql

    private fun fieldRef(source: Source, field: String): FieldRef {
        val numeric = source.collection?.let { schemaOf(it)?.fields?.get(field)?.type == FieldType.NUMBER }
            ?: false
        if (field == "id") return FieldRef("${source.alias}.id", "${source.alias}.id", false)
        if (field == "created") return FieldRef("${source.alias}.created", "${source.alias}.created", false)
        if (field == "updated") return FieldRef("${source.alias}.updated", "${source.alias}.updated", false)
        if (field in source.projected) {
            val column = "${source.alias}.${ident(field)}"
            return FieldRef(column, column, false)
        }
        return if (source.isCte) {
            val column = ident(field)
            FieldRef("${source.alias}.$column", "${source.alias}.$column", numeric)
        } else {
            val json = "json_extract(${source.alias}.data, '$.${sanitize(field)}')"
            FieldRef(json, json, numeric)
        }
    }

    private fun schemaColumns(name: String): List<String> {
        val schema = schemaOf(name) ?: return listOf("id", "created", "updated")
        return listOf("id") + schema.fields.keys + schema.relations.keys + listOf("created", "updated")
    }

    private fun compileOrderBy(doc: JsonObject): String? {
        val array = doc["orderBy"] as? JsonArray
        if (array != null) {
            return array.joinToString(", ") { entry ->
                val pair = (entry as? JsonObject)?.entries?.firstOrNull()
                    ?: throw IllegalArgumentException("orderBy entries are {field: dir}")
                "r.${ident(pair.key)} ${direction(pair.value)}"
            }
        }
        val text = (doc["order_by"] ?: doc["sort"])?.jsonPrimitive?.contentOrNull ?: return null
        val parts = text.split(",").map { it.trim() }.filter { it.isNotEmpty() }
        if (parts.isEmpty()) return null
        return parts.joinToString(", ") { part ->
            val bits = part.split(Regex("\\s+"))
            val field = bits[0].removePrefix("-")
            val desc = bits.getOrNull(1)?.equals("desc", true) == true || bits[0].startsWith("-")
            "r.${ident(field)} ${if (desc) "DESC" else "ASC"}"
        }
    }

    private fun direction(value: JsonElement): String =
        if (value.jsonPrimitive.contentOrNull?.equals("desc", true) == true) "DESC" else "ASC"

    private fun dateTrunc(unit: String, expr: String): String {
        val format = when (unit.lowercase()) {
            "year" -> "%Y-01-01 00:00:00"
            "month" -> "%Y-%m-01 00:00:00"
            "day" -> "%Y-%m-%d 00:00:00"
            "hour" -> "%Y-%m-%d %H:00:00"
            "minute" -> "%Y-%m-%d %H:%M:00"
            else -> "%Y-%m-%d %H:%M:%S"
        }
        return "strftime('$format', CAST($expr AS INTEGER) / 1000, 'unixepoch')"
    }

    private fun castType(name: String): String = when (name.lowercase()) {
        "int", "integer", "bigint", "long" -> "INTEGER"
        "real", "double", "float", "numeric", "decimal", "number" -> "REAL"
        "text", "string" -> "TEXT"
        "blob" -> "BLOB"
        else -> throw IllegalArgumentException("Unsupported cast type '$name'")
    }

    private fun rawSql(spec: JsonElement): String = when (spec) {
        is JsonObject -> spec["sql"]?.jsonPrimitive?.contentOrNull
            ?: throw IllegalArgumentException("@raw needs 'sql'")
        else -> spec.jsonPrimitive.contentOrNull ?: throw IllegalArgumentException("@raw needs 'sql'")
    }

    private fun literal(value: JsonPrimitive): String = when {
        value.booleanOrNull != null -> if (value.boolean) "1" else "0"
        value.longOrNull != null -> value.long.toString()
        value.doubleOrNull != null -> value.double.toString()
        else -> "NULL"
    }

    private fun sqlValue(value: JsonElement): Any? = when (value) {
        is JsonNull -> null
        is JsonPrimitive -> when {
            value.isString -> value.content
            value.booleanOrNull != null -> if (value.boolean) 1L else 0L
            value.longOrNull != null -> value.long
            value.doubleOrNull != null -> value.double
            else -> value.content
        }
        else -> value.toString()
    }

    private fun JsonObject.hasDirective(name: String): Boolean =
        containsKey("@$name") || containsKey("\$$name")

    private fun JsonObject.directive(name: String): JsonElement? =
        this["@$name"] ?: this["\$$name"]

    private fun ident(name: String): String = "\"" + name.replace("\"", "\"\"") + "\""

    private fun sanitize(field: String): String = field.replace("'", "''")

    private fun JsonObject.long(field: String): Long? =
        (this[field] as? JsonPrimitive)?.longOrNull

    private companion object {
        val SET_OPS = listOf(
            "@union", "@unionAll", "@union_all", "@intersect", "@except",
            "\$union", "\$unionAll", "\$union_all", "\$intersect", "\$except",
            "union", "unionAll", "union_all", "intersect", "except",
        )
        val OPERATORS = setOf(
            "eq", "neq", "ne", "gt", "gte", "lt", "lte", "like", "contains",
            "null", "notnull", "between", "in", "nin", "anyin", "allin", "nonein", "ref",
        )
    }
}
