package engine.workspace

/**
 * Turns whatever the operator pasted — a LAN address, a tunnel URL, or the desktop pairing QR's
 * payload — into the three values the connect flow needs.
 *
 * The sheet used to ask for a name, a LAN URL, a tunnel URL and a pull endpoint separately. One
 * address is enough: the scheme says which slot it belongs in, and the host is the name.
 */
object WorkspaceAddress {

    /** `http://192.168.1.77:8080` → `192.168.1.77`; null when the text holds no host. */
    fun hostOf(raw: String): String? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return null
        val withoutScheme = trimmed.substringAfter("://", trimmed)
        val authority = withoutScheme.substringBefore('/').substringBefore('?').substringBefore('#')
        val host = authority.substringBeforeLast(':', authority).trim().trim('[', ']')
        return host.ifBlank { null }
    }

    /** The LAN slot takes plain HTTP; anything else is the public tunnel. */
    fun isLan(raw: String): Boolean = raw.trim().startsWith("http://", ignoreCase = true)
}
