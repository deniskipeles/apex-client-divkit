package engine.workspace

import engine.crypto.WorkspaceIdentity
import engine.share.ShareQr

/**
 * What a scanned QR / barcode turned out to be.
 *
 * One scanner drives every entry point (the launcher's QR button, the workspace app bar and the
 * connect sheet), so the text is classified once here instead of each caller guessing. The
 * classification is channel-neutral: a prod build recognises a `.zip` and then refuses it,
 * which is a truthful error rather than "not a workspace code".
 */
sealed class QrTarget {

    /** The desktop app's pairing payload — host, tenant and gateway, not a bundle. */
    data class Pairing(val pairing: DesktopPairing) : QrTarget()

    /** A URL that points at a bundle document. */
    data class Url(val url: String, val kind: Kind) : QrTarget()

    /** A bare `wskey_…`: the workspace's public key, which the gateway resolves to a bundle. */
    data class WorkspaceKey(val key: String) : QrTarget()

    /** A peer share QR: hotspot credentials plus the sender's signed `.bin` address. */
    data class PeerShare(val qr: ShareQr) : QrTarget()

    data class Unknown(val raw: String) : QrTarget()

    enum class Kind {
        /** `workspace.bin` — the `APXW` container. */
        BIN,

        /** `index.json` / `workspace.json` — a plaintext bundle document. */
        JSON,

        /** `workspace.zip` — a folder packed as a zip. */
        ZIP,

        /** A bare gateway root or directory: the importer appends `index.json`. */
        GATEWAY
    }
}

object WorkspaceQrResolver {

    fun resolve(raw: String): QrTarget {
        val text = raw.trim()
        if (text.isEmpty()) return QrTarget.Unknown(raw)

        DesktopPairing.parse(text)?.let { return QrTarget.Pairing(it) }

        ShareQr.parse(text)?.let { return QrTarget.PeerShare(it) }

        if (WorkspaceIdentity.isWorkspaceKey(text)) return QrTarget.WorkspaceKey(text)

        val url = WorkspaceShareLink.resolve(text) ?: return QrTarget.Unknown(raw)
        return QrTarget.Url(url, kindOf(text))
    }

    /** The kind follows the path suffix the operator pointed at, before normalisation. */
    fun kindOf(raw: String): QrTarget.Kind {
        val path = raw.trim().substringAfter("://", raw).substringBefore('?').substringBefore('#')
        val last = path.substringAfterLast('/').lowercase()
        return when {
            last.endsWith(".bin") -> QrTarget.Kind.BIN
            last.endsWith(".zip") -> QrTarget.Kind.ZIP
            last.endsWith(".json") -> QrTarget.Kind.JSON
            else -> QrTarget.Kind.GATEWAY
        }
    }
}
