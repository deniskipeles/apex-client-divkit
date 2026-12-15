package engine.workspace

import android.content.Context
import android.util.Base64
import engine.db.ApexKitDatabaseEngine
import engine.db.WorkspaceDatabase
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import java.io.File

/**
 * A portable data snapshot for moving a workspace to another device.
 *
 * The target workspace is installed first (QR, gateway or peer share), then this snapshot is
 * imported through the same transform as an on-device migration. The payload is sealed with the
 * workspace key, so it is an `APXW` blob and can travel inside the existing transfer channel.
 */
object WorkspaceDataSnapshot {

    const val FORMAT = "apex.workspace.data/1"

    fun export(
        sourceId: String,
        db: WorkspaceDatabase,
        filesDir: File,
        key: ByteArray,
        now: Long = System.currentTimeMillis()
    ): ByteArray {
        val engine = ApexKitDatabaseEngine(db.driver)
        val collections = buildJsonObject {
            engine.listCollections().forEach { collection ->
                val rows = WorkspaceMigration.readRows(db, collection.id)
                put(collection.name, buildJsonArray {
                    rows.forEach { row ->
                        add(buildJsonObject {
                            put("id", row.id)
                            put("data", row.data)
                            put("created", row.created)
                            put("updated", row.updated)
                        })
                    }
                })
            }
        }
        val files = buildJsonObject {
            val sourceDir = File(filesDir, "workspaces/$sourceId")
            if (sourceDir.isDirectory) {
                sourceDir.walkTopDown().filter { it.isFile }.forEach { file ->
                    put(
                        file.relativeTo(sourceDir).path,
                        Base64.encodeToString(file.readBytes(), Base64.NO_WRAP)
                    )
                }
            }
        }
        val payload = buildJsonObject {
            put("format", FORMAT)
            put("sourceId", sourceId)
            put("exportedAt", now)
            put("collections", collections)
            put("files", files)
        }
        return WorkspaceCipher.encrypt(payload.toString().toByteArray(Charsets.UTF_8), key)
    }

    fun import(
        bytes: ByteArray,
        key: ByteArray,
        target: WorkspaceDatabase,
        targetId: String,
        targetCollections: List<JsonObject>,
        config: WorkspaceMigration.Config,
        context: Context,
        filesDir: File = context.filesDir,
        now: Long = System.currentTimeMillis()
    ): WorkspaceMigration.Outcome {
        val plain = WorkspaceCipher.decrypt(bytes, key).toString(Charsets.UTF_8)
        val snapshot = Json.parseToJsonElement(plain).jsonObject
        val format = (snapshot["format"] as? JsonPrimitive)?.contentOrNull
        require(format == FORMAT) { "unsupported data snapshot format: $format" }
        val sourceId = (snapshot["sourceId"] as? JsonPrimitive)?.contentOrNull ?: "snapshot"

        val rows = LinkedHashMap<String, List<WorkspaceMigration.SourceRow>>()
        snapshot["collections"]?.jsonObject?.forEach { (name, value) ->
            rows[name] = value.jsonArray.mapNotNull { element ->
                val row = element as? JsonObject ?: return@mapNotNull null
                val id = (row["id"] as? JsonPrimitive)?.contentOrNull ?: return@mapNotNull null
                WorkspaceMigration.SourceRow(
                    id = id,
                    data = row["data"]?.jsonObject ?: JsonObject(emptyMap()),
                    created = (row["created"] as? JsonPrimitive)?.contentOrNull.orEmpty(),
                    updated = (row["updated"] as? JsonPrimitive)?.contentOrNull.orEmpty()
                )
            }
        }

        val outcome = WorkspaceMigration.copyInto(
            target = target,
            targetId = targetId,
            targetCollections = targetCollections,
            config = config,
            sourceId = sourceId,
            rowsByCollection = rows,
            filesDir = filesDir,
            now = now
        )
        if (config.copyFiles) {
            writeFiles(snapshot["files"]?.jsonObject, filesDir, targetId)
        }
        return outcome
    }

    private fun writeFiles(files: JsonObject?, filesDir: File, targetId: String) {
        if (files == null) return
        val root = File(filesDir, "workspaces/$targetId").canonicalFile
        files.forEach { (relative, value) ->
            val encoded = (value as? JsonPrimitive)?.contentOrNull ?: return@forEach
            val destination = File(root, relative).canonicalFile
            if (!destination.path.startsWith(root.path + File.separator)) return@forEach
            if (destination.exists()) return@forEach
            runCatching {
                destination.parentFile?.mkdirs()
                destination.writeBytes(Base64.decode(encoded, Base64.NO_WRAP))
            }
        }
    }
}
