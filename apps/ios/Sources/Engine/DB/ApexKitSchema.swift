import Foundation

/// Schema model mirroring `engine.db.models.*` (ApexKitSchema.kt).

public enum FieldType: String, Sendable {
    case string, text, number, boolean, email, url, date, select, json, file, blob, relation, owner, vector, geopoint
}

public enum RelationType: String, Sendable {
    case one, many
}

public struct FieldDefinition: Sendable {
    public var type: FieldType
    public var required: Bool
    public var unique: Bool?
    public var relationTo: String?
    public var uid: String
    public var sqlIndexed: Bool
    /// Applied when a write omits the field, which is what makes a copied row satisfy a
    /// `required` field it never carried.
    public var defaultValue: JsonValue?
    /// The engine fills the field itself (a generated number), so `required` is not an error.
    public var auto: Bool
    public var options: [String]
    public var min: Double?
    public var max: Double?
    public var minLength: Int?
    public var maxLength: Int?
    public var pattern: String?

    public init(
        type: FieldType,
        required: Bool = false,
        unique: Bool? = nil,
        relationTo: String? = nil,
        uid: String = "",
        sqlIndexed: Bool = false,
        defaultValue: JsonValue? = nil,
        auto: Bool = false,
        options: [String] = [],
        min: Double? = nil,
        max: Double? = nil,
        minLength: Int? = nil,
        maxLength: Int? = nil,
        pattern: String? = nil
    ) {
        self.type = type
        self.required = required
        self.unique = unique
        self.relationTo = relationTo
        self.uid = uid
        self.sqlIndexed = sqlIndexed
        self.defaultValue = defaultValue
        self.auto = auto
        self.options = options
        self.min = min
        self.max = max
        self.minLength = minLength
        self.maxLength = maxLength
        self.pattern = pattern
    }
}

/// Declarative roll-up of a child collection into a header row (`schema.aggregates`).
public struct AggregateRule: Sendable {
    public var target: String
    public var foreignField: String
    public var outputs: [(String, String)]
    public var requireNonEmpty: Bool
    public var commitStatus: String?
    public var editableStatus: [String]

    public init(
        target: String,
        foreignField: String,
        outputs: [(String, String)] = [],
        requireNonEmpty: Bool = false,
        commitStatus: String? = nil,
        editableStatus: [String] = []
    ) {
        self.target = target
        self.foreignField = foreignField
        self.outputs = outputs
        self.requireNonEmpty = requireNonEmpty
        self.commitStatus = commitStatus
        self.editableStatus = editableStatus
    }
}

/// Deterministic transfer view (`schema.canonical`): which header fields and child rows the
/// packed payload carries, and where the packed transfer is stored on the header.
public struct CanonicalView: Sendable {
    public var fields: [String]
    public var child: String?
    public var childForeignField: String?
    public var childFields: [String]
    public var childComputed: [(String, String)]
    public var childJsonKey: String?
    public var childCountKey: String?
    public var version: Int
    public var chunkBytes: Int
    public var store: [(String, String)]

    public init(
        fields: [String] = [],
        child: String? = nil,
        childForeignField: String? = nil,
        childFields: [String] = [],
        childComputed: [(String, String)] = [],
        childJsonKey: String? = nil,
        childCountKey: String? = nil,
        version: Int = 1,
        chunkBytes: Int = 500,
        store: [(String, String)] = []
    ) {
        self.fields = fields
        self.child = child
        self.childForeignField = childForeignField
        self.childFields = childFields
        self.childComputed = childComputed
        self.childJsonKey = childJsonKey
        self.childCountKey = childCountKey
        self.version = version
        self.chunkBytes = chunkBytes
        self.store = store
    }
}

/// Field (and optional fallback field) a scanned value resolves against.
public struct LookupRule: Sendable {
    public var field: String
    public var secondaryField: String?

    public init(field: String, secondaryField: String? = nil) {
        self.field = field
        self.secondaryField = secondaryField
    }
}

/// Inbound reference that can block a delete, declared on the referenced collection.
public struct ReferenceRule: Sendable {
    public var collection: String
    public var field: String
    public var match: String
    public var restrictDelete: Bool
    public var message: String?

