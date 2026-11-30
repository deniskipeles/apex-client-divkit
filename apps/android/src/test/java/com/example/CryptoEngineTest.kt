package com.example

import engine.tools.crypto.CryptoCodec
import engine.tools.crypto.CryptoEngine
import engine.tools.crypto.CryptoException
import engine.tools.crypto.X25519
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Reference vectors for the stateless crypto capability.
 *
 * The capability is pure JCE plus in-repo X25519, so it runs on a plain JVM. Pinning RFC values
 * here is what keeps the Android, iOS and desktop implementations honest: the same vectors are
 * conformance cases for the device harness.
 */
class CryptoEngineTest {

    private fun run(op: String, vararg args: Pair<String, String>): Map<String, Any?> =
        CryptoEngine.run(op, mapOf(*args))

    @Test
    fun codecRoundTripsAndMatchesBase64() {
        val bytes = byteArrayOf(0, 1, 2, 127, -1, -128, 42)
        assertEquals(bytes.toList(), CryptoCodec.base64Decode(CryptoCodec.base64Encode(bytes)).toList())
        assertEquals(bytes.toList(), CryptoCodec.hexDecode(CryptoCodec.hexEncode(bytes)).toList())
        assertEquals("aGVsbG8=", CryptoCodec.base64Encode("hello".toByteArray()))
        assertEquals("hello", String(CryptoCodec.base64Decode("aGVsbG8=")))
        assertEquals("aGVsbG8", CryptoCodec.encode("hello".toByteArray(), "base64url"))
        assertEquals("68656c6c6f", CryptoCodec.hexEncode("hello".toByteArray()))
    }

    @Test
    fun digestMatchesTheSha256Vector() {
        val out = run("digest", "alg" to "SHA-256", "data" to "abc", "encoding" to "utf8", "output_encoding" to "hex")
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", out["hash"])
        assertEquals(32, out["bytes"])
    }

    @Test
    fun hmacMatchesTheRfc4231StyleVector() {
        val out = run(
            "hmac",
            "hash" to "SHA-256",
            "key" to "key",
            "key_encoding" to "utf8",
            "data" to "The quick brown fox jumps over the lazy dog",
            "encoding" to "utf8",
            "output_encoding" to "hex"
        )
        assertEquals("HMAC-SHA-256", out["alg"])
        assertEquals("f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8", out["mac"])
    }

    @Test
    fun hkdfMatchesRfc5869CaseOne() {
        val out = run(
            "hkdf",
            "hash" to "SHA-256",
            "ikm" to "0b".repeat(22),
            "encoding" to "hex",
            "salt" to "000102030405060708090a0b0c",
            "salt_encoding" to "hex",
            "info" to "f0f1f2f3f4f5f6f7f8f9",
            "info_encoding" to "hex",
            "length" to "42",
            "output_encoding" to "hex"
        )
        assertEquals(
            "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865",
            out["key"]
        )
    }

    @Test
    fun pbkdf2MatchesTheSha256Vector() {
        val out = run(
            "pbkdf2",
            "hash" to "SHA-256",
            "password" to "password",
            "encoding" to "utf8",
            "salt" to "salt",
            "salt_encoding" to "utf8",
            "iterations" to "1",
            "length" to "32",
            "output_encoding" to "hex"
        )
        assertEquals("120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b", out["key"])
    }

    @Test
    fun x25519MatchesRfc7748() {
        val alicePrivate = CryptoCodec.hexDecode("77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a")
        val bobPublic = CryptoCodec.hexDecode("de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f")
        assertEquals(
            "8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a",
            CryptoCodec.hexEncode(X25519.publicKey(alicePrivate))
        )
        val shared = run(
            "derive_bits",
            "alg" to "x25519",
            "private_key" to CryptoCodec.hexEncode(alicePrivate),
            "public_key" to CryptoCodec.hexEncode(bobPublic),
            "encoding" to "hex",
            "length" to "32",
            "output_encoding" to "hex"
        )
        assertEquals("4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742", shared["bits"])
    }

    @Test
    fun aesGcmRoundTripsAndRejectsTampering() {
        val key = run("generate_key", "alg" to "AES-256", "output_encoding" to "base64")["key"] as String
        val sealed = run(
            "encrypt", "alg" to "AES-GCM", "key" to key, "key_encoding" to "base64",
            "data" to "handoff", "encoding" to "utf8", "output_encoding" to "base64"
        )
        val opened = run(
            "decrypt", "alg" to "AES-GCM", "key" to key, "key_encoding" to "base64",
            "iv" to sealed["iv"] as String, "data" to sealed["ciphertext"] as String,
            "encoding" to "base64", "output_encoding" to "utf8"
        )
        assertEquals("handoff", opened["plaintext"])

        val otherKey = run("generate_key", "alg" to "AES-256", "output_encoding" to "base64")["key"] as String
        val failed = runCatching {
            run(
                "decrypt", "alg" to "AES-GCM", "key" to otherKey, "key_encoding" to "base64",
                "iv" to sealed["iv"] as String, "data" to sealed["ciphertext"] as String,
                "encoding" to "base64", "output_encoding" to "utf8"
            )
        }
        assertTrue("a wrong key must not decrypt", failed.isFailure)
    }

