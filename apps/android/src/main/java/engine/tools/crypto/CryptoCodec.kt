package engine.tools.crypto

/**
 * Byte/text encodings for the `crypto` capability.
 *
 * Deliberately dependency-free: `java.util.Base64` is API 26+ and `HexFormat` is API 33+, while
 * the terminal ships to minSdk 24 and unit tests run on a plain JVM. A wrong encoding here
 * silently corrupts every key the caller passes, so both directions are covered by
 * `CryptoEngineTest`.
 */
object CryptoCodec {

    fun decode(text: String, encoding: String): ByteArray = when (encoding.lowercase()) {
        "", "utf8", "utf-8", "raw", "text" -> text.toByteArray(Charsets.UTF_8)
        "base64", "b64" -> base64Decode(text)
        "base64url", "b64url" -> base64Decode(text.replace('-', '+').replace('_', '/'))
        "hex" -> hexDecode(text)
        else -> throw CryptoException("unknown encoding '$encoding' (use utf8, base64, base64url or hex)")
    }

    fun encode(bytes: ByteArray, encoding: String): String = when (encoding.lowercase()) {
        "", "base64", "b64" -> base64Encode(bytes)
        "base64url", "b64url" -> base64Encode(bytes).trimEnd('=').replace('+', '-').replace('/', '_')
        "hex" -> hexEncode(bytes)
        "utf8", "utf-8", "raw", "text" -> bytes.toString(Charsets.UTF_8)
        else -> throw CryptoException("unknown encoding '$encoding' (use utf8, base64, base64url or hex)")
    }

    private const val ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

    fun base64Encode(bytes: ByteArray): String {
        val out = StringBuilder((bytes.size + 2) / 3 * 4)
        var i = 0
        while (i + 2 < bytes.size) {
            val n = ((bytes[i].toInt() and 0xff) shl 16) or
                ((bytes[i + 1].toInt() and 0xff) shl 8) or
                (bytes[i + 2].toInt() and 0xff)
            out.append(ALPHABET[(n ushr 18) and 63])
            out.append(ALPHABET[(n ushr 12) and 63])
            out.append(ALPHABET[(n ushr 6) and 63])
            out.append(ALPHABET[n and 63])
            i += 3
        }
        when (bytes.size - i) {
            1 -> {
                val n = (bytes[i].toInt() and 0xff) shl 16
                out.append(ALPHABET[(n ushr 18) and 63])
                out.append(ALPHABET[(n ushr 12) and 63])
                out.append("==")
            }
            2 -> {
                val n = ((bytes[i].toInt() and 0xff) shl 16) or ((bytes[i + 1].toInt() and 0xff) shl 8)
                out.append(ALPHABET[(n ushr 18) and 63])
                out.append(ALPHABET[(n ushr 12) and 63])
                out.append(ALPHABET[(n ushr 6) and 63])
                out.append('=')
            }
        }
        return out.toString()
    }

    fun base64Decode(text: String): ByteArray {
        val clean = text.filterNot { it == '\n' || it == '\r' || it == ' ' || it == '\t' }
        val end = clean.indexOf('=')
        val body = if (end >= 0) clean.substring(0, end) else clean
        if (body.length % 4 == 1) throw CryptoException("invalid base64 length")
        val remainder = body.length % 4
        val out = ByteArray(body.length / 4 * 3 + if (remainder == 0) 0 else remainder - 1)
        var o = 0
        var i = 0
        while (i < body.length) {
            val chunk = minOf(4, body.length - i)
            var n = 0
            for (k in 0 until 4) {
                val c = if (k < chunk) index(body[i + k]) else 0
                n = (n shl 6) or c
            }
            if (chunk >= 2) out[o++] = ((n ushr 16) and 0xff).toByte()
            if (chunk >= 3) out[o++] = ((n ushr 8) and 0xff).toByte()
            if (chunk >= 4) out[o++] = (n and 0xff).toByte()
            i += chunk
        }
        return out
    }

    private fun index(c: Char): Int {
        val v = ALPHABET.indexOf(c)
        if (v < 0) throw CryptoException("invalid base64 character '$c'")
        return v
    }

    fun hexEncode(bytes: ByteArray): String {
        val digits = "0123456789abcdef"
        val out = StringBuilder(bytes.size * 2)
        for (b in bytes) {
            val v = b.toInt() and 0xff
            out.append(digits[v ushr 4]).append(digits[v and 15])
        }
        return out.toString()
    }

    fun hexDecode(text: String): ByteArray {
        val clean = text.trim().removePrefix("0x")
        if (clean.length % 2 != 0) throw CryptoException("invalid hex length")
        val out = ByteArray(clean.length / 2)
        for (i in out.indices) {
            val hi = Character.digit(clean[i * 2], 16)
            val lo = Character.digit(clean[i * 2 + 1], 16)
            if (hi < 0 || lo < 0) throw CryptoException("invalid hex character")
            out[i] = ((hi shl 4) or lo).toByte()
        }
        return out
    }
}

class CryptoException(message: String) : IllegalArgumentException(message)