    public init(collection: String, field: String, match: String = "id", restrictDelete: Bool = true, message: String? = nil) {
        self.collection = collection
        self.field = field
        self.match = match
        self.restrictDelete = restrictDelete
        self.message = message
    }
}

/// Links a child numeric field to a numeric field on a referenced record (a stock ceiling,
/// capacity, wallet balance — the engine never knows which).
public struct BalanceRule: Sendable {
    public var collection: String
    public var matchField: String
    public var valueField: String
    public var min: Double?
    public var max: Double?
    public var mode: String
    public var enforceOnWrite: Bool
    public var applyOnCommit: Bool
    public var message: String?

    public init(
        collection: String,
        matchField: String,
        valueField: String,
        min: Double? = nil,
        max: Double? = nil,
        mode: String = "decrement",
        enforceOnWrite: Bool = true,
        applyOnCommit: Bool = false,
        message: String? = nil
    ) {
        self.collection = collection
        self.matchField = matchField
        self.valueField = valueField
        self.min = min
        self.max = max
        self.mode = mode
        self.enforceOnWrite = enforceOnWrite
        self.applyOnCommit = applyOnCommit
        self.message = message
    }
}

/// Declares that this collection is a child list of a header (`schema.append`).
public struct ChildAppendRule: Sendable {
    public var parent: String
    public var parentField: String
    public var mergeKey: String
    public var quantityField: String
    public var balance: BalanceRule?

    public init(parent: String, parentField: String, mergeKey: String, quantityField: String = "quantity", balance: BalanceRule? = nil) {
        self.parent = parent
        self.parentField = parentField
        self.mergeKey = mergeKey
        self.quantityField = quantityField
        self.balance = balance
    }
}

public struct RelationDefinition: Sendable {
    public var targetCollection: String
    public var relationType: RelationType
    public var required: Bool
    public var uid: String
    public var cascadeOnTargetDelete: Bool
    public var sqlIndexed: Bool
    /// Marks the relation as carrying edge properties. When set, a `_relations` row is
    /// materialised and the optional `<relation>_properties` object is stored in `properties`.
    public var hasProperties: Bool

    public init(
        targetCollection: String,
        relationType: RelationType,
        required: Bool = false,
        uid: String = "",
        cascadeOnTargetDelete: Bool = false,
        sqlIndexed: Bool = false,
        hasProperties: Bool = false
    ) {
        self.targetCollection = targetCollection
        self.relationType = relationType
        self.required = required
        self.uid = uid
        self.cascadeOnTargetDelete = cascadeOnTargetDelete
        self.sqlIndexed = sqlIndexed
        self.hasProperties = hasProperties
    }
}

public struct CollectionPolicies: Sendable {
    public var read: String
    public var create: String
    public var update: String
    public var delete: String

    public init(read: String = "public", create: String = "public", update: String = "admin", delete: String = "admin") {
        self.read = read
        self.create = create
        self.update = update
        self.delete = delete
    }
}

public struct CollectionSchema: Sendable {
    public var fields: [String: FieldDefinition]
    public var relations: [String: RelationDefinition]
    public var policies: CollectionPolicies
    public var compositeUnique: [[String]]
    public var canonical: CanonicalView?
    public var aggregates: [AggregateRule]
    public var append: ChildAppendRule?
    public var lookup: LookupRule?
    public var references: [ReferenceRule]

    public init(
        fields: [String: FieldDefinition] = [:],
        relations: [String: RelationDefinition] = [:],
        policies: CollectionPolicies = CollectionPolicies(),
        compositeUnique: [[String]] = [],
        canonical: CanonicalView? = nil,
        aggregates: [AggregateRule] = [],
        append: ChildAppendRule? = nil,
        lookup: LookupRule? = nil,
        references: [ReferenceRule] = []
    ) {
        self.fields = fields
        self.relations = relations
        self.policies = policies
        self.compositeUnique = compositeUnique
        self.canonical = canonical
        self.aggregates = aggregates
        self.append = append
        self.lookup = lookup
        self.references = references
    }