    @Test
    fun aesCbcAndCtrRoundTrip() {
        val key = run("generate_key", "alg" to "AES-128", "output_encoding" to "base64")["key"] as String
        for (alg in listOf("AES-CBC", "AES-CTR")) {
            val sealed = run(
                "encrypt", "alg" to alg, "key" to key, "key_encoding" to "base64",
                "data" to "receipt #1042", "encoding" to "utf8", "output_encoding" to "base64"
            )
            val opened = run(
                "decrypt", "alg" to alg, "key" to key, "key_encoding" to "base64",
                "iv" to sealed["iv"] as String, "data" to sealed["ciphertext"] as String,
                "encoding" to "base64", "output_encoding" to "utf8"
            )
            assertEquals(alg, "receipt #1042", opened["plaintext"])
        }
    }

    @Test
    fun ed25519SignsAndVerifiesButRejectsAlteredData() {
        val pair = run("generate_key", "alg" to "Ed25519", "output_encoding" to "base64")
        val signed = run(
            "sign", "alg" to "Ed25519", "key" to pair["key"] as String, "key_encoding" to "base64",
            "data" to "receipt #1042", "encoding" to "utf8", "output_encoding" to "base64"
        )
        val verified = run(
            "verify", "alg" to "Ed25519", "key" to pair["public_key"] as String, "key_encoding" to "base64",
            "data" to "receipt #1042", "encoding" to "utf8",
            "signature" to signed["signature"] as String, "signature_encoding" to "base64"
        )
        assertEquals(true, verified["valid"])
        assertEquals("VALID", verified["status"])

        val altered = run(
            "verify", "alg" to "Ed25519", "key" to pair["public_key"] as String, "key_encoding" to "base64",
            "data" to "receipt #1043", "encoding" to "utf8",
            "signature" to signed["signature"] as String, "signature_encoding" to "base64"
        )
        assertEquals(false, altered["valid"])
        assertEquals("INVALID", altered["status"])
    }

    @Test
    fun ecdhP256AgreesOnBothSides() {
        val alice = run("generate_key", "alg" to "ECDH-P256", "output_encoding" to "base64")
        val bob = run("generate_key", "alg" to "ECDH-P256", "output_encoding" to "base64")
        val fromAlice = run(
            "derive_bits", "alg" to "ecdh-p256", "private_key" to alice["key"] as String,
            "public_key" to bob["public_key"] as String, "encoding" to "base64", "output_encoding" to "hex"
        )["bits"]
        val fromBob = run(
            "derive_bits", "alg" to "ecdh-p256", "private_key" to bob["key"] as String,
            "public_key" to alice["public_key"] as String, "encoding" to "base64", "output_encoding" to "hex"
        )["bits"]
        assertEquals(fromAlice, fromBob)
        assertTrue((fromAlice as String).length == 64)
    }

    @Test
    fun rsaSignsAndVerifies() {
        val pair = run("generate_key", "alg" to "RSA-2048", "output_encoding" to "base64")
        val signed = run(
            "sign", "alg" to "RSASSA-PKCS1-v1_5", "key" to pair["key"] as String, "key_encoding" to "base64",
            "data" to "manifest", "encoding" to "utf8", "output_encoding" to "base64"
        )
        val verified = run(
            "verify", "alg" to "RSASSA-PKCS1-v1_5", "key" to pair["public_key"] as String,
            "key_encoding" to "base64", "data" to "manifest", "encoding" to "utf8",
            "signature" to signed["signature"] as String, "signature_encoding" to "base64"
        )
        assertEquals(true, verified["valid"])
    }

    @Test
    fun randomBytesAndUuidsAreWellFormed() {
        val random = run("random", "length" to "32", "output_encoding" to "base64")
        assertEquals(32, random["length"])
        assertEquals(64, (random["hex"] as String).length)
        val first = run("random", "length" to "16")["bytes"]
        val second = run("random", "length" to "16")["bytes"]
        assertNotEquals(first, second)

        val uuid = run("random_uuid")["uuid"] as String
        assertTrue(uuid.matches(Regex("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")))
    }

    @Test
    fun unknownOperationsAndAlgorithmsAreRefused() {
        assertTrue(runCatching { run("encrypt_everything") }.exceptionOrNull() is CryptoException)
        assertTrue(runCatching { run("digest", "alg" to "MD5", "data" to "x") }.exceptionOrNull() is CryptoException)
        assertTrue(runCatching { run("hmac", "key" to "k", "key_encoding" to "utf8") }.isSuccess)
        assertFalse(runCatching { run("decrypt", "alg" to "AES-GCM", "key" to "AAAA") }.isSuccess)
    }
}
