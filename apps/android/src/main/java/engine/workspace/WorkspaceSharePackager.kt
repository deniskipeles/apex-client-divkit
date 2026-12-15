package engine.workspace

import com.example.enginehost.DeviceIdentity
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.contentOrNull
import java.io.File
import java.security.MessageDigest
import java.security.SecureRandom
import java.time.Instant

/**
 * Peer-to-peer `.bin` sharing: seal the active workspace for another handset, and verify what
 * the other handset sent before it can touch `workspace_updates/`.
 *
 * The transport is the same `APXW` container the gateway serves, so a peer transfer is
 * authenticated by AES-GCM and licensed by the bundle's own `access` block. Verification runs
 * before [WorkspaceUpdate.store]: a pinned or expired workspace is bounced with a reason and
 * never materialised, so a rejected share cannot leave a half-installed copy behind.
 */
object WorkspaceSharePackager {

    /** `manifest.access.allowPeerShare = false` opts a workspace out of peer transfers. */
    const val PEER_SHARE_FLAG = "allowPeerShare"

    data class Restrictions(
        val ttlDays: Int? = null,
        val ttlHours: Int? = null,
        val pinnedAppId: String? = null
    ) {
        val isEmpty: Boolean
            get() = ttlDays == null && ttlHours == null && pinnedAppId.isNullOrBlank()

        companion object {
            val NONE = Restrictions()
        }
    }

    data class Package(
        val bundle: WorkspaceBundle,
        val bytes: ByteArray,
        val sha256: String,
        val restricted: Boolean,
        /**
         * Dev-to-dev handoff only: the ephemeral key that sealed [bytes], so the sender's QR can
         * carry it. Always null when the build has a real `WORKSPACE_KEY`.
         */
        val transferKeyHex: String? = null
    )

    sealed class Verdict {
        data class Accepted(
            val bundle: WorkspaceBundle,
            val bytes: ByteArray,
            val encrypted: Boolean,
            val sourceUrl: String
        ) : Verdict()

        data class Bounced(
            val reason: String,
            val code: String,
            val httpStatus: Int = 403
        ) : Verdict()
    }

    /** The active copy: applied update, then dev import, then the packaged bundle. */
    fun activeBundle(id: String, filesDir: File?): WorkspaceBundle? =
        WorkspaceUpdate.updatedBundle(id, filesDir)
            ?: WorkspaceRepository.importedBundle(id, filesDir)
            ?: WorkspaceRepository.packagedBundle(id)

    fun peerShareAllowed(bundle: WorkspaceBundle): Boolean {
        val access = bundle.manifest["access"] as? JsonObject ?: return true
        val flag = (access[PEER_SHARE_FLAG] as? JsonPrimitive)?.contentOrNull ?: return true
        return flag.toBooleanStrictOrNull() ?: true
    }

    /** True when the bundle carries a pin or an expiry, which the receiver must honour. */
    fun isRestricted(bundle: WorkspaceBundle): Boolean {
        val access = bundle.manifest["access"] as? JsonObject ?: return false
        val pinned = (access["pinnedAppIds"] as? JsonArray)?.isNotEmpty() == true
        return pinned || WorkspaceAccessPolicy.expiry(access) != null
    }

    /**
     * Seals [bundle] as an `APXW` document.
     *
     * A prod build seals with its `WORKSPACE_KEY`, so any receiver running the same key opens it
     * without the key crossing the air. A dev build has no key, so it fails closed unless the
     * caller explicitly allows an ephemeral transfer key — that key is returned in
     * [Package.transferKeyHex] for the QR, and never exists in a prod build.
     */
    fun exportBin(
        bundle: WorkspaceBundle,
        restrictions: Restrictions = Restrictions.NONE,
        key: ByteArray? = WorkspaceRepository.key(),
        allowEphemeralKey: Boolean = WorkspaceRepository.isDev(),
        now: Long = System.currentTimeMillis()
    ): Result<Package> {
        if (!peerShareAllowed(bundle)) {
            return Result.failure(
                SecurityException("This workspace does not permit peer sharing")
            )
        }
        if (key == null && !allowEphemeralKey) {
            return Result.failure(
                IllegalStateException("This build has no workspace key, so it cannot seal a workspace.bin")
            )
        }
        val sealedBundle = applyRestrictions(bundle, restrictions, now)
        val plain = WorkspaceBundleCodec.encode(sealedBundle).toByteArray(Charsets.UTF_8)
        val ephemeral = key == null
        val sealKey = key ?: randomKey()
        val bytes = WorkspaceCipher.encrypt(plain, sealKey)
        return Result.success(
            Package(
                bundle = sealedBundle,
                bytes = bytes,
                sha256 = sha256(bytes),
                restricted = isRestricted(sealedBundle),
                transferKeyHex = if (ephemeral) hex(sealKey) else null
            )
        )
    }

