package engine.workspace

import android.content.Context
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import engine.db.WorkspaceDatabase
import engine.db.WorkspaceManager
import engine.db.query.QueryResultCache
import engine.tools.crypto.CryptoEngine
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream
import javax.crypto.Cipher
import javax.crypto.CipherInputStream
import javax.crypto.CipherOutputStream
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Workspace backup and restore.
 *
 * A backup is a plain `.zip` with `backup.json`, a `VACUUM INTO` database snapshot, the
 * workspace sandbox, and optional offline-cache/update payloads. Encrypted backups wrap those
 * zip bytes in `APXB` (AES-256-GCM), keyed by a user passphrase through PBKDF2 or by the
 * build's workspace key. The archive is portable: absolute sandbox paths are rewritten on
 * restore, and the live database is only replaced after every checksum and licence check passes.
 */
object WorkspaceBackupManager {

    const val FORMAT = "apex.workspace.backup/1"
    private const val MAGIC = "APXB"
    private const val VERSION: Byte = 1
    private const val SALT_BYTES = 16
    private const val NONCE_BYTES = 12
    private const val TAG_BITS = 128
    private const val MAX_UNCOMPRESSED = 250L * 1024 * 1024
    private const val MAX_ENTRIES = 10_000
    private const val DB_ENTRY = "db/workspace.db"
    private val ID_REGEX = Regex("^[a-zA-Z0-9_-]{1,64}$")
    private val json = Json { ignoreUnknownKeys = true }

    data class BackupInfo(
        val workspaceId: String,
        val createdAt: Long,
        val dbSchemaVersion: Long,
        val workspaceVersion: String?,
        val sizeBytes: Long,
        val encrypted: Boolean,
        val hasUpdate: Boolean,
        val fileCount: Int
    )

    data class RestoreResult(
        val workspaceId: String,
        val recordCount: Long,
        val fileCount: Int,
        val workspaceVersion: String?,
        val updateInstalled: Boolean
    )

    class BackupException(message: String, cause: Throwable? = null) : Exception(message, cause)

    /**
     * Builds a backup archive at [output]. When [passphrase] is non-blank the archive is
     * encrypted with PBKDF2-HMAC-SHA256; when [plain] is false and no passphrase is supplied,
     * the build's workspace key is used. Plain archives are intended for development only.
     */
    suspend fun export(
        context: Context,
        manager: WorkspaceManager,
        workspaceId: String,
        output: File,
        passphrase: String? = null,
        plain: Boolean = false,
        includeOfflineCache: Boolean = true,
        includeUpdate: Boolean = true,
        now: Long = System.currentTimeMillis()
    ): BackupInfo {
        require(ID_REGEX.matches(workspaceId)) { "Invalid workspaceId: $workspaceId" }
        val filesDir = context.filesDir
        val temp = File(context.cacheDir, "backup_tmp/${UUID.randomUUID()}").apply { mkdirs() }
        try {
            val dbSnapshot = File(temp, "workspace.db")
            manager.vacuumInto(workspaceId, dbSnapshot)

            val sandbox = File(filesDir, "workspaces/$workspaceId")
            val offline = File(filesDir, "offline_cache/$workspaceId.json")
                .takeIf { includeOfflineCache && it.isFile }
            val update = File(WorkspaceUpdate.directory(filesDir), workspaceId)
                .takeIf { includeUpdate && it.isDirectory }

            val entries = mutableListOf<Pair<String, File>>()
            entries += DB_ENTRY to dbSnapshot
            if (sandbox.isDirectory) {
                sandbox.walkTopDown().filter { it.isFile }.forEach { file ->
                    entries += "files/${file.relativeTo(sandbox).invariantSeparatorsPath}" to file
                }
            }
            offline?.let { entries += "offline_cache/$workspaceId.json" to it }
            update?.let { dir ->
                dir.walkTopDown().filter { it.isFile }.forEach { file ->
                    entries += "update/${file.relativeTo(dir).invariantSeparatorsPath}" to file
                }
            }

            val hashes = entries.associate { (name, file) -> name to sha256(file) }
            val version = workspaceVersion(workspaceId, filesDir)
            val manifest = buildJsonObject {
                put("format", FORMAT)
                put("workspaceId", workspaceId)
                put("dbSchemaVersion", WorkspaceDatabase.Schema.version)
                version?.let { put("workspaceVersion", it) }
                put("createdAt", now)
                put("appFilesDirPrefix", filesDir.absolutePath)
                put("sha256s", buildJsonObject { hashes.forEach { (name, hash) -> put(name, hash) } })
            }

            val zip = File(temp, "backup.zip")
            ZipOutputStream(BufferedOutputStream(FileOutputStream(zip))).use { out ->
                putBytes(out, "backup.json", manifest.toString().toByteArray(Charsets.UTF_8))
                entries.forEach { (name, file) -> putFile(out, name, file) }
            }

            output.parentFile?.mkdirs()
            if (plain) {
                zip.inputStream().use { input -> output.outputStream().use { input.copyTo(it) } }
            } else {
                sealTo(zip, output, passphrase)
            }
            return BackupInfo(
                workspaceId = workspaceId,
                createdAt = now,
                dbSchemaVersion = WorkspaceDatabase.Schema.version,
                workspaceVersion = version,
                sizeBytes = output.length(),
                encrypted = !plain,
                hasUpdate = update != null,
                fileCount = entries.size
            )
        } finally {
            temp.deleteRecursively()
        }
    }

