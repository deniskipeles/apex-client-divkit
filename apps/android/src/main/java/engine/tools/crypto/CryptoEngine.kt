package engine.tools.crypto

import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec
import java.security.spec.MGF1ParameterSpec
import java.security.spec.PKCS8EncodedKeySpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec
import java.security.spec.PSSParameterSpec

/**
 * The `crypto` capability: a stateless, unopinionated mirror of the Web Crypto API.
 *
 * Every operation is a pure function of its arguments — no keys, sessions or counters are stored
 * anywhere by the engine. A workspace that wants a protocol (ratchet, envelope, handshake) keeps
 * that state in its own collection and chains these operations in a card, which is what makes the
 * capability universal instead of opinionated.
 *
 * Semantics follow `SubtleCrypto` where a stateless equivalent exists: `digest`, `hmac`, `hkdf`,
 * `pbkdf2`, `encrypt`/`decrypt` (AES-GCM/CBC/CTR, RSA-OAEP), `sign`/`verify` (HMAC, Ed25519,
 * ECDSA-P256, RSASSA-PKCS1-v1_5, RSA-PSS), `deriveBits` (X25519, ECDH-P256), `generateKey`,
 * `getRandomValues` and `randomUUID`. `docs/tools/crypto.md` carries the mapping table.
 */
object CryptoEngine {

    private const val MAX_BYTES = 1_048_576

    fun run(op: String, args: Map<String, String>): Map<String, Any?> = when (op.lowercase()) {
        "digest", "hash" -> digest(args)
        "hmac" -> hmac(args)
        "hkdf" -> hkdf(args)
        "pbkdf2" -> pbkdf2(args)
        "encrypt" -> cipher(args, encrypting = true)
        "decrypt" -> cipher(args, encrypting = false)
        "sign" -> sign(args)
        "verify" -> verify(args)
        "derive_bits", "derive", "derivebits" -> deriveBits(args)
        "generate_key", "generate-key", "generatekey" -> generateKey(args)
        "random", "get_random_values" -> random(args)
        "random_uuid", "uuid" -> mapOf("status" to "OK", "uuid" to CryptoRandom.uuid())
        else -> throw CryptoException(
            "unsupported crypto operation '$op' " +
                "(digest, hmac, hkdf, pbkdf2, encrypt, decrypt, sign, verify, derive_bits, " +
                "generate_key, random, random_uuid)"
        )
    }

    // ---------------------------------------------------------------------
    // hashes and KDFs
    // ---------------------------------------------------------------------

    private fun digest(args: Map<String, String>): Map<String, Any?> {
        val alg = hashName(args.arg("alg", "hash", "algorithm") ?: "SHA-256")
        val data = CryptoCodec.decode(args.arg("data", "input", "text") ?: "", args.arg("encoding", "input_encoding") ?: "utf8")
        val out = MessageDigest.getInstance(alg).digest(data)
        val encoding = args.arg("output_encoding") ?: "hex"
        return mapOf(
            "status" to "OK",
            "alg" to alg,
            "hash" to CryptoCodec.encode(out, encoding),
            "bytes" to out.size
        )
    }

    private fun hmac(args: Map<String, String>): Map<String, Any?> {
        val hash = hashName(args.arg("hash", "alg", "algorithm") ?: "SHA-256")
        val key = CryptoCodec.decode(
            args.arg("key", "secret") ?: throw CryptoException("hmac needs a key"),
            args.arg("key_encoding") ?: "base64"
        )
        val data = CryptoCodec.decode(args.arg("data", "input", "text") ?: "", args.arg("encoding", "input_encoding") ?: "utf8")
        val mac = mac(hash, key, data)
        return mapOf(
            "status" to "OK",
            "alg" to "HMAC-$hash",
            "mac" to CryptoCodec.encode(mac, args.arg("output_encoding") ?: "hex"),
            "bytes" to mac.size
        )
    }