    /// Decodes the `schema` JSON column written by `importTenantSchema`.
    public static func decode(_ json: JsonValue?) -> CollectionSchema {
        guard let obj = json, case let .object(pairs) = obj else { return CollectionSchema() }
        var fields: [String: FieldDefinition] = [:]
        var relations: [String: RelationDefinition] = [:]
        var policies = CollectionPolicies()
        var composite: [[String]] = []
        var canonical: CanonicalView?
        var aggregates: [AggregateRule] = []
        var append: ChildAppendRule?
        var lookup: LookupRule?
        var references: [ReferenceRule] = []

        for (key, value) in pairs {
            switch key {
            case "fields":
                for (name, def) in value.asDictionary {
                    let type = FieldType(rawValue: def["type"]?.stringOrNull ?? "string") ?? .string
                    fields[name] = FieldDefinition(
                        type: type,
                        required: def["required"]?.boolOrNull ?? false,
                        unique: def["unique"]?.boolOrNull,
                        relationTo: def["relation_to"]?.stringOrNull,
                        uid: def["uid"]?.stringOrNull ?? "",
                        sqlIndexed: def["sql_indexed"]?.boolOrNull ?? false,
                        defaultValue: def["default"],
                        auto: def["auto"]?.boolOrNull ?? false,
                        options: (def["options"]?.arrayValue ?? []).compactMap { $0.stringOrNull },
                        min: def["min"]?.doubleOrNull,
                        max: def["max"]?.doubleOrNull,
                        minLength: def["min_length"]?.intOrNull.map { Int($0) },
                        maxLength: def["max_length"]?.intOrNull.map { Int($0) },
                        pattern: def["pattern"]?.stringOrNull
                    )
                }
            case "canonical":
                canonical = CanonicalView(
                    fields: (value["fields"]?.arrayValue ?? []).compactMap { $0.stringOrNull },
                    child: value["child"]?.stringOrNull,
                    childForeignField: value["child_foreign_field"]?.stringOrNull,
                    childFields: (value["child_fields"]?.arrayValue ?? []).compactMap { $0.stringOrNull },
                    childComputed: value["child_computed"]?.asDictionary
                        .compactMap { name, expr in expr.stringOrNull.map { (name, $0) } } ?? [],
                    childJsonKey: value["child_json_key"]?.stringOrNull,
                    childCountKey: value["child_count_key"]?.stringOrNull,
                    version: Int(value["version"]?.intOrNull ?? 1),
                    chunkBytes: Int(value["chunk_bytes"]?.intOrNull ?? 500),
                    store: value["store"]?.asDictionary
                        .compactMap { name, key in key.stringOrNull.map { (name, $0) } } ?? []
                )
            case "aggregates":
                aggregates = (value.arrayValue ?? []).compactMap { rule in
                    guard let target = rule["target"]?.stringOrNull,
                          let foreign = rule["foreign_field"]?.stringOrNull else { return nil }
                    return AggregateRule(
                        target: target,
                        foreignField: foreign,
                        outputs: rule["outputs"]?.asDictionary
                            .compactMap { name, expr in expr.stringOrNull.map { (name, $0) } } ?? [],
                        requireNonEmpty: rule["require_non_empty"]?.boolOrNull ?? false,
                        commitStatus: rule["commit_status"]?.stringOrNull,
                        editableStatus: (rule["editable_status"]?.arrayValue ?? []).compactMap { $0.stringOrNull }
                    )
                }
            case "append":
                if let parent = value["parent"]?.stringOrNull,
                   let parentField = value["parent_field"]?.stringOrNull {
                    var balance: BalanceRule?
                    if let b = value["balance"], let collection = b["collection"]?.stringOrNull,
                       let matchField = b["match_field"]?.stringOrNull,
                       let valueField = b["value_field"]?.stringOrNull {
                        balance = BalanceRule(
                            collection: collection,
                            matchField: matchField,
                            valueField: valueField,
                            min: b["min"]?.doubleOrNull,
                            max: b["max"]?.doubleOrNull,
                            mode: b["mode"]?.stringOrNull ?? "decrement",
                            enforceOnWrite: b["enforce_on_write"]?.boolOrNull ?? true,
                            applyOnCommit: b["apply_on_commit"]?.boolOrNull ?? false,
                            message: b["message"]?.stringOrNull
                        )
                    }
                    append = ChildAppendRule(
                        parent: parent,
                        parentField: parentField,
                        mergeKey: value["merge_key"]?.stringOrNull ?? "id",
                        quantityField: value["quantity_field"]?.stringOrNull ?? "quantity",
                        balance: balance
                    )
                }
            case "lookup":
                if let field = value["field"]?.stringOrNull {
                    lookup = LookupRule(field: field, secondaryField: value["secondary_field"]?.stringOrNull)
                }
            case "references":
                references = (value.arrayValue ?? []).compactMap { rule in
                    guard let collection = rule["collection"]?.stringOrNull,
                          let field = rule["field"]?.stringOrNull else { return nil }
                    return ReferenceRule(
                        collection: collection,
                        field: field,
                        match: rule["match"]?.stringOrNull ?? "id",
                        restrictDelete: rule["restrict_delete"]?.boolOrNull ?? true,
                        message: rule["message"]?.stringOrNull
                    )
                }
            case "relations":
                for (name, def) in value.asDictionary {
                    let rt = RelationType(rawValue: def["relation_type"]?.stringOrNull ?? "one") ?? .one
                    relations[name] = RelationDefinition(
                        targetCollection: def["target_collection"]?.stringOrNull ?? "",
                        relationType: rt,
                        required: def["required"]?.boolOrNull ?? false,
                        uid: def["uid"]?.stringOrNull ?? "",
                        cascadeOnTargetDelete: def["cascade_on_target_delete"]?.boolOrNull ?? false,
                        hasProperties: def["has_properties"]?.boolOrNull ?? false
                    )
                }
            case "policies":
                policies = CollectionPolicies(
                    read: value["read"]?.stringOrNull ?? "public",
                    create: value["create"]?.stringOrNull ?? "public",
                    update: value["update"]?.stringOrNull ?? "admin",
                    delete: value["delete"]?.stringOrNull ?? "admin"
                )
            case "composite_unique":
                composite = (value.arrayValue ?? []).map { ($0.arrayValue ?? []).compactMap { $0.stringOrNull } }
            default:
                break
            }
        }
        return CollectionSchema(
            fields: fields,
            relations: relations,
            policies: policies,
            compositeUnique: composite,
            canonical: canonical,
            aggregates: aggregates,
            append: append,
            lookup: lookup,
            references: references
        )
    }
}

