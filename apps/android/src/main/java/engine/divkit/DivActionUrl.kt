package engine.divkit

/**
 * Parses the legacy URL form of DivKit's typed actions.
 *
 * A card writes a variable as `div-action://set_variable?name=pos_view&value=cart`. DivKit only
 * evaluates that through its own handler, and the value may hold an `@{…}` expression, so the app
 * parses it and evaluates it against the live controller instead of passing it on.
 */
internal object DivActionUrl {

    private const val SET_VARIABLE = "div-action://set_variable"

    /** Query parameters of any action URL; `+` stays literal (see [decode]). */
    fun params(url: String): Map<String, String> = url.substringAfter('?', "")
        .split('&')
        .mapNotNull { part ->
            val index = part.indexOf('=')
            if (index <= 0) null else decode(part.substring(0, index)) to decode(part.substring(index + 1))
        }
        .toMap()

    /** `name to value` of a `set_variable` URL, or null for any other URL. */
    fun setVariable(url: String): Pair<String, String>? {
        if (!url.startsWith(SET_VARIABLE)) return null
        val params = params(url)
        val name = params["name"]?.takeIf { it.isNotBlank() } ?: return null
        return name to (params["value"] ?: "")
    }

    /**
     * Percent-decodes without the `+`-means-space rule of form encoding: cards carry values such
     * as `Restocked +5 Coffee Grinder` unencoded, and turning `+` into a space would corrupt them.
     */
    private fun decode(raw: String): String {
        if (!raw.contains('%')) return raw
        val out = StringBuilder(raw.length)
        var index = 0
        while (index < raw.length) {
            val char = raw[index]
            if (char == '%' && index + 2 < raw.length) {
                val code = raw.substring(index + 1, index + 3).toIntOrNull(16)
                if (code != null) {
                    out.append(code.toChar())
                    index += 3
                    continue
                }
            }
            out.append(char)
            index++
        }
        return out.toString()
    }
}