    /** Reads the archive metadata without touching live workspace data. */
    suspend fun inspect(
        context: Context,
        archive: File,
        passphrase: String? = null
    ): BackupInfo {
        val temp = File(context.cacheDir, "restore_staging/${UUID.randomUUID()}").apply { mkdirs() }
        try {
            val unpacked = File(temp, "unpacked")
            val zip = File(temp, "payload.zip")
            unsealTo(archive, zip, passphrase)
            unpack(zip.inputStream(), unpacked)
            val manifest = readManifest(unpacked)
            verifyHashes(unpacked, manifest)
            return infoFrom(manifest, archive, isEncrypted(archive))
        } finally {
            temp.deleteRecursively()
        }
    }

    /**
     * Validates and atomically installs [archive]. The live workspace is untouched until every
     * checksum, schema check and update-licence check succeeds. [overwrite] must be true when
     * the workspace already exists on this device.
     */
    suspend fun restore(
        context: Context,
        manager: WorkspaceManager,
        archive: File,
        passphrase: String? = null,
        appId: String? = null,
        watermark: Long = 0L,
        overwrite: Boolean = false,
        now: Long = System.currentTimeMillis()
    ): RestoreResult {
        val temp = File(context.cacheDir, "restore_staging/${UUID.randomUUID()}").apply { mkdirs() }
        try {
            val unpacked = File(temp, "unpacked")
            val zip = File(temp, "payload.zip")
            unsealTo(archive, zip, passphrase)
            unpack(zip.inputStream(), unpacked)

            val manifest = readManifest(unpacked)
            val workspaceId = manifest.str("workspaceId")
                ?: throw BackupException("backup.json has no workspaceId")
            if (!ID_REGEX.matches(workspaceId)) {
                throw BackupException("Invalid workspace id in backup: $workspaceId")
            }
            verifyHashes(unpacked, manifest)

            val db = File(unpacked, DB_ENTRY)
            if (!db.isFile) throw BackupException("Backup is missing $DB_ENTRY")
            validateDatabase(db)

            val updateDir = File(unpacked, "update").takeIf { it.isDirectory }
            val updateInstalled = updateDir == null ||
                updateIsUsable(updateDir, workspaceId, appId, watermark, now)
            val updateToInstall = updateDir?.takeIf { updateInstalled }

            val liveDb = context.getDatabasePath("workspace_$workspaceId.db")
            if (liveDb.exists() && !overwrite) {
                throw BackupException("Workspace '$workspaceId' already exists; confirm overwrite")
            }

            val oldPrefix = manifest.str("appFilesDirPrefix").orEmpty()
            val newPrefix = context.filesDir.absolutePath
            val sandbox = File(unpacked, "files")
            val offline = File(unpacked, "offline_cache/$workspaceId.json").takeIf { it.isFile }
            var recordCount = 0L
            manager.replaceFromBackup(
                workspaceId = workspaceId,
                database = db,
                sandbox = sandbox.takeIf { it.isDirectory },
                offlineCache = offline,
                updateDir = updateToInstall
            ) { database ->
                rewriteRecordPaths(database, oldPrefix, workspaceId, newPrefix, workspaceId)
                offline?.let {
                    rewriteOfflineCache(
                        File(context.filesDir, "offline_cache/$workspaceId.json"),
                        oldPrefix,
                        workspaceId,
                        newPrefix,
                        workspaceId
                    )
                }
                recordCount = database.driver.executeQuery(null, "SELECT COUNT(*) FROM records", 0)
                    .use { if (it.next().value) it.getLong(0) ?: 0L else 0L }
            }
            QueryResultCache.invalidate(workspaceId)
            return RestoreResult(
                workspaceId = workspaceId,
                recordCount = recordCount,
                fileCount = if (sandbox.isDirectory) sandbox.walkTopDown().count { it.isFile } else 0,
                workspaceVersion = manifest.str("workspaceVersion"),
                updateInstalled = updateInstalled
            )
        } finally {
            temp.deleteRecursively()
        }
    }