public struct Collection: Sendable {
    public let id: Int64
    public let name: String
    public let schema: CollectionSchema?
    /// The schema document exactly as the bundle wrote it. Storing the decoded model instead
    /// dropped every rule the model did not carry (roll-ups, child lists, transfer views), so
    /// an imported collection could not pack a record or append a line.
    public let schemaJson: JsonValue?
    public let index: String?
    /// Rows a workspace bundle ships with. They are inserted only when the collection is empty.
    public let seed: [JsonValue]

    public init(
        id: Int64,
        name: String,
        schema: CollectionSchema? = nil,
        schemaJson: JsonValue? = nil,
        index: String? = nil,
        seed: [JsonValue] = []
    ) {
        self.id = id
        self.name = name
        self.schema = schema
        self.schemaJson = schemaJson
        self.index = index
        self.seed = seed
    }
}

public struct TenantSchemaPackage: Sendable {
    public var collections: [Collection]

    public init(collections: [Collection] = []) {
        self.collections = collections
    }

    /// Decodes a schema package from JSON (mirrors `importTenantSchemaJson`).
    public static func decode(_ json: JsonValue) -> TenantSchemaPackage {
        let cols = (json["collections"]?.arrayValue ?? []).map { item -> Collection in
            Collection(
                id: item["id"]?.intOrNull ?? 0,
                name: item["name"]?.stringOrNull ?? "",
                schema: item["schema"].map { CollectionSchema.decode($0) },
                schemaJson: item["schema"],
                index: item["index"]?.stringOrNull,
                seed: (item["seed"]?.arrayValue ?? []).filter { $0.objectPairs != nil }
            )
        }
        return TenantSchemaPackage(collections: cols)
    }
}

public struct Record: Sendable {
    public let id: String
    public let collectionId: Int64
    public let data: JsonValue
    public let created: String
    public let updated: String

    public init(id: String, collectionId: Int64, data: JsonValue, created: String, updated: String) {
        self.id = id
        self.collectionId = collectionId
        self.data = data
        self.created = created
        self.updated = updated
    }
}
