package engine.workspace

import com.example.enginehost.DeviceIdentity
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File
import java.security.MessageDigest

/**
 * Pulls a newer workspace bundle from the authoring gateway and pins it on device.
 *
 * The payload is the same encrypted document the build ships (`APXW` | version | nonce |
 * AES-256-GCM(gzip(json))), so an update is authenticated by AES-GCM before it can replace
 * anything. Both channels read the applied copy: dev keeps an authored folder in
 * `filesDir/workspaces`, updates live in `filesDir/workspace_updates` and outrank it.
 */
object WorkspaceUpdate {

    const val UPDATE_DIR = "workspace_updates"
    private const val META = "update.json"
    private const val ENCRYPTED = "workspace.bin"
    private const val PLAINTEXT = "workspace.json"

    data class Outcome(
        val ok: Boolean,
        val message: String,
        val version: String? = null,
        val cardJson: String? = null,
        val source: String? = null
    )

    private val json = Json { prettyPrint = true; ignoreUnknownKeys = true }

    fun directory(filesDir: File): File = File(filesDir, UPDATE_DIR)

    /** Ids with an applied update directory, encrypted or plaintext, sorted for stable UI. */
    fun installedIds(filesDir: File?): List<String> {
        val root = filesDir?.let { directory(it) } ?: return emptyList()
        return root.listFiles()
            ?.filter { dir ->
                dir.isDirectory && (File(dir, ENCRYPTED).isFile || File(dir, PLAINTEXT).isFile)
            }
            ?.map { it.name }
            ?.sorted()
            .orEmpty()
    }

    /** The revision label of the applied update (`v1.7.0`), or null when none was applied. */
    fun appliedVersion(id: String, filesDir: File?): String? {
        val stored = meta(id, filesDir) ?: return null
        return stored.str("versionLabel") ?: stored.str("version")
    }

    /** Structured revision of the applied update, parsed from its stored label. */
    fun appliedWorkspaceVersion(id: String, filesDir: File?): WorkspaceVersion? =
        WorkspaceVersion.parse(meta(id, filesDir)?.get("version")) ?: WorkspaceVersion.parseText(appliedVersion(id, filesDir))

    fun appliedAt(id: String, filesDir: File?): Long? =
        meta(id, filesDir)?.str("appliedAt")?.toLongOrNull()

    fun clear(id: String, filesDir: File): Boolean {
        val dir = File(directory(filesDir), id)
        forget(id)
        return dir.exists() && dir.deleteRecursively()
    }

    /**
     * Memoised applied bundles. The card layer asks for this once per card document (and per
     * `user.*` declaration), so without a memo one rendered screen re-decodes ~400 KB a dozen
     * times. Keyed on the file's size+mtime, which changes on every [store].
     */
    private val bundleCache = HashMap<String, Triple<Long, Long, WorkspaceBundle>>()

    private fun forget(id: String) {
        synchronized(bundleCache) { bundleCache.keys.removeAll { it.startsWith("$id:") } }
    }

    private fun cacheKey(id: String, source: File, key: ByteArray?): String =
        "$id:${source.path}:${key?.contentHashCode() ?: 0}"

    /** The applied update for [id], decrypted in prod, or null when none was applied. */
    fun updatedBundle(
        id: String,
        filesDir: File?,
        key: ByteArray? = WorkspaceRepository.key()
    ): WorkspaceBundle? {
        if (filesDir == null) return null
        val dir = File(directory(filesDir), id)
        if (!dir.isDirectory) return null
        val source = File(dir, ENCRYPTED).takeIf { it.isFile }
            ?: File(dir, PLAINTEXT).takeIf { it.isFile }
            ?: return null
        val cacheKey = cacheKey(id, source, key)
        val stamp = source.length() to source.lastModified()
        synchronized(bundleCache) {
            bundleCache[cacheKey]?.let { (size, modified, bundle) ->
                if (size == stamp.first && modified == stamp.second) return bundle
            }
        }
        val bundle = runCatching {
            if (source.name == ENCRYPTED) {
                val keyBytes = key ?: return null
                val plain = WorkspaceCipher.decrypt(source.readBytes(), keyBytes)
                WorkspaceBundleCodec.decodeAny(plain.toString(Charsets.UTF_8)).copy(origin = "update")
            } else {
                WorkspaceBundleCodec.decodeAny(source.readText()).copy(origin = "update")
            }
        }.getOrNull()?.takeIf { it.id == id } ?: return null
        synchronized(bundleCache) { bundleCache[cacheKey] = Triple(stamp.first, stamp.second, bundle) }
        return bundle
    }

    /**
     * Gateway base URL + slug for [bundle]: manifest `urls.updates` wins, then the build's
     * `GATEWAY_URL`, then `urls.tunnel` (a demo placeholder in the shipped workspaces, so it is
     * only ever the last resort).
     */
    fun endpoint(bundle: WorkspaceBundle): Pair<String, String> {
        val urls = bundle.manifest["urls"] as? JsonObject
        val updates = urls?.get("updates") as? JsonObject
        val slug = updates?.str("slug") ?: bundle.id.replace('_', '-')
        val base = updates?.str("baseUrl")?.trimEnd('/')
            ?: com.example.BuildConfig.GATEWAY_URL.trimEnd('/').takeIf { it.isNotBlank() }
            ?: urls?.str("tunnel")?.trimEnd('/')?.takeIf { it.isNotBlank() }?.plus("/workspaces")
            ?: ""
        return base to slug
    }