    internal fun unpack(zip: InputStream, destination: File) {
        destination.mkdirs()
        val root = destination.canonicalFile
        var total = 0L
        var entries = 0
        ZipInputStream(BufferedInputStream(zip)).use { input ->
            while (true) {
                val entry = input.nextEntry ?: break
                if (++entries > MAX_ENTRIES) {
                    throw BackupException("Backup contains more than $MAX_ENTRIES entries")
                }
                val name = entry.name.replace('\\', '/')
                if (name.isBlank()) continue
                if (name.length > 512) throw BackupException("Blocked overlong zip entry name")
                val target = File(root, name).canonicalFile
                if (target != root && !target.path.startsWith(root.path + File.separator)) {
                    throw BackupException("Blocked unsafe zip entry: ${entry.name}")
                }
                if (entry.isDirectory) {
                    target.mkdirs()
                } else {
                    target.parentFile?.mkdirs()
                    BufferedOutputStream(FileOutputStream(target)).use { out ->
                        val buffer = ByteArray(8192)
                        while (true) {
                            val read = input.read(buffer)
                            if (read < 0) break
                            total += read
                            if (total > MAX_UNCOMPRESSED) {
                                throw BackupException("Backup expands beyond the ${MAX_UNCOMPRESSED / (1024 * 1024)} MB limit")
                            }
                            out.write(buffer, 0, read)
                        }
                    }
                }
                input.closeEntry()
            }
        }
    }

    internal fun isEncrypted(blob: ByteArray): Boolean =
        blob.size > 5 + SALT_BYTES + NONCE_BYTES &&
            String(blob, 0, 4, Charsets.US_ASCII) == MAGIC && blob[4] == VERSION

    private fun isEncrypted(file: File): Boolean {
        if (!file.isFile || file.length() <= (5 + SALT_BYTES + NONCE_BYTES)) return false
        val header = ByteArray(5)
        file.inputStream().use { input -> if (readFully(input, header) < header.size) return false }
        return String(header, 0, 4, Charsets.US_ASCII) == MAGIC && header[4] == VERSION
    }

