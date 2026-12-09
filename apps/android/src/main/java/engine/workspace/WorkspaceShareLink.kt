package engine.workspace

/**
 * Turns whatever the camera decoded into a URL the importer can fetch.
 *
 * The dev-server's share QR holds the bundle document (`…/api/workspaces/<slug>/index.json`),
 * but a link copied by hand may name the workspace directory or the `share` document, so both
 * are normalised here. Returns null when the scan was not a link at all.
 */
object WorkspaceShareLink {

    fun resolve(raw: String): String? {
        val text = raw.trim()
        val start = listOf("http://", "https://").map { text.indexOf(it) }.filter { it >= 0 }.minOrNull()
            ?: return null
        val candidate = text.substring(start)
            .substringBefore(' ')
            .substringBefore('\n')
            .trimEnd('.', ',', ';', ')', ']', '"', '\'')
        if (candidate.isBlank()) return null
        return normalise(candidate)
    }

    /** A directory becomes `<dir>/index.json`; a document (`.json`, `.bin`, `.zip`, `share`) is kept. */
    fun normalise(url: String): String {
        val base = url.trimEnd('/')
        if (base.isBlank()) return base
        val last = base.substringAfterLast('/')
        val isDocument = last == "share" ||
            listOf(".json", ".bin", ".zip").any { last.endsWith(it, ignoreCase = true) }
        return if (isDocument) base else "$base/index.json"
    }
}