    /**
     * Downloads `workspace.bin` (encrypted, preferred) or `index.json` (dev gateway) for
     * [bundle] and stores it as the applied update only when its access licence still grants
     * this device. Never throws: failures come back as an [Outcome] so the menu can report them.
     */
    fun apply(
        bundle: WorkspaceBundle,
        filesDir: File,
        baseUrlOverride: String? = null,
        appId: String? = DeviceIdentity.appId(),
        now: Long = System.currentTimeMillis(),
        watermark: Long = 0L
    ): Outcome {
        val (defaultBase, slug) = endpoint(bundle)
        val base = baseUrlOverride?.trimEnd('/')?.takeIf { it.isNotBlank() } ?: defaultBase
        if (base.isBlank()) {
            return Outcome(false, "no gateway configured for ${bundle.id}")
        }
        val key = WorkspaceRepository.key()
        val candidates = buildList {
            add("$base/$slug/$ENCRYPTED" to true)
            add("$base/$slug/index.json" to false)
        }
        var lastError = "no endpoint answered"
        log("apply ${bundle.id} via $base (slug=$slug)")
        for ((url, expectsBinary) in candidates) {
            val bytes = runCatching { fetch(url) }.getOrElse {
                lastError = "$url: ${it.message ?: it::class.java.simpleName}"
                log("miss $lastError")
                continue
            }
            log("hit $url (${bytes.size} bytes)")
            val encrypted = WorkspaceCipher.isEncrypted(bytes)
            val text = when {
                encrypted -> {
                    val keyBytes = key ?: run {
                        lastError = "$url: this build has no workspace key"
                        continue
                    }
                    runCatching { WorkspaceCipher.decrypt(bytes, keyBytes).toString(Charsets.UTF_8) }
                        .getOrElse {
                            lastError = "$url: cannot decrypt (${it.message})"
                            continue
                        }
                }
                expectsBinary -> bytes.toString(Charsets.UTF_8)
                else -> bytes.toString(Charsets.UTF_8)
            }
            val fetched = runCatching { WorkspaceBundleCodec.decodeAny(text) }.getOrElse {
                lastError = "$url: ${it.message}"
                continue
            }
            if (fetched.id.isNotBlank() && fetched.id != bundle.id) {
                lastError = "$url: bundle is for '${fetched.id}', expected '${bundle.id}'"
                continue
            }
            when (val access = WorkspaceAccessPolicy.evaluate(fetched.manifest, appId, now, watermark)) {
                is WorkspaceAccessStatus.Granted -> Unit
                is WorkspaceAccessStatus.Expired -> return Outcome(
                    false,
                    "update rejected: workspace licence expired on " +
                        WorkspaceAccessPolicy.formatDate(access.expiresAt)
                )
                is WorkspaceAccessStatus.WrongDevice -> return Outcome(
                    false,
                    "update rejected: workspace is pinned to another device"
                )
                is WorkspaceAccessStatus.Unreadable -> return Outcome(
                    false,
                    "update rejected: workspace licence is unreadable"
                )
            }
            return store(filesDir, bundle.id, bytes, encrypted, fetched, url)
        }
        return Outcome(false, "update failed — $lastError")
    }

    fun store(
        filesDir: File,
        id: String,
        raw: ByteArray,
        encrypted: Boolean,
        fetched: WorkspaceBundle,
        sourceUrl: String
    ): Outcome {
        val dir = File(directory(filesDir), id)
        forget(id)
        if (dir.exists()) dir.deleteRecursively()
        dir.mkdirs()
        if (encrypted) File(dir, ENCRYPTED).writeBytes(raw) else File(dir, PLAINTEXT).writeBytes(raw)
        val version = fetched.versionLabel
        File(dir, META).writeText(
            buildJsonObject {
                fetched.version?.let { put("version", it.toJson()) }
                put("versionLabel", version)
                put("appliedAt", System.currentTimeMillis().toString())
                put("source", sourceUrl)
                put("encrypted", encrypted)
                put("sha256", sha256(raw))
                put("cards", fetched.cards.size.toString())
            }.toString()
        )
        return Outcome(
            ok = true,
            message = "$id updated to $version · ${fetched.cards.size} card(s)",
            version = version,
            cardJson = fetched.hub.toString(),
            source = sourceUrl
        )
    }

    private fun meta(id: String, filesDir: File?): JsonObject? {
        val file = filesDir?.let { File(File(directory(it), id), META) } ?: return null
        if (!file.isFile) return null
        return runCatching { Json.parseToJsonElement(file.readText()).jsonObject }.getOrNull()
    }

    private fun log(message: String) {
        runCatching { android.util.Log.i("WorkspaceUpdate", message) }
    }

    /**
     * GETs [url] and returns the body, or throws with the status. Public so the QR importer can
     * fetch a scanned `.bin` / `.zip` / `.json` address without a second HTTP client.
     */
    fun fetchBytes(url: String): ByteArray = fetch(url)

    private fun fetch(url: String): ByteArray {
        val connection = (java.net.URL(url).openConnection() as java.net.HttpURLConnection).apply {
            connectTimeout = 8000
            readTimeout = 20000
            requestMethod = "GET"
        }
        try {
            val code = connection.responseCode
            if (code !in 200..299) throw java.io.IOException("HTTP $code")
            return connection.inputStream.use { it.readBytes() }
        } finally {
            connection.disconnect()
        }
    }

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes)
            .joinToString("") { "%02x".format(it) }
}