    private fun hkdf(args: Map<String, String>): Map<String, Any?> {
        val hash = hashName(args.arg("hash", "alg", "algorithm") ?: "SHA-256")
        val encoding = args.arg("encoding", "input_encoding") ?: "utf8"
        val ikm = CryptoCodec.decode(args.arg("ikm", "key", "secret") ?: throw CryptoException("hkdf needs ikm"), args.arg("key_encoding") ?: encoding)
        val salt = CryptoCodec.decode(args.arg("salt") ?: "", args.arg("salt_encoding") ?: encoding)
        val info = CryptoCodec.decode(args.arg("info") ?: "", args.arg("info_encoding") ?: encoding)
        val length = (args.arg("length", "bytes")?.toIntOrNull() ?: 32).coerceIn(1, MAX_BYTES)
        val prk = mac(hash, if (salt.isEmpty()) ByteArray(MessageDigest.getInstance(hash).digestLength) else salt, ikm)
        val okm = hkdfExpand(hash, prk, info, length)
        return mapOf(
            "status" to "OK",
            "alg" to "HKDF-$hash",
            "key" to CryptoCodec.encode(okm, args.arg("output_encoding") ?: "hex"),
            "length" to length
        )
    }

    private fun pbkdf2(args: Map<String, String>): Map<String, Any?> {
        val hash = hashName(args.arg("hash", "alg", "algorithm") ?: "SHA-256")
        val encoding = args.arg("encoding", "input_encoding") ?: "utf8"
        val password = CryptoCodec.decode(args.arg("password", "data", "key") ?: throw CryptoException("pbkdf2 needs a password"), args.arg("key_encoding") ?: encoding)
        val salt = CryptoCodec.decode(args.arg("salt") ?: "", args.arg("salt_encoding") ?: encoding)
        val iterations = (args.arg("iterations")?.toIntOrNull() ?: 100_000).coerceIn(1, 10_000_000)
        val length = (args.arg("length", "bytes")?.toIntOrNull() ?: 32).coerceIn(1, MAX_BYTES)
        val key = pbkdf2Bytes(hash, password, salt, iterations, length)
        return mapOf(
            "status" to "OK",
            "alg" to "PBKDF2-$hash",
            "key" to CryptoCodec.encode(key, args.arg("output_encoding") ?: "hex"),
            "length" to length,
            "iterations" to iterations
        )
    }

    // ---------------------------------------------------------------------
    // AEAD / block ciphers
    // ---------------------------------------------------------------------

