package engine.db

import engine.db.models.BalanceRule
import engine.db.models.CanonicalView
import engine.db.models.CollectionSchema
import engine.db.models.FieldType
import engine.db.models.Record
import engine.tools.codec.Base45
import java.math.BigDecimal
import java.math.RoundingMode
import java.security.MessageDigest
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/**
 * Interpreter for the declarative parts of a collection schema.
 *
 * Nothing here knows what a product, an order or a receipt is. Validation, aggregate
 * roll-ups, scanned-value lookups, delete guards and canonical transfer packing all read
 * their rules from the workspace schema, so a new workspace is data, not code.
 */
object SchemaOps {

    private const val SEPARATOR = '|'

    data class Upsert(val id: String, val data: JsonObject, val errors: Map<String, String>) {
        val ok: Boolean get() = errors.isEmpty()
    }

    data class Packed(
        val headerId: String,
        val payload: String,
        val checksum: String,
        val chunks: List<String>,
        val chunkBytes: Int
    )

    data class Unpacked(
        val ok: Boolean,
        val payload: String?,
        val checksumOk: Boolean,
        val missing: List<Int>,
        val reason: String?
    )

    data class Appended(val accepted: Boolean, val corrupt: Boolean, val chunks: List<String>, val reason: String?)

    // ---------------------------------------------------------------- validation

    fun validate(
        engine: ApexKitDatabaseEngine,
        collection: String,
        schema: CollectionSchema,
        data: JsonObject,
        existingId: String? = null
    ): Map<String, String> {
        val errors = linkedMapOf<String, String>()
        for ((name, field) in schema.fields) {
            val raw = data[name]
            if (field.required && !field.auto && (raw == null || raw is JsonNull)) {
                errors[name] = "Required"
                continue
            }
            if (raw == null || raw is JsonNull) continue
            val text = raw.jsonPrimitive.contentOrNull ?: ""
            when (field.type) {
                FieldType.NUMBER -> {
                    val number = raw.jsonPrimitive.doubleOrNull
                    if (number == null) {
                        errors[name] = "Must be a number"
                    } else {
                        field.min?.let { if (number < it) errors[name] = "Must be at least ${trim(it)}" }
                        field.max?.let { if (number > it) errors[name] = "Must be at most ${trim(it)}" }
                    }
                }
                FieldType.BOOLEAN -> if (raw.jsonPrimitive.booleanOrNull == null) errors[name] = "Must be true or false"
                FieldType.SELECT -> field.options?.let { allowed ->
                    if (allowed.isNotEmpty() && text !in allowed) errors[name] = "Choose one of ${allowed.joinToString()}"
                }
                else -> {
                    field.min_length?.let { if (text.length < it) errors[name] = "Too short" }
                    field.max_length?.let { if (text.length > it) errors[name] = "Use $it characters or fewer" }
                    field.pattern?.let { pattern ->
                        if (text.isNotEmpty() && !Regex(pattern).matches(text)) errors[name] = "Invalid format"
                    }
                }
            }
        }
        for ((name, field) in schema.fields) {
            if (field.unique != true) continue
            val value = data[name]?.jsonPrimitive?.contentOrNull ?: continue
            if (value.isBlank()) continue
            val clash = engine.queryRecords(collection, listOf(QueryFilter(name, "=", value)), limit = 2)
                .firstOrNull { it.id != existingId }
            if (clash != null) errors[name] = "Already in use"
        }
        return errors
    }

