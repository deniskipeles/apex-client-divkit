package engine.tools.crypto

import java.math.BigInteger

/**
 * RFC 7748 X25519 in pure Kotlin.
 *
 * The platform `XDH` KeyAgreement only exists from API 33 and this terminal ships to minSdk 24, so
 * a dependency-free implementation is the only option that behaves identically on device and in
 * plain-JVM unit tests. BigInteger arithmetic is irrelevant to performance here: the capability is
 * called once per user action, not in a loop.
 */
object X25519 {

    private val P: BigInteger = BigInteger.TWO.pow(255).subtract(BigInteger.valueOf(19))
    private val A24: BigInteger = BigInteger.valueOf(121665)
    private val BASE_POINT = ByteArray(32).also { it[0] = 9 }

    fun publicKey(privateKey: ByteArray): ByteArray = scalarMult(privateKey, BASE_POINT)

    fun sharedSecret(privateKey: ByteArray, peerPublicKey: ByteArray): ByteArray =
        scalarMult(privateKey, peerPublicKey)

    fun generatePrivateKey(): ByteArray = engine.tools.crypto.CryptoRandom.bytes(32)

    private fun scalarMult(scalar: ByteArray, u: ByteArray): ByteArray {
        require(scalar.size == 32) { "X25519 private key must be 32 bytes" }
        require(u.size == 32) { "X25519 public key must be 32 bytes" }

        val k = scalar.copyOf()
        k[0] = (k[0].toInt() and 248).toByte()
        k[31] = (k[31].toInt() and 127).toByte()
        k[31] = (k[31].toInt() or 64).toByte()

        val scalarInt = fromLittleEndian(k)
        val x1 = fromLittleEndian(u.copyOf().also { it[31] = (it[31].toInt() and 127).toByte() })

        var x2 = BigInteger.ONE
        var z2 = BigInteger.ZERO
        var x3 = x1
        var z3 = BigInteger.ONE
        var swap = false

        for (t in 254 downTo 0) {
            val bit = scalarInt.shiftRight(t).testBit(0)
            if (bit != swap) {
                val tx = x2; x2 = x3; x3 = tx
                val tz = z2; z2 = z3; z3 = tz
                swap = bit
            }
            val a = x2.add(z2).mod(P)
            val aa = a.multiply(a).mod(P)
            val b = x2.subtract(z2).mod(P)
            val bb = b.multiply(b).mod(P)
            val e = aa.subtract(bb).mod(P)
            val c = x3.add(z3).mod(P)
            val d = x3.subtract(z3).mod(P)
            val da = d.multiply(a).mod(P)
            val cb = c.multiply(b).mod(P)
            x3 = da.add(cb).mod(P).pow(2).mod(P)
            z3 = x1.multiply(da.subtract(cb).mod(P).pow(2)).mod(P)
            x2 = aa.multiply(bb).mod(P)
            z2 = e.multiply(aa.add(A24.multiply(e).mod(P))).mod(P)
        }

        if (swap) {
            val tx = x2; x2 = x3; x3 = tx
            val tz = z2; z2 = z3; z3 = tz
        }

        val result = x2.multiply(z2.modPow(P.subtract(BigInteger.TWO), P)).mod(P)
        return toLittleEndian(result)
    }

    private fun fromLittleEndian(bytes: ByteArray): BigInteger {
        val be = ByteArray(bytes.size)
        for (i in bytes.indices) be[i] = bytes[bytes.size - 1 - i]
        return BigInteger(1, be)
    }

    private fun toLittleEndian(value: BigInteger): ByteArray {
        val be = value.toByteArray()
        val out = ByteArray(32)
        val src = if (be.size > 32) be.copyOfRange(be.size - 32, be.size) else be
        for (i in src.indices) out[i] = src[src.size - 1 - i]
        return out
    }
}

object CryptoRandom {
    private val random = java.security.SecureRandom()

    fun bytes(length: Int): ByteArray {
        require(length in 1..1_048_576) { "length must be between 1 and 1048576 bytes" }
        return ByteArray(length).also { random.nextBytes(it) }
    }

    fun uuid(): String = java.util.UUID.randomUUID().toString()
}