    private fun cipher(args: Map<String, String>, encrypting: Boolean): Map<String, Any?> {
        val alg = cipherName(args.arg("alg", "algorithm") ?: "AES-GCM")
        val key = CryptoCodec.decode(
            args.arg("key", "secret") ?: throw CryptoException("${if (encrypting) "encrypt" else "decrypt"} needs a key"),
            args.arg("key_encoding") ?: "base64"
        )

        if (alg == "RSA-OAEP") {
            val keyFactory = KeyFactory.getInstance("RSA")
            val cipher = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding")
            return if (encrypting) {
                val data = CryptoCodec.decode(args.arg("data", "input", "text") ?: "", args.arg("encoding") ?: "utf8")
                cipher.init(Cipher.ENCRYPT_MODE, keyFactory.generatePublic(X509EncodedKeySpec(key)))
                val out = cipher.doFinal(data)
                mapOf("status" to "OK", "alg" to alg, "ciphertext" to CryptoCodec.encode(out, args.arg("output_encoding") ?: "base64"), "bytes" to out.size)
            } else {
                val data = CryptoCodec.decode(args.arg("data", "ciphertext", "input") ?: throw CryptoException("decrypt needs data"), args.arg("encoding") ?: "base64")
                cipher.init(Cipher.DECRYPT_MODE, keyFactory.generatePrivate(PKCS8EncodedKeySpec(key)))
                val out = cipher.doFinal(data)
                mapOf("status" to "OK", "alg" to alg, "plaintext" to CryptoCodec.encode(out, args.arg("output_encoding") ?: "utf8"), "bytes" to out.size)
            }
        }

        require(key.size in listOf(16, 24, 32)) { "AES key must be 16, 24 or 32 bytes (got ${key.size})" }
        val secretKey = SecretKeySpec(key, "AES")
        val ivEncoding = args.arg("iv_encoding") ?: "base64"
        val declaredIv = args.arg("iv", "nonce")?.let { CryptoCodec.decode(it, ivEncoding) }
        val aad = args.arg("aad", "additional_data")?.takeIf { it.isNotEmpty() }
            ?.let { CryptoCodec.decode(it, args.arg("aad_encoding") ?: "utf8") }

        val jce = when (alg) {
            "AES-GCM" -> Cipher.getInstance("AES/GCM/NoPadding")
            "AES-CBC" -> Cipher.getInstance("AES/CBC/PKCS5Padding")
            else -> Cipher.getInstance("AES/CTR/NoPadding")
        }

        val data = CryptoCodec.decode(
            args.arg("data", if (encrypting) "plaintext" else "ciphertext", "input") ?: "",
            args.arg("encoding") ?: if (encrypting) "utf8" else "base64"
        )

        if (encrypting) {
            val iv = declaredIv ?: CryptoRandom.bytes(if (alg == "AES-GCM") 12 else 16)
            when (alg) {
                "AES-GCM" -> {
                    val tagBits = (args.arg("tag_length", "tag_bits")?.toIntOrNull() ?: 128).coerceIn(96, 128)
                    jce.init(Cipher.ENCRYPT_MODE, secretKey, GCMParameterSpec(tagBits, iv))
                    if (aad != null) jce.updateAAD(aad)
                }
                else -> jce.init(Cipher.ENCRYPT_MODE, secretKey, IvParameterSpec(iv))
            }
            val out = jce.doFinal(data)
            return mapOf(
                "status" to "OK",
                "alg" to alg,
                "ciphertext" to CryptoCodec.encode(out, args.arg("output_encoding") ?: "base64"),
                "iv" to CryptoCodec.encode(iv, args.arg("iv_output_encoding") ?: "base64"),
                "bytes" to out.size
            )
        }

        val iv = declaredIv ?: throw CryptoException("decrypt needs the iv the ciphertext was produced with")
        when (alg) {
            "AES-GCM" -> {
                val tagBits = (args.arg("tag_length", "tag_bits")?.toIntOrNull() ?: 128).coerceIn(96, 128)
                jce.init(Cipher.DECRYPT_MODE, secretKey, GCMParameterSpec(tagBits, iv))
                if (aad != null) jce.updateAAD(aad)
            }
            else -> jce.init(Cipher.DECRYPT_MODE, secretKey, IvParameterSpec(iv))
        }
        val out = jce.doFinal(data)
        return mapOf(
            "status" to "OK",
            "alg" to alg,
            "plaintext" to CryptoCodec.encode(out, args.arg("output_encoding") ?: "utf8"),
            "bytes" to out.size
        )
    }

    // ---------------------------------------------------------------------
    // signatures
    // ---------------------------------------------------------------------