    /** Copies [restrictions] into the manifest's `access` block without touching the cards. */
    fun applyRestrictions(
        bundle: WorkspaceBundle,
        restrictions: Restrictions,
        now: Long = System.currentTimeMillis()
    ): WorkspaceBundle {
        if (restrictions.isEmpty) return bundle
        val access = ((bundle.manifest["access"] as? JsonObject)?.toMutableMap()) ?: mutableMapOf()
        access["issuedAt"] = JsonPrimitive(Instant.ofEpochMilli(now).toString())
        if (restrictions.ttlDays != null || restrictions.ttlHours != null) {
            // The TTL the sender chose replaces any expiry the bundle already carried.
            access.remove("expiresAt")
            access.remove("ttlDays")
            access.remove("ttlHours")
            restrictions.ttlDays?.let { access["ttlDays"] = JsonPrimitive(it) }
            restrictions.ttlHours?.let { access["ttlHours"] = JsonPrimitive(it) }
        }
        restrictions.pinnedAppId?.takeIf { it.isNotBlank() }?.let { appId ->
            access["pinnedAppIds"] = buildJsonArray { add(JsonPrimitive(appId)) }
        }
        val manifest = bundle.manifest.toMutableMap().apply { put("access", JsonObject(access)) }
        return bundle.copy(manifest = JsonObject(manifest))
    }

    /**
     * Decrypts and licenses a received body. Nothing is written here: the caller installs only
     * an [Verdict.Accepted], so a bounce leaves `filesDir/workspace_updates/` untouched.
     */
    fun verify(
        bytes: ByteArray,
        key: ByteArray? = WorkspaceRepository.key(),
        appId: String? = DeviceIdentity.appId(),
        now: Long = System.currentTimeMillis(),
        watermark: Long = 0L,
        sourceUrl: String = "peer"
    ): Verdict {
        if (bytes.isEmpty()) {
            return Verdict.Bounced("Rejected: the peer sent an empty body", "EMPTY", 400)
        }
        if (!WorkspaceCipher.isEncrypted(bytes)) {
            return Verdict.Bounced("Rejected: not an APXW workspace.bin", "NOT_APXW", 400)
        }
        val keyBytes = key
            ?: return Verdict.Bounced(
                "Rejected: this build has no workspace key, so it cannot open workspace.bin",
                "NO_KEY",
                400
            )
        val plain = runCatching { WorkspaceCipher.decrypt(bytes, keyBytes) }.getOrElse {
            return Verdict.Bounced("Encrypted with a different workspace key", "WRONG_KEY", 403)
        }
        val bundle = runCatching {
            WorkspaceBundleCodec.decodeAny(plain.toString(Charsets.UTF_8))
        }.getOrElse {
            return Verdict.Bounced("Rejected: not a workspace bundle (${it.message})", "BAD_BUNDLE", 400)
        }
        return when (val status = WorkspaceAccessPolicy.evaluate(bundle.manifest, appId, now, watermark)) {
            is WorkspaceAccessStatus.Granted -> Verdict.Accepted(bundle, bytes, true, sourceUrl)
            is WorkspaceAccessStatus.WrongDevice -> Verdict.Bounced(
                "Rejected: workspace is pinned to another device (your App ID: ${appId ?: "unavailable"})",
                "WRONG_DEVICE",
                403
            )
            is WorkspaceAccessStatus.Expired -> Verdict.Bounced(
                "Rejected: workspace key expired on ${WorkspaceAccessPolicy.formatDate(status.expiresAt)}",
                "EXPIRED",
                410
            )
            is WorkspaceAccessStatus.Unreadable -> Verdict.Bounced(
                "Rejected: workspace licence is unreadable",
                "UNREADABLE",
                403
            )
        }
    }

    /** Installs an accepted package into `workspace_updates/<id>`. */
    fun install(accepted: Verdict.Accepted, filesDir: File): WorkspaceUpdate.Outcome =
        WorkspaceUpdate.store(
            filesDir = filesDir,
            id = accepted.bundle.id,
            raw = accepted.bytes,
            encrypted = accepted.encrypted,
            fetched = accepted.bundle,
            sourceUrl = accepted.sourceUrl
        )

    fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    fun randomKey(): ByteArray = ByteArray(32).also { SecureRandom().nextBytes(it) }

    fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }
}
