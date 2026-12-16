package engine.workspace

import android.content.Context
import com.example.enginehost.DeviceIdentity
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.io.File
import java.security.MessageDigest

/**
 * Peer-to-peer `.bin` sharing: serve the gateway/build-signed workspace verbatim and verify what
 * the other handset sent before it can touch `workspace_updates/`.
 *
 * The sender never re-encodes or re-keys a bundle. The bytes are the exact `APXW` document the
 * gateway published (or the prod APK ships), so the receiver's normal licence check is the only
 * authority that can accept or bounce it.
 */
object WorkspaceSharePackager {

    /** `manifest.access.allowPeerShare = false` opts a workspace out of peer transfers. */
    const val PEER_SHARE_FLAG = "allowPeerShare"

    data class Package(
        val id: String,
        val title: String,
        val versionLabel: String,
        val bytes: ByteArray,
        val sha256: String,
        val restricted: Boolean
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
     * Reads the existing signed `.bin` without modifying it.
     *
     * An applied gateway update wins over the packaged asset. A dev import or a plaintext demo
     * folder has no signed container, so it cannot be shared until it is pulled from a gateway.
     */
    fun loadShareableBin(
        id: String,
        context: Context,
        filesDir: File = context.filesDir,
        key: ByteArray? = WorkspaceRepository.key()
    ): Result<Package> {
        val updated = File(File(WorkspaceUpdate.directory(filesDir), id), "workspace.bin")
        val bytes = if (updated.isFile) {
            updated.readBytes()
        } else {
            runCatching {
                context.assets.open("demo/$id/workspace.bin").use { it.readBytes() }
            }.getOrNull()
        } ?: return Result.failure(
            IllegalStateException(
                "No signed workspace.bin on device. Update from the gateway first to share this workspace."
            )
        )

        if (!WorkspaceCipher.isEncrypted(bytes)) {
            return Result.failure(
                IllegalStateException("The stored workspace.bin is not an APXW container.")
            )
        }

        val keyBytes = key ?: return Result.failure(
            IllegalStateException(
                "This build has no workspace key, so it cannot inspect the signed workspace.bin."
            )
        )
        val bundle = runCatching {
            val plain = WorkspaceCipher.decrypt(bytes, keyBytes)
            WorkspaceBundleCodec.decodeAny(plain.toString(Charsets.UTF_8))
        }.getOrElse {
            return Result.failure(
                IllegalStateException("Cannot read workspace.bin with this build's workspace key.")
            )
        }
        if (bundle.id != id) {
            return Result.failure(
                IllegalStateException("workspace.bin belongs to '${bundle.id}', not '$id'.")
            )
        }
        if (!peerShareAllowed(bundle)) {
            return Result.failure(
                SecurityException("This workspace does not permit peer sharing")
            )
        }
        return Result.success(
            Package(
                id = bundle.id,
                title = bundle.title,
                versionLabel = bundle.versionLabel,
                bytes = bytes,
                sha256 = sha256(bytes),
                restricted = isRestricted(bundle)
            )
        )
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
}