    private fun sign(args: Map<String, String>): Map<String, Any?> {
        val alg = signName(args.arg("alg", "algorithm") ?: "HMAC")
        val encoding = args.arg("encoding") ?: "utf8"
        val data = CryptoCodec.decode(args.arg("data", "input", "text") ?: "", encoding)
        val keyText = args.arg("key", "private_key", "secret") ?: throw CryptoException("sign needs a key")
        val key = CryptoCodec.decode(keyText, args.arg("key_encoding") ?: "base64")

        val signature = when (alg) {
            "HMAC" -> mac(hashName(args.arg("hash") ?: "SHA-256"), key, data)
            "Ed25519" -> {
                val priv = KeyFactory.getInstance("Ed25519").generatePrivate(PKCS8EncodedKeySpec(key))
                Signature.getInstance("Ed25519").run {
                    initSign(priv)
                    update(data)
                    sign()
                }
            }
            "ECDSA-P256" -> {
                val priv = ecPrivateKey(key)
                Signature.getInstance("SHA256withECDSA").run {
                    initSign(priv)
                    update(data)
                    sign()
                }
            }
            "RSASSA-PKCS1-V1_5" -> {
                val priv = rsaPrivateKey(key)
                Signature.getInstance("SHA256withRSA").run {
                    initSign(priv)
                    update(data)
                    sign()
                }
            }
            else -> {
                val priv = rsaPrivateKey(key)
                Signature.getInstance("RSASSA-PSS").run {
                    setParameter(PSSParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA256, 32, 1))
                    initSign(priv)
                    update(data)
                    sign()
                }
            }
        }
        return mapOf(
            "status" to "OK",
            "alg" to alg,
            "signature" to CryptoCodec.encode(signature, args.arg("output_encoding") ?: "base64"),
            "bytes" to signature.size
        )
    }

    private fun verify(args: Map<String, String>): Map<String, Any?> {
        val alg = signName(args.arg("alg", "algorithm") ?: "HMAC")
        val encoding = args.arg("encoding") ?: "utf8"
        val data = CryptoCodec.decode(args.arg("data", "input", "text") ?: "", encoding)
        val keyText = args.arg("key", "public_key", "secret") ?: throw CryptoException("verify needs a key")
        val key = CryptoCodec.decode(keyText, args.arg("key_encoding") ?: "base64")
        val signature = CryptoCodec.decode(
            args.arg("signature") ?: throw CryptoException("verify needs a signature"),
            args.arg("signature_encoding") ?: "base64"
        )

        val valid = try {
            when (alg) {
                "HMAC" -> MessageDigest.isEqual(mac(hashName(args.arg("hash") ?: "SHA-256"), key, data), signature)
                "Ed25519" -> {
                    val pub = KeyFactory.getInstance("Ed25519").generatePublic(X509EncodedKeySpec(key))
                    Signature.getInstance("Ed25519").run {
                        initVerify(pub)
                        update(data)
                        verify(signature)
                    }
                }
                "ECDSA-P256" -> {
                    val pub = ecPublicKey(key)
                    Signature.getInstance("SHA256withECDSA").run {
                        initVerify(pub)
                        update(data)
                        verify(signature)
                    }
                }
                "RSASSA-PKCS1-V1_5" -> {
                    val pub = rsaPublicKey(key)
                    Signature.getInstance("SHA256withRSA").run {
                        initVerify(pub)
                        update(data)
                        verify(signature)
                    }
                }
                else -> {
                    val pub = rsaPublicKey(key)
                    Signature.getInstance("RSASSA-PSS").run {
                        setParameter(PSSParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA256, 32, 1))
                        initVerify(pub)
                        update(data)
                        verify(signature)
                    }
                }
            }
        } catch (e: Exception) {
            throw CryptoException("verify failed: ${e.message ?: e::class.java.simpleName}")
        }

        return mapOf(
            "status" to if (valid) "VALID" else "INVALID",
            "valid" to valid,
            "alg" to alg
        )
    }

    // ---------------------------------------------------------------------
    // key agreement and key generation
    // ---------------------------------------------------------------------

    private fun deriveBits(args: Map<String, String>): Map<String, Any?> {
        val alg = args.arg("alg", "algorithm")?.lowercase() ?: "x25519"
        val encoding = args.arg("encoding", "key_encoding") ?: "base64"
        val privateKey = CryptoCodec.decode(args.arg("private_key", "key") ?: throw CryptoException("derive_bits needs private_key"), encoding)
        val peerKey = CryptoCodec.decode(args.arg("public_key", "peer_public_key") ?: throw CryptoException("derive_bits needs public_key"), encoding)
        val length = args.arg("length", "bytes")?.toIntOrNull() ?: 32

        return when (alg) {
            "x25519", "curve25519" -> {
                val shared = X25519.sharedSecret(privateKey, peerKey)
                mapOf(
                    "status" to "OK",
                    "alg" to "X25519",
                    "bits" to CryptoCodec.encode(shared.copyOf(length.coerceIn(1, 32)), args.arg("output_encoding") ?: "hex"),
                    "public_key" to CryptoCodec.encode(X25519.publicKey(privateKey), args.arg("output_encoding") ?: "hex"),
                    "length" to length.coerceIn(1, 32)
                )
            }
            "ecdh-p256", "p-256", "ecdh" -> {
                val agreement = KeyAgreement.getInstance("ECDH")
                agreement.init(ecPrivateKey(privateKey))
                agreement.doPhase(ecPublicKey(peerKey), true)
                val shared = agreement.generateSecret()
                mapOf(
                    "status" to "OK",
                    "alg" to "ECDH-P256",
                    "bits" to CryptoCodec.encode(shared.copyOf(length.coerceIn(1, shared.size)), args.arg("output_encoding") ?: "hex"),
                    "length" to length.coerceIn(1, shared.size)
                )
            }
            else -> throw CryptoException("unsupported key agreement '$alg' (use x25519 or ecdh-p256)")
        }
    }

    private fun generateKey(args: Map<String, String>): Map<String, Any?> {
        val alg = (args.arg("alg", "algorithm") ?: "AES-256").uppercase().replace('_', '-')
        val encoding = args.arg("output_encoding", "key_encoding") ?: "base64"
        return when {
            alg.startsWith("AES") -> {
                val bits = alg.removePrefix("AES-").toIntOrNull() ?: 256
                val generator = KeyGenerator.getInstance("AES")
                generator.init(bits.coerceIn(128, 256))
                val key = generator.generateKey().encoded
                mapOf("status" to "OK", "type" to "secret", "alg" to "AES-$bits", "key" to CryptoCodec.encode(key, encoding), "bytes" to key.size)
            }
            alg == "HMAC" || alg.startsWith("HMAC-") -> {
                val hash = hashName(alg.removePrefix("HMAC-").ifEmpty { "SHA-256" })
                val length = (args.arg("length", "bytes")?.toIntOrNull() ?: 32).coerceIn(16, 512)
                mapOf("status" to "OK", "type" to "secret", "alg" to "HMAC-$hash", "key" to CryptoCodec.encode(CryptoRandom.bytes(length), encoding), "bytes" to length)
            }
            alg == "ED25519" -> {
                val pair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair()
                mapOf(
                    "status" to "OK",
                    "type" to "private",
                    "alg" to "Ed25519",
                    "key" to CryptoCodec.encode(pair.private.encoded, encoding),
                    "public_key" to CryptoCodec.encode(pair.public.encoded, encoding)
                )
            }
            alg == "X25519" -> {
                val priv = X25519.generatePrivateKey()
                mapOf(
                    "status" to "OK",
                    "type" to "private",
                    "alg" to "X25519",
                    "key" to CryptoCodec.encode(priv, encoding),
                    "public_key" to CryptoCodec.encode(X25519.publicKey(priv), encoding)
                )
            }
            alg == "ECDH-P256" || alg == "P-256" -> {
                val generator = KeyPairGenerator.getInstance("EC")
                generator.initialize(ECGenParameterSpec("secp256r1"))
                val pair = generator.generateKeyPair()
                mapOf(
                    "status" to "OK",
                    "type" to "private",
                    "alg" to "ECDH-P256",
                    "key" to CryptoCodec.encode(rawEcPrivate(pair.private), encoding),
                    "public_key" to CryptoCodec.encode(rawEcPublic(pair.public), encoding)
                )
            }
            alg.startsWith("RSA") -> {
                val bits = alg.removePrefix("RSA-").toIntOrNull() ?: 2048
                val generator = KeyPairGenerator.getInstance("RSA")
                generator.initialize(bits.coerceIn(2048, 4096))
                val pair = generator.generateKeyPair()
                mapOf(
                    "status" to "OK",
                    "type" to "private",
                    "alg" to "RSA-$bits",
                    "key" to CryptoCodec.encode(pair.private.encoded, encoding),
                    "public_key" to CryptoCodec.encode(pair.public.encoded, encoding)
                )
            }
            else -> throw CryptoException("unsupported key algorithm '$alg' (AES-128/192/256, HMAC, Ed25519, X25519, ECDH-P256, RSA-2048)")
        }
    }

    private fun random(args: Map<String, String>): Map<String, Any?> {
        val length = (args.arg("length", "bytes")?.toIntOrNull() ?: 32).coerceIn(1, MAX_BYTES)
        val bytes = CryptoRandom.bytes(length)
        return mapOf(
            "status" to "OK",
            "bytes" to CryptoCodec.encode(bytes, args.arg("output_encoding") ?: "base64"),
            "hex" to CryptoCodec.hexEncode(bytes),
            "length" to length
        )
    }

    // ---------------------------------------------------------------------
    // primitives
    // ---------------------------------------------------------------------

    private fun hashName(raw: String): String = when (raw.lowercase().replace("_", "-")) {
        "sha-1", "sha1" -> "SHA-1"
        "sha-256", "sha256", "sha-2", "sha2" -> "SHA-256"
        "sha-384", "sha384" -> "SHA-384"
        "sha-512", "sha512" -> "SHA-512"
        else -> throw CryptoException("unsupported hash '$raw' (use SHA-1, SHA-256, SHA-384 or SHA-512)")
    }

    private fun cipherName(raw: String): String = when (raw.uppercase().replace('_', '-')) {
        "AES-GCM", "AESGCM", "GCM" -> "AES-GCM"
        "AES-CBC", "AESCBC", "CBC" -> "AES-CBC"
        "AES-CTR", "AESCTR", "CTR" -> "AES-CTR"
        "RSA-OAEP", "RSAOAEP", "OAEP" -> "RSA-OAEP"
        else -> throw CryptoException("unsupported cipher '$raw' (use AES-GCM, AES-CBC, AES-CTR or RSA-OAEP)")
    }

    private fun signName(raw: String): String = when (raw.uppercase().replace('_', '-')) {
        "HMAC" -> "HMAC"
        "ED25519" -> "Ed25519"
        "ECDSA-P256", "ECDSA", "P-256" -> "ECDSA-P256"
        "RSASSA-PKCS1-V1-5", "RSASSA-PKCS1-V1_5", "RSASSA" -> "RSASSA-PKCS1-V1_5"
        "RSA-PSS", "PSS" -> "RSA-PSS"
        else -> throw CryptoException("unsupported signature algorithm '$raw' (use HMAC, Ed25519, ECDSA-P256, RSASSA-PKCS1-v1_5 or RSA-PSS)")
    }

    private fun mac(hash: String, key: ByteArray, data: ByteArray): ByteArray {
        val jceName = "Hmac" + hash.replace("-", "")
        val mac = Mac.getInstance(jceName)
        mac.init(SecretKeySpec(key, jceName))
        return mac.doFinal(data)
    }

    private fun hkdfExpand(hash: String, prk: ByteArray, info: ByteArray, length: Int): ByteArray {
        val out = ByteArrayOutputStream()
        var previous = ByteArray(0)
        var counter = 1
        while (out.size() < length) {
            previous = mac(hash, prk, previous + info + byteArrayOf(counter.toByte()))
            out.write(previous)
            counter++
        }
        return out.toByteArray().copyOf(length)
    }

    /**
     * PBKDF2-HMAC-SHA256 key derivation for portable backups. Kept internal so the backup
     * archive uses the same primitive as `tools://crypto/pbkdf2` without going through strings.
     */
    internal fun deriveBackupKey(
        password: ByteArray,
        salt: ByteArray,
        iterations: Int = 100_000,
        length: Int = 32
    ): ByteArray = pbkdf2Bytes("SHA-256", password, salt, iterations, length)

    private fun pbkdf2Bytes(hash: String, password: ByteArray, salt: ByteArray, iterations: Int, length: Int): ByteArray {
        val hLen = MessageDigest.getInstance(hash).digestLength
        val out = ByteArrayOutputStream()
        var block = 1
        while (out.size() < length) {
            val index = byteArrayOf(
                (block ushr 24).toByte(),
                (block ushr 16).toByte(),
                (block ushr 8).toByte(),
                block.toByte()
            )
            var u = mac(hash, password, salt + index)
            val t = u.copyOf()
            for (i in 1 until iterations) {
                u = mac(hash, password, u)
                for (k in t.indices) t[k] = (t[k].toInt() xor u[k].toInt()).toByte()
            }
            out.write(t)
            block++
        }
        return out.toByteArray().copyOf(length)
    }

    // ---------------------------------------------------------------------
    // EC / RSA key material
    // ---------------------------------------------------------------------

    private val ecParams: ECParameterSpec by lazy {
        val params = AlgorithmParameters.getInstance("EC")
        params.init(ECGenParameterSpec("secp256r1"))
        params.getParameterSpec(ECParameterSpec::class.java)
    }

    private fun ecPrivateKey(bytes: ByteArray): PrivateKey {
        val spec = if (bytes.isNotEmpty() && bytes[0] == 0x30.toByte()) {
            PKCS8EncodedKeySpec(bytes)
        } else {
            ECPrivateKeySpec(BigInteger(1, bytes), ecParams)
        }
        return KeyFactory.getInstance("EC").generatePrivate(spec)
    }

    private fun ecPublicKey(bytes: ByteArray): PublicKey {
        val spec = if (bytes.isNotEmpty() && bytes[0] == 0x30.toByte()) {
            X509EncodedKeySpec(bytes)
        } else {
            if (bytes.size != 65 || bytes[0] != 0x04.toByte()) {
                throw CryptoException("ECDH-P256 public key must be 65-byte uncompressed or X.509 DER")
            }
            ECPublicKeySpec(
                ECPoint(BigInteger(1, bytes.copyOfRange(1, 33)), BigInteger(1, bytes.copyOfRange(33, 65))),
                ecParams
            )
        }
        return KeyFactory.getInstance("EC").generatePublic(spec)
    }

    private fun rawEcPrivate(key: PrivateKey): ByteArray {
        val s = (key as java.security.interfaces.ECPrivateKey).s
        val out = ByteArray(32)
        val bytes = s.toByteArray()
        val src = if (bytes.size > 32) bytes.copyOfRange(bytes.size - 32, bytes.size) else bytes
        System.arraycopy(src, 0, out, 32 - src.size, src.size)
        return out
    }

    private fun rawEcPublic(key: PublicKey): ByteArray {
        val point = (key as java.security.interfaces.ECPublicKey).w
        fun fixed(value: BigInteger): ByteArray {
            val bytes = value.toByteArray()
            val out = ByteArray(32)
            val src = if (bytes.size > 32) bytes.copyOfRange(bytes.size - 32, bytes.size) else bytes
            System.arraycopy(src, 0, out, 32 - src.size, src.size)
            return out
        }
        return byteArrayOf(0x04) + fixed(point.affineX) + fixed(point.affineY)
    }

    private fun rsaPrivateKey(bytes: ByteArray): PrivateKey =
        KeyFactory.getInstance("RSA").generatePrivate(PKCS8EncodedKeySpec(bytes))

    private fun rsaPublicKey(bytes: ByteArray): PublicKey =
        KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(bytes))
}

private fun Map<String, String>.arg(vararg keys: String): String? =
    keys.firstNotNullOfOrNull { key -> this[key]?.takeIf { it.isNotEmpty() } }