    fun upsert(engine: ApexKitDatabaseEngine, collection: String, data: JsonObject, id: String? = null): Upsert {
        val col = engine.getCollection(collection) ?: error("Collection '$collection' not found")
        val schema = col.schema ?: CollectionSchema()
        val targetId = id?.takeIf { it.isNotBlank() }
            ?: data["id"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
        val errors = validate(engine, collection, schema, data, targetId)
        if (errors.isNotEmpty()) return Upsert(targetId ?: "", data, errors)
        val resolved = if (targetId.isNullOrBlank()) engine.insertRecord(collection, data)
        else engine.updateRecord(collection, targetId, data)
        val stored = engine.queryRecords(collection, listOf(QueryFilter("id", "=", resolved)), limit = 1)
            .firstOrNull()?.data ?: data
        return Upsert(resolved, stored, emptyMap())
    }

    // ---------------------------------------------------------------- aggregates

    /**
     * Recomputes every declared roll-up for [id] from its child rows and writes the header.
     * This is the only place totals are produced, so a card can never drift from the rows.
     */
    fun commit(engine: ApexKitDatabaseEngine, collection: String, id: String): Map<String, Any?> {
        val col = engine.getCollection(collection) ?: error("Collection '$collection' not found")
        val schema = col.schema ?: CollectionSchema()
        // The roll-ups, every linked balance delta and the status write are one transaction: a
        // rule that rejects the second child must leave the first child's balance untouched.
        engine.driver.beginTransaction()
        try {
            val values = recompute(engine, collection, id, enforceCommitRules = true)
            applyBalancesOnCommit(engine, schema, id)
            val status = schema.aggregates.mapNotNull { it.commit_status }.firstOrNull()
            if (status != null) {
                engine.updateRecord(collection, id, buildJsonObject { put("status", status) })
            }
            engine.driver.setTransactionSuccessful()
            return values + (status?.let { mapOf("status" to it) } ?: emptyMap())
        } finally {
            engine.driver.endTransaction()
        }
    }

    /**
     * Applies each declared balance delta for a committing header.
     *
     * A child row holds a merge key (a sku, a seat number, an account) rather than the target
     * record's id, and the engine has no loop action, so the delta can only be applied here —
     * inside the commit transaction, once, from the children that survived the write checks.
     */
    private fun applyBalancesOnCommit(
        engine: ApexKitDatabaseEngine,
        parentSchema: CollectionSchema,
        parentId: String
    ) {
        for (agg in parentSchema.aggregates) {
            val childAppend = engine.getCollection(agg.target)?.schema?.append ?: continue
            val rule = childAppend.balance ?: continue
            if (!rule.apply_on_commit) continue

            val children = engine.queryRecords(
                agg.target,
                listOf(QueryFilter(agg.foreign_field, "=", parentId)),
                limit = 1000
            )
            for (child in children) {
                val key = child.data[childAppend.merge_key]?.jsonPrimitive?.contentOrNull ?: continue
                val delta = child.data[childAppend.quantity_field]?.jsonPrimitive?.doubleOrNull ?: continue
                if (delta <= 0.0) continue

                val target = engine.queryRecords(
                    rule.collection,
                    listOf(QueryFilter(rule.match_field, "=", key)),
                    limit = 1
                ).firstOrNull() ?: error("No '${rule.collection}' record matches ${rule.match_field}='$key'")

                val current = target.data[rule.value_field]?.jsonPrimitive?.doubleOrNull ?: 0.0
                val next = if (rule.mode.equals("increment", ignoreCase = true)) {
                    current + delta
                } else {
                    current - delta
                }
                rule.min?.let { lower ->
                    if (next < lower) error(balanceMessage(rule, current - lower, key))
                }
                rule.max?.let { upper ->
                    if (next > upper) error(balanceMessage(rule, upper - current, key))
                }
                val value: Number = if (next == next.toLong().toDouble()) next.toLong() else next
                engine.updateRecord(rule.collection, target.id, buildJsonObject { put(rule.value_field, value) })
            }
        }
    }

    /** The workspace's own wording for a rejected delta, with `{available}` and `{key}` filled. */
    private fun balanceMessage(rule: BalanceRule, available: Double, key: String): String {
        val template = rule.message ?: "Value exceeds limit ({available} available for '{key}')"
        return template.replace("{available}", trim(available)).replace("{key}", key)
    }

    /** Rejects an append / quantity that would take the linked balance out of its bounds. */
    private fun checkBalance(
        engine: ApexKitDatabaseEngine,
        rule: BalanceRule,
        key: String,
        delta: Double
    ) {
        if (!rule.enforce_on_write) return
        val row = engine.queryRecords(
            rule.collection,
            listOf(QueryFilter(rule.match_field, "=", key)),
            limit = 1
        ).firstOrNull() ?: return
        val current = row.data[rule.value_field]?.jsonPrimitive?.doubleOrNull ?: return
        val projected = if (rule.mode.equals("increment", ignoreCase = true)) {
            current + delta
        } else {
            current - delta
        }
        rule.min?.let { lower ->
            if (projected < lower) error(balanceMessage(rule, current - lower, key))
        }
        rule.max?.let { upper ->
            if (projected > upper) error(balanceMessage(rule, upper - current, key))
        }
    }

    /** Writes the declared roll-ups without changing the record's status. */

/** A whole Double as a Long, so a count and a sum of counts share one JSON type. */
private fun whole(value: Any?): Any? = when {
    value is Double && !value.isInfinite() && value == value.toLong().toDouble() -> value.toLong()
    value is Float && !value.isInfinite() && value == value.toLong().toFloat() -> value.toLong()
    else -> value
}

    fun recompute(engine: ApexKitDatabaseEngine, collection: String, id: String): Map<String, Any?> =
        recompute(engine, collection, id, enforceCommitRules = false)

    private fun recompute(
        engine: ApexKitDatabaseEngine,
        collection: String,
        id: String,
        enforceCommitRules: Boolean
    ): Map<String, Any?> {
        val col = engine.getCollection(collection) ?: error("Collection '$collection' not found")
        val schema = col.schema ?: CollectionSchema()
        if (schema.aggregates.isEmpty()) error("Collection '$collection' declares no aggregates")
        val header = engine.queryRecords(collection, listOf(QueryFilter("id", "=", id)), limit = 1)
            .firstOrNull() ?: error("Record '$id' not found")

        val values = linkedMapOf<String, Any?>()
        for (rule in schema.aggregates) {
            val current = header.data["status"]?.jsonPrimitive?.contentOrNull
            if (enforceCommitRules && rule.editable_status.isNotEmpty() && current != null && current !in rule.editable_status) {
                error("This record is ${current.lowercase()} and can no longer change")
            }
            val children = engine.queryRecords(
                rule.target,
                listOf(QueryFilter(rule.foreign_field, "=", id)),
                limit = 1000
            ).map { it.data }
            if (enforceCommitRules && rule.require_non_empty && children.isEmpty()) {
                error("Nothing to commit yet — add something first")
            }
            rule.outputs.forEach { (field, expr) ->
                // A `sum()` answers a Double even when it is a whole number, so the same field was
                // an integer in one document (a seeded row) and a number in the next (a computed
                // one) — and a `json_list` row variable, declared per row index, could not take
                // the second type. Keep whole counts integral so the stored JSON has one type.
                val evaluated = evaluate(expr, children)
                val value = whole(evaluated)
                values[field] = value
                values["${field}_display"] = money((evaluated as? Number)?.toDouble() ?: 0.0)
            }
        }
        val patch = buildJsonObject { values.forEach { (field, value) -> putAny(field, value) } }
        engine.updateRecord(collection, id, patch)
        // The header's own fields (status, direction, ...) belong to the roll-up: a card that
        // binds them from a write result would otherwise read them as absent.
        return header.data.scalars() + values + childProjection(engine, schema, id) +
            mapOf("id" to id)
    }

    /**
     * The canonical view names the child by its payload key (`lines`); the rows live in the
     * collection the aggregate rule targets (`kiosk_order_lines`).
     */
    private fun childCollection(schema: CollectionSchema, view: CanonicalView): String =
        schema.aggregates.firstOrNull { it.foreign_field == view.child_foreign_field }?.target
            ?: view.child
            ?: error("Canonical view declares no child")

    /**
     * Adds the canonical child projection to a record read, so a card that loads an order from
     * SQLite gets the same `lines_json`/`line_count` keys a write returns.
     */
    fun project(
        engine: ApexKitDatabaseEngine,
        collection: String,
        rowId: String,
        base: Map<String, Any?>
    ): Map<String, Any?> {
        val schema = engine.getCollection(collection)?.schema ?: return base
        return base + childProjection(engine, schema, rowId)
    }

    /**
     * Projects the canonical child rows (plus their per-row derived fields) into the write result.
     * A card that renders an order's lines from a `json_list` reads them straight off the write
     * that changed the order, so a write that only returned aggregates left the list empty.
     */
    private fun childProjection(
        engine: ApexKitDatabaseEngine,
        schema: CollectionSchema,
        parentId: String
    ): Map<String, Any?> {
        val view = schema.canonical ?: return emptyMap()
        val childKey = view.child ?: return emptyMap()
        val foreign = view.child_foreign_field
            ?: error("A canonical view with a child must declare child_foreign_field")
        val child = childCollection(schema, view)
        val rows = engine.queryRecords(child, listOf(QueryFilter(foreign, "=", parentId)), limit = 1000)
            .sortedWith(compareBy({ it.created }, { it.id }))
        val json = buildJsonArray {
            rows.forEach { row ->
                add(buildJsonObject {
                    put("id", row.id)
                    view.child_fields.forEach { field -> put(field, row.data[field] ?: JsonNull) }
                    view.child_computed.forEach { (field, expr) -> putAny(field, evaluateRow(expr, row.data)) }
                })
            }
        }
        return mapOf(
            (view.child_json_key ?: "${childKey}_json") to json.toString(),
            (view.child_count_key ?: "${childKey}_count") to rows.size
        )
    }


    // ---------------------------------------------------------------- child lists

    data class ChildWrite(
        val parentId: String,
        val childId: String,
        val child: JsonObject,
        val parent: Map<String, Any?>,
        val removedJson: String
    )

    /**
     * Appends a row to a declared child list: merges by the schema's merge key, sums the
     * quantity, enforces the declared balance rule, then recomputes the parent roll-ups.
     */
    fun appendChild(
        engine: ApexKitDatabaseEngine,
        collection: String,
        parentId: String,
        data: JsonObject
    ): ChildWrite {
        val col = engine.getCollection(collection) ?: error("Collection '$collection' not found")
        val rule = col.schema?.append ?: error("Collection '$collection' is not a child list")
        engine.getCollection(rule.parent) ?: error("Collection '${rule.parent}' not found")

        val quantity = data[rule.quantity_field]?.jsonPrimitive?.doubleOrNull?.toInt() ?: 1
        if (quantity <= 0) error("Quantity must be at least 1")
        val key = data[rule.merge_key]?.jsonPrimitive?.contentOrNull
            ?: error("Missing '${rule.merge_key}'")

        val siblings = engine.queryRecords(
            collection,
            listOf(QueryFilter(rule.parent_field, "=", parentId)),
            limit = 1000
        )
        val existing = siblings.firstOrNull { it.data[rule.merge_key]?.jsonPrimitive?.contentOrNull == key }
        val requested = (existing?.data?.get(rule.quantity_field)?.jsonPrimitive?.doubleOrNull?.toInt() ?: 0) + quantity

        rule.balance?.let { checkBalance(engine, it, key, requested.toDouble()) }

        requireEditableParent(engine, rule.parent, parentId)

        val childId = if (existing == null) {
            engine.insertRecord(
                collection,
                buildJsonObject {
                    data.forEach { (field, value) -> put(field, value) }
                    put(rule.parent_field, parentId)
                    put(rule.quantity_field, requested)
                }
            )
        } else {
            engine.updateRecord(
                collection,
                existing.id,
                buildJsonObject {
                    put(rule.quantity_field, requested)
                    data[rule.merge_key]?.let { put(rule.merge_key, it) }
                }
            )
        }
        val stored = engine.queryRecords(collection, listOf(QueryFilter("id", "=", childId)), limit = 1)
            .firstOrNull()?.data ?: data
        val parent = recompute(engine, rule.parent, parentId)
        return ChildWrite(parentId, childId, stored, parent, "")
    }

    /**
     * Refuses child writes on a parent that is no longer editable.
     *
     * Cards hide their editing controls once an order is committed, but a stale card (or a
     * hand-built action) could still rewrite a submitted total. The schema's
     * `editable_status` is the authority.
     */
    private fun requireEditableParent(
        engine: ApexKitDatabaseEngine,
        parentCollection: String,
        parentId: String
    ) {
        val schema = engine.getCollection(parentCollection)?.schema ?: return
        val editable = schema.aggregates.flatMap { it.editable_status }.toSet()
        if (editable.isEmpty()) return
        val status = engine.queryRecords(
            parentCollection,
            listOf(QueryFilter("id", "=", parentId)),
            limit = 1
        ).firstOrNull()?.data?.get("status")?.jsonPrimitive?.contentOrNull ?: return
        if (status !in editable) {
            error("This record is ${status.lowercase()} and can no longer change")
        }
    }

    /** Sets a child's quantity; zero removes it. Returns the parent's fresh roll-up. */
    fun setChildQuantity(
        engine: ApexKitDatabaseEngine,
        collection: String,
        childId: String,
        quantity: Int
    ): ChildWrite {
        val col = engine.getCollection(collection) ?: error("Collection '$collection' not found")
        val rule = col.schema?.append ?: error("Collection '$collection' is not a child list")
        val child = engine.queryRecords(collection, listOf(QueryFilter("id", "=", childId)), limit = 1)
            .firstOrNull() ?: error("Row '$childId' not found")
        val parentId = child.data[rule.parent_field]?.jsonPrimitive?.contentOrNull
            ?: error("Row '$childId' has no parent")
        requireEditableParent(engine, rule.parent, parentId)
        if (quantity <= 0) {
            engine.deleteRecord(collection, childId)
            return ChildWrite(parentId, childId, child.data, recompute(engine, rule.parent, parentId), child.data.toString())
        }
        val key = child.data[rule.merge_key]?.jsonPrimitive?.contentOrNull
        rule.balance?.let { checkBalance(engine, it, key.orEmpty(), quantity.toDouble()) }
        engine.updateRecord(collection, childId, buildJsonObject { put(rule.quantity_field, quantity) })
        val stored = engine.queryRecords(collection, listOf(QueryFilter("id", "=", childId)), limit = 1)
            .firstOrNull()?.data ?: child.data
        return ChildWrite(parentId, childId, stored, recompute(engine, rule.parent, parentId), "")
    }

    /** Removes a child and returns the removed row, which is the whole undo payload. */
    fun removeChild(engine: ApexKitDatabaseEngine, collection: String, childId: String): ChildWrite {
        val col = engine.getCollection(collection) ?: error("Collection '$collection' not found")
        val rule = col.schema?.append ?: error("Collection '$collection' is not a child list")
        val child = engine.queryRecords(collection, listOf(QueryFilter("id", "=", childId)), limit = 1)
            .firstOrNull() ?: error("Row '$childId' not found")
        val parentId = child.data[rule.parent_field]?.jsonPrimitive?.contentOrNull
            ?: error("Row '$childId' has no parent")
        requireEditableParent(engine, rule.parent, parentId)
        engine.deleteRecord(collection, childId)
        val undo = buildJsonObject {
            child.data.forEach { (field, value) -> put(field, value) }
        }
        return ChildWrite(parentId, childId, child.data, recompute(engine, rule.parent, parentId), undo.toString())
    }

    /**
     * Removes the child a `(parent, merge_key)` pair identifies.
     *
     * A card that lists *catalogue* rows knows `item.sku`, not the `order_lines` row id, so
     * `db.remove_child` accepts the same key `db.append_child` merges on. The key is read from
     * the collection's own `append` rule, never from a field name the caller invents.
     */
    fun removeChildByKey(
        engine: ApexKitDatabaseEngine,
        collection: String,
        parentId: String,
        data: JsonObject
    ): ChildWrite {
        val col = engine.getCollection(collection) ?: error("Collection '$collection' not found")
        val rule = col.schema?.append ?: error("Collection '$collection' is not a child list")
        val key = data[rule.merge_key]?.jsonPrimitive?.contentOrNull?.trim()
            ?: error("Missing '${rule.merge_key}' for '$collection'")
        val existing = engine.queryRecords(
            collection,
            listOf(
                QueryFilter(rule.parent_field, "=", parentId),
                QueryFilter(rule.merge_key, "=", key)
            ),
            limit = 1
        ).firstOrNull() ?: error("No '$collection' row for ${rule.merge_key}='$key'")
        return removeChild(engine, collection, existing.id)
    }

    /** `records.data` as plain Kotlin scalars, matching the shape `EngineRegistry` returns. */
    private fun JsonObject.scalars(): Map<String, Any?> = mapValues { (_, value) ->
        when (value) {
            is JsonPrimitive -> when {
                value.isString -> value.content
                value.content == "true" || value.content == "false" -> value.content.toBoolean()
                value.doubleOrNull != null -> value.doubleOrNull as Any
                else -> value.content
            }
            else -> value.toString()
        }
    }

    // ---------------------------------------------------------------- lookup

    fun lookup(
        engine: ApexKitDatabaseEngine,
        collection: String,
        value: String,
        fieldOverride: String? = null
    ): JsonObject? {
        val col = engine.getCollection(collection) ?: return null
        val rule = col.schema?.lookup
        val needle = value.trim()
        if (needle.isEmpty()) return null
        val candidates = buildList {
            fieldOverride?.let { add(it) }
            rule?.field?.let { add(it) }
            rule?.secondary_field?.let { add(it) }
        }.distinct()
        if (candidates.isEmpty()) return null
        for (field in candidates) {
            val exact = engine.queryRecords(collection, listOf(QueryFilter(field, "=", needle)), limit = 1).firstOrNull()
                ?: engine.queryRecords(collection, listOf(QueryFilter(field, "=", needle.uppercase())), limit = 1).firstOrNull()
                ?: legacyNumericMatch(engine, collection, field, needle)
            if (exact != null) {
                return JsonObject(
                    exact.data + mapOf(
                        "id" to JsonPrimitive(exact.id),
                        "matched_field" to JsonPrimitive(field)
                    )
                )
            }
        }
        return null
    }

    /**
     * A barcode captured as digits is a number to `resolveJsonExpressions`, so rows written before
     * the schema coerced types hold `json_extract(...)` as INTEGER and `INTEGER = 'text'` is false.
     * The text comparison finds those rows, so an existing inventory needs no re-seed.
     */
    private fun legacyNumericMatch(
        engine: ApexKitDatabaseEngine,
        collection: String,
        field: String,
        needle: String
    ): Record? {
        if (needle.isEmpty() || !needle.all { it.isDigit() }) return null
        return engine.queryRecords(collection, listOf(QueryFilter(field, "TEXT=", needle)), limit = 1).firstOrNull()
    }

    // ---------------------------------------------------------------- delete guard

    fun deleteRefusal(engine: ApexKitDatabaseEngine, collection: String, id: String): String? {
        val col = engine.getCollection(collection) ?: return null
        val record = engine.queryRecords(collection, listOf(QueryFilter("id", "=", id)), limit = 1)
            .firstOrNull()?.data ?: return null
        for (rule in col.schema?.references.orEmpty()) {
            if (!rule.restrict_delete) continue
            val value = record[rule.match]?.jsonPrimitive?.contentOrNull ?: id
            if (value.isBlank()) continue
            val used = engine.countRecords(rule.collection, listOf(QueryFilter(rule.field, "=", value)))
            if (used > 0) {
                return rule.message
                    ?: "Still used by $used row${if (used == 1L) "" else "s"} in ${rule.collection}"
            }
        }
        return null
    }

    // ---------------------------------------------------------------- transfer packing

    fun pack(engine: ApexKitDatabaseEngine, collection: String, id: String, chunkBytes: Int? = null): Packed {
        val col = engine.getCollection(collection) ?: error("Collection '$collection' not found")
        val view = col.schema?.canonical ?: error("Collection '$collection' declares no canonical view")
        val header = engine.queryRecords(collection, listOf(QueryFilter("id", "=", id)), limit = 1)
            .firstOrNull() ?: error("Record '$id' not found")

        val payload = canonicalPayload(
            engine,
            view,
            header.id,
            header.data,
            view.child?.let { childCollection(col.schema, view) }
        )
        val checksum = sha256(payload)
        val encoded = Base45.encode(payload.toByteArray(Charsets.UTF_8))
        val size = (chunkBytes ?: view.chunk_bytes).coerceIn(50, 2000)
        val parts = encoded.chunked(size).ifEmpty { listOf("") }
        val chunks = parts.mapIndexed { index, text -> "${index + 1}$SEPARATOR${parts.size}$SEPARATOR$text" }

        val store = if (view.store.isEmpty()) {
            mapOf(
                "payload" to "payload_json",
                "checksum" to "checksum",
                "chunks" to "chunks_json",
                "chunk_bytes" to "chunk_bytes",
                "chunk_count" to "chunk_count"
            )
        } else view.store
        val patch = linkedMapOf<String, Any?>()
        store.forEach { (key, field) ->
            when (key) {
                "payload" -> patch[field] = payload
                "checksum" -> patch[field] = checksum
                "chunks" -> patch[field] = buildJsonArray { chunks.forEach { add(it) } }.toString()
                "chunk_bytes" -> patch[field] = size
                "chunk_count" -> patch[field] = chunks.size
            }
        }
        if (patch.isNotEmpty()) {
            engine.updateRecord(collection, id, buildJsonObject { patch.forEach { (f, v) -> putAny(f, v) } })
        }
        return Packed(id, payload, checksum, chunks, size)
    }

    fun canonicalPayload(
        engine: ApexKitDatabaseEngine,
        view: CanonicalView,
        headerId: String,
        headerData: JsonObject,
        childCollection: String? = null
    ): String {
        val root = buildJsonObject {
            view.fields.forEach { field ->
                put(field, if (field == "id") JsonPrimitive(headerId) else headerData[field] ?: JsonNull)
            }
            val child = view.child
            if (child != null) {
                val foreign = view.child_foreign_field
                    ?: error("A canonical view with a child must declare child_foreign_field")
                val rows = engine.queryRecords(
                    childCollection ?: child,
                    listOf(QueryFilter(foreign, "=", headerId)),
                    limit = 1000
                )
                    .sortedWith(compareBy({ it.created }, { it.id }))
                put(
                    child,
                    buildJsonArray {
                        rows.forEach { row ->
                            add(buildJsonObject { view.child_fields.forEach { f -> put(f, row.data[f] ?: JsonNull) } })
                        }
                    }
                )
            }
        }
        return root.toString()
    }

    fun append(chunks: List<String>, chunk: String): Appended {
        val parsed = parseChunk(chunk)
        if (parsed == null) return Appended(false, true, chunks, "This code is not a transfer chunk")
        if (runCatching { Base45.decode(parsed.third) }.isFailure) {
            return Appended(false, true, chunks, "This chunk is corrupted — scan it again")
        }
        if (chunks.any { parseChunk(it)?.first == parsed.first }) {
            return Appended(false, false, chunks, "Chunk ${parsed.first} already scanned — ignored")
        }
        return Appended(true, false, chunks + chunk, null)
    }

    fun unpack(chunks: List<String>, expectedChecksum: String?): Unpacked {
        if (chunks.isEmpty()) return Unpacked(false, null, false, emptyList(), "No chunks scanned yet")
        val parsed = chunks.mapNotNull { parseChunk(it) }
        if (parsed.size != chunks.size) {
            return Unpacked(false, null, false, emptyList(), "A chunk is corrupted — scan it again")
        }
        val total = parsed.first().second
        if (parsed.any { it.second != total }) {
            return Unpacked(false, null, false, emptyList(), "Chunks come from different transfers")
        }
        val byIndex = parsed.associateBy { it.first }
        val missing = (1..total).filter { it !in byIndex.keys }
        if (missing.isNotEmpty()) {
            return Unpacked(false, null, false, missing, "Missing chunk ${missing.joinToString()}")
        }
        val joined = (1..total).joinToString("") { byIndex.getValue(it).third }
        val payload = runCatching { String(Base45.decode(joined), Charsets.UTF_8) }.getOrNull()
            ?: return Unpacked(false, null, false, emptyList(), "The transfer could not be decoded")
        val checksumOk = expectedChecksum.isNullOrBlank() ||
            sha256(payload).equals(expectedChecksum, ignoreCase = true)
        if (!checksumOk) {
            return Unpacked(false, null, false, emptyList(), "Checksum mismatch — ask for a fresh code")
        }
        return Unpacked(true, payload, true, emptyList(), null)
    }

    private fun parseChunk(chunk: String): Triple<Int, Int, String>? {
        val first = chunk.indexOf(SEPARATOR)
        val second = chunk.indexOf(SEPARATOR, first + 1)
        if (first <= 0 || second <= first) return null
        val index = chunk.substring(0, first).toIntOrNull() ?: return null
        val total = chunk.substring(first + 1, second).toIntOrNull() ?: return null
        val text = chunk.substring(second + 1)
        if (index < 1 || total < 1 || index > total || text.isEmpty()) return null
        return Triple(index, total, text)
    }

    // ---------------------------------------------------------------- helpers

    fun money(value: Double): String =
        BigDecimal.valueOf(value).setScale(2, RoundingMode.HALF_UP).toPlainString()

    private fun trim(value: Double): String =
        if (value == value.toLong().toDouble()) value.toLong().toString() else money(value)

    private fun sha256(text: String): String =
        MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }

    /** Whitelisted aggregate grammar: count(), sum(field), sum(a * b), round2(expr). */
    fun evaluate(expr: String, rows: List<JsonObject>): Double {
        val cleaned = expr.replace(" ", "")
        return when {
            cleaned.equals("count()", ignoreCase = true) -> rows.size.toDouble()
            cleaned.startsWith("round2(", ignoreCase = true) && cleaned.endsWith(")") ->
                round2(evaluate(cleaned.substring(7, cleaned.length - 1), rows))
            cleaned.startsWith("sum(", ignoreCase = true) && cleaned.endsWith(")") -> {
                val inner = cleaned.substring(4, cleaned.length - 1)
                if ('*' in inner) {
                    val (a, b) = inner.split('*', limit = 2)
                    rows.sumOf { row -> number(row, a) * number(row, b) }
                } else {
                    rows.sumOf { row -> number(row, inner) }
                }
            }
            else -> error("Unsupported aggregate expression: $expr")
        }
    }

    private fun round2(value: Double): Double =
        BigDecimal.valueOf(value).setScale(2, RoundingMode.HALF_UP).toDouble()

    /** Per-row companion to [evaluate]: `field`, `a * b`, or `round2(a * b)` over one row. */
    private fun evaluateRow(expr: String, row: JsonObject): Any {
        val cleaned = expr.replace(" ", "")
        if (cleaned.startsWith("round2(", ignoreCase = true) && cleaned.endsWith(")")) {
            val inner = cleaned.substring(7, cleaned.length - 1)
            return money(round2(rowProduct(inner, row)))
        }
        return rowProduct(cleaned, row)
    }

    private fun rowProduct(expr: String, row: JsonObject): Double =
        if ('*' in expr) {
            val (a, b) = expr.split('*', limit = 2)
            number(row, a) * number(row, b)
        } else {
            number(row, expr)
        }

    private fun number(row: JsonObject, field: String): Double {
        val el = row[field] ?: return 0.0
        return el.jsonPrimitive.doubleOrNull ?: el.jsonPrimitive.contentOrNull?.toDoubleOrNull() ?: 0.0
    }

    private fun kotlinx.serialization.json.JsonObjectBuilder.putAny(field: String, value: Any?) {
        when (value) {
            is Double -> put(field, value)
            is Int -> put(field, value)
            is Long -> put(field, value)
            is Boolean -> put(field, value)
            null -> put(field, JsonNull)
            else -> put(field, value.toString())
        }
    }
}