    private fun sealTo(zip: File, output: File, passphrase: String?) {
        val salt = ByteArray(SALT_BYTES).also { SecureRandom().nextBytes(it) }
        val key = backupKey(passphrase, salt)
        val nonce = ByteArray(NONCE_BYTES).also { SecureRandom().nextBytes(it) }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BITS, nonce))
        output.outputStream().use { raw ->
            raw.write(MAGIC.toByteArray(Charsets.US_ASCII))
            raw.write(byteArrayOf(VERSION))
            raw.write(salt)
            raw.write(nonce)
            CipherOutputStream(raw, cipher).use { encrypted ->
                zip.inputStream().use { input -> input.copyTo(encrypted) }
            }
        }
    }

    private fun unsealTo(archive: File, destination: File, passphrase: String?) {
        if (!isEncrypted(archive)) {
            archive.copyTo(destination, overwrite = true)
            return
        }
        val header = ByteArray(5 + SALT_BYTES + NONCE_BYTES)
        archive.inputStream().use { input ->
            if (readFully(input, header) < header.size) {
                throw BackupException("Encrypted backup is truncated")
            }
        }
        val salt = header.copyOfRange(5, 5 + SALT_BYTES)
        val nonce = header.copyOfRange(5 + SALT_BYTES, 5 + SALT_BYTES + NONCE_BYTES)
        val candidates = mutableListOf<ByteArray>()
        if (!passphrase.isNullOrBlank()) {
            candidates += CryptoEngine.deriveBackupKey(passphrase.toByteArray(Charsets.UTF_8), salt)
        }
        WorkspaceRepository.key()?.let { key ->
            if (candidates.none { it.contentEquals(key) }) candidates += key
        }
        var last: Throwable? = null
        for (key in candidates) {
            try {
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BITS, nonce))
                archive.inputStream().use { input ->
                    if (readFully(input, ByteArray(header.size)) < header.size) {
                        throw BackupException("Encrypted backup is truncated")
                    }
                    destination.outputStream().use { out ->
                        CipherInputStream(input, cipher).use { decrypted ->
                            decrypted.copyTo(out)
                        }
                    }
                }
                return
            } catch (failure: Throwable) {
                destination.delete()
                last = failure
            }
        }
        throw BackupException("Wrong passphrase or workspace key", last)
    }

    private fun readFully(input: InputStream, buffer: ByteArray): Int {
        var offset = 0
        while (offset < buffer.size) {
            val read = input.read(buffer, offset, buffer.size - offset)
            if (read < 0) break
            offset += read
        }
        return offset
    }

    private fun backupKey(passphrase: String?, salt: ByteArray): ByteArray =
        if (!passphrase.isNullOrBlank()) {
            CryptoEngine.deriveBackupKey(passphrase.toByteArray(Charsets.UTF_8), salt)
        } else {
            WorkspaceRepository.key()
                ?: throw BackupException("Encrypted backup needs a passphrase or a workspace key")
        }

    private fun readManifest(unpacked: File): JsonObject {
        val file = File(unpacked, "backup.json")
        if (!file.isFile) throw BackupException("Backup is missing backup.json")
        val manifest = runCatching { json.parseToJsonElement(file.readText()).jsonObject }
            .getOrElse { throw BackupException("backup.json is not valid JSON", it) }
        if (manifest.str("format") != FORMAT) {
            throw BackupException("Unsupported backup format: ${manifest.str("format") ?: "missing"}")
        }
        return manifest
    }

    private fun verifyHashes(unpacked: File, manifest: JsonObject) {
        val hashes = manifest["sha256s"] as? JsonObject
            ?: throw BackupException("backup.json has no sha256s")
        if ((hashes[DB_ENTRY] as? JsonPrimitive)?.contentOrNull.isNullOrBlank()) {
            throw BackupException("backup.json has no checksum for $DB_ENTRY")
        }
        val root = unpacked.canonicalFile
        hashes.forEach { (name, value) ->
            val expected = (value as? JsonPrimitive)?.contentOrNull
                ?: throw BackupException("Invalid checksum for $name")
            val file = File(root, name).canonicalFile
            if (file != root && !file.path.startsWith(root.path + File.separator)) {
                throw BackupException("Blocked unsafe checksum path: $name")
            }
            if (!file.isFile) throw BackupException("Backup is missing $name")
            if (!sha256(file).equals(expected, ignoreCase = true)) {
                throw BackupException("Checksum mismatch for $name")
            }
        }
    }

    private fun validateDatabase(db: File) {
        val driver = BundledSQLiteDriver()
        val connection = try {
            driver.open(db.absolutePath)
        } catch (failure: Throwable) {
            throw BackupException("Backup database cannot be opened", failure)
        }
        try {
            connection.prepare("PRAGMA quick_check").use { statement ->
                while (statement.step()) {
                    val result = statement.getText(0)
                    if (result != "ok") throw BackupException("Backup database is corrupt: $result")
                }
            }
            val version = connection.prepare("PRAGMA user_version").use { statement ->
                if (statement.step()) statement.getLong(0) else 0L
            }
            if (version > WorkspaceDatabase.Schema.version) {
                throw BackupException("Backup was created by a newer version of ApexClient")
            }
        } finally {
            connection.close()
        }
    }

    /**
     * A portable backup must still restore its data when the applied update is tied to another
     * build key or another device. Returning false drops the update; the records and files are
     * still installed, exactly like a backup taken before the update was applied.
     */
    private fun updateIsUsable(
        updateDir: File,
        workspaceId: String,
        appId: String?,
        watermark: Long,
        now: Long
    ): Boolean {
        val encrypted = File(updateDir, "workspace.bin").takeIf { it.isFile }
        val plain = File(updateDir, "workspace.json").takeIf { it.isFile }
        val source = encrypted ?: plain ?: return true
        val text = if (source.name == "workspace.bin") {
            val key = WorkspaceRepository.key() ?: return false
            runCatching { WorkspaceCipher.decrypt(source.readBytes(), key).toString(Charsets.UTF_8) }
                .getOrElse { return false }
        } else {
            source.readText()
        }
        val bundle = runCatching { WorkspaceBundleCodec.decodeAny(text) }.getOrNull() ?: return false
        if (bundle.id.isNotBlank() && bundle.id != workspaceId) return false
        return WorkspaceAccessPolicy.evaluate(bundle.manifest, appId, now, watermark) is WorkspaceAccessStatus.Granted
    }

    private fun infoFrom(manifest: JsonObject, archive: File, encrypted: Boolean): BackupInfo {
        val workspaceId = manifest.str("workspaceId")
            ?: throw BackupException("backup.json has no workspaceId")
        if (!ID_REGEX.matches(workspaceId)) {
            throw BackupException("Invalid workspace id in backup: $workspaceId")
        }
        val hashes = manifest["sha256s"] as? JsonObject ?: JsonObject(emptyMap())
        return BackupInfo(
            workspaceId = workspaceId,
            createdAt = manifest.long("createdAt") ?: 0L,
            dbSchemaVersion = manifest.long("dbSchemaVersion") ?: 0L,
            workspaceVersion = manifest.str("workspaceVersion"),
            sizeBytes = archive.length(),
            encrypted = encrypted,
            hasUpdate = hashes.keys.any { it.startsWith("update/") },
            fileCount = hashes.size
        )
    }

    private fun rewriteRecordPaths(
        database: WorkspaceDatabase,
        oldPrefix: String,
        oldId: String,
        newPrefix: String,
        newId: String
    ) {
        val rows = mutableListOf<Pair<String, String>>()
        database.driver.executeQuery(null, "SELECT id, data FROM records", 0).use { cursor ->
            while (cursor.next().value) {
                val id = cursor.getString(0) ?: continue
                rows += id to (cursor.getString(1) ?: "{}")
            }
        }
        rows.forEach { (id, raw) ->
            val parsed = runCatching { json.parseToJsonElement(raw) }.getOrNull() ?: return@forEach
            val rewritten = rewriteElement(parsed, oldPrefix, oldId, newPrefix, newId)
            if (rewritten != parsed) {
                database.driver.executeUpdate(null, "UPDATE records SET data = ? WHERE id = ?", 2) {
                    bindString(0, rewritten.toString())
                    bindString(1, id)
                }
            }
        }
    }

    private fun rewriteOfflineCache(
        file: File,
        oldPrefix: String,
        oldId: String,
        newPrefix: String,
        newId: String
    ) {
        if (!file.isFile) return
        val text = runCatching { file.readText() }.getOrNull() ?: return
        val rewritten = rewriteString(text, oldPrefix, oldId, newPrefix, newId)
        if (rewritten != text) runCatching { file.writeText(rewritten) }
    }

    private fun rewriteElement(
        element: JsonElement,
        oldPrefix: String,
        oldId: String,
        newPrefix: String,
        newId: String
    ): JsonElement = when (element) {
        is JsonPrimitive -> if (element.isString) {
            JsonPrimitive(rewriteString(element.content, oldPrefix, oldId, newPrefix, newId))
        } else {
            element
        }
        is JsonArray -> JsonArray(element.map { rewriteElement(it, oldPrefix, oldId, newPrefix, newId) })
        is JsonObject -> JsonObject(element.mapValues { (_, value) -> rewriteElement(value, oldPrefix, oldId, newPrefix, newId) })
    }

    private fun rewriteString(value: String, oldPrefix: String, oldId: String, newPrefix: String, newId: String): String {
        var result = value
        if (oldPrefix.isNotBlank()) {
            result = result.replace("$oldPrefix/workspaces/$oldId/", "$newPrefix/workspaces/$newId/")
        }
        return result.replace("/files/workspaces/$oldId/", "/files/workspaces/$newId/")
    }

    private fun workspaceVersion(workspaceId: String, filesDir: File): String? {
        val bundle = WorkspaceUpdate.updatedBundle(workspaceId, filesDir)
            ?: WorkspaceRepository.importedBundle(workspaceId, filesDir)
            ?: WorkspaceRepository.packagedBundle(workspaceId)
        return bundle?.versionLabel ?: WorkspaceUpdate.appliedVersion(workspaceId, filesDir)
    }

    private fun putFile(out: ZipOutputStream, name: String, file: File) {
        out.putNextEntry(ZipEntry(name))
        FileInputStream(file).use { input -> input.copyTo(out) }
        out.closeEntry()
    }

    private fun putBytes(out: ZipOutputStream, name: String, bytes: ByteArray) {
        out.putNextEntry(ZipEntry(name))
        out.write(bytes)
        out.closeEntry()
    }

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { input ->
            val buffer = ByteArray(8192)
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                digest.update(buffer, 0, read)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private fun JsonObject.str(key: String): String? =
        (this[key] as? JsonPrimitive)?.contentOrNull

    private fun JsonObject.long(key: String): Long? =
        (this[key] as? JsonPrimitive)?.longOrNull
}
