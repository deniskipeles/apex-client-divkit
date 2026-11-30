import Foundation
import Contract
#if canImport(CryptoKit)
import CryptoKit
#endif

/// `crypto@1` — stateless Web Crypto primitives. Mirrors Android `CryptoTool` +
/// `engine.tools.crypto.CryptoEngine`.
///
/// The handler owns no state: no identity, no session, no storage. A workspace that needs a
/// protocol keeps that state in its own collection and chains these operations in a card, so the
/// capability stays universal instead of encoding one protocol's opinion.
///
/// CryptoKit covers the primitives on Apple platforms. On Linux (`swift build` / `swift test`)
/// CryptoKit does not exist, so every operation answers `UNSUPPORTED` with the reason rather than
/// inventing a result.
public final class CryptoTool: ToolHandler {
    public let capability = "crypto@1"
    public let requiredPermissions: Set<String> = []

    public init() {}

    public func invoke(args: ToolArgs, ctx: ToolContext) async -> ToolResult {
        let operation = (args["op"] ?? args["operation"] ?? args["action"] ?? "digest")
            .split(separator: ".").last.map(String.init)?.lowercased() ?? "digest"
        do {
            return try CryptoOps.run(operation, args)
        } catch let error as CryptoOps.Failure {
            return .failed(tool: capability, message: error.message)
        } catch {
            return .failed(tool: capability, message: error.localizedDescription)
        }
    }
}

/// The operation table. Kept in one type so the payload/output shape is read in one place.
enum CryptoOps {
    struct Failure: Error { let message: String }

    static let operations = [
        "digest", "hmac", "hkdf", "pbkdf2", "encrypt", "decrypt", "sign", "verify",
        "derive_bits", "generate_key", "random", "random_uuid",
    ]

    private static let maxBytes = 1_048_576

    static func run(_ op: String, _ args: ToolArgs) throws -> ToolResult {
        #if canImport(CryptoKit)
        switch op {
        case "digest", "hash": return try digest(args)
        case "hmac": return try hmac(args)
        case "hkdf": return try hkdf(args)
        case "pbkdf2": return try pbkdf2(args)
        case "encrypt": return try cipher(args, encrypting: true)
        case "decrypt": return try cipher(args, encrypting: false)
        case "sign": return try sign(args, signing: true)
        case "verify": return try sign(args, signing: false)
        case "derive_bits", "derive", "derivebits": return try deriveBits(args)
        case "generate_key", "generate-key", "generatekey": return try generateKey(args)
        case "random", "get_random_values": return try random(args)
        case "random_uuid", "uuid":
            return ToolSupport.success(["status": "OK", "uuid": UUID().uuidString.lowercased()])
        default:
            throw Failure(
                message: "unsupported crypto operation '\(op)' " +
                    "(digest, hmac, hkdf, pbkdf2, encrypt, decrypt, sign, verify, derive_bits, " +
                    "generate_key, random, random_uuid)"
            )
        }
        #else
        throw Failure(
            message: "crypto/\(op) needs CryptoKit, which this platform does not provide"
        )
        #endif
    }

    // MARK: - helpers

    private static func decode(_ text: String, _ encoding: String) throws -> Data {
        switch encoding.lowercased() {
        case "", "utf8", "utf-8", "raw", "text":
            return Data(text.utf8)
        case "base64", "b64":
            guard let data = Data(base64Encoded: text) else {
                throw Failure(message: "invalid base64")
            }
            return data
        case "base64url", "b64url":
            var padded = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
            while padded.count % 4 != 0 { padded += "=" }
            guard let data = Data(base64Encoded: padded) else {
                throw Failure(message: "invalid base64url")
            }
            return data
        case "hex":
            return try hexDecode(text)
        default:
            throw Failure(message: "unknown encoding '\(encoding)' (use utf8, base64, base64url or hex)")
        }
    }

    private static func encode(_ data: Data, _ encoding: String) throws -> String {
        switch encoding.lowercased() {
        case "", "base64", "b64":
            return data.base64EncodedString()
        case "base64url", "b64url":
            return data.base64EncodedString()
                .replacingOccurrences(of: "+", with: "-")
                .replacingOccurrences(of: "/", with: "_")
                .replacingOccurrences(of: "=", with: "")
        case "hex":
            return data.map { String(format: "%02x", $0) }.joined()
        case "utf8", "utf-8", "raw", "text":
            guard let text = String(data: data, encoding: .utf8) else {
                throw Failure(message: "result is not valid UTF-8; ask for base64")
            }
            return text
        default:
            throw Failure(message: "unknown encoding '\(encoding)' (use utf8, base64, base64url or hex)")
        }
    }

    private static func hexDecode(_ text: String) throws -> Data {
        let clean = text.hasPrefix("0x") ? String(text.dropFirst(2)) : text
        guard clean.count % 2 == 0 else { throw Failure(message: "invalid hex length") }
        var data = Data()
        var index = clean.startIndex
        while index < clean.endIndex {
            let next = clean.index(index, offsetBy: 2)
            guard let byte = UInt8(clean[index..<next], radix: 16) else {
                throw Failure(message: "invalid hex character")
            }
            data.append(byte)
            index = next
        }
        return data
    }

    private static func length(_ args: ToolArgs, _ fallback: Int, _ keys: String...) -> Int {
        for key in keys {
            if let raw = args[key], let value = Int(raw) {
                return min(max(value, 1), maxBytes)
            }
        }
        return fallback
    }

    #if canImport(CryptoKit)
    private static func digest(_ args: ToolArgs) throws -> ToolResult {
        let raw = args["alg"] ?? args["hash"] ?? args["algorithm"] ?? "SHA-256"
        let data = try decode(args["data"] ?? args["input"] ?? args["text"] ?? "",
                              args["encoding"] ?? args["input_encoding"] ?? "utf8")
        let out: Data
        let name: String
        switch raw.lowercased().replacingOccurrences(of: "_", with: "-") {
        case "sha-256", "sha256", "sha-2", "sha2":
            out = Data(SHA256.hash(data: data)); name = "SHA-256"
        case "sha-384", "sha384":
            out = Data(SHA384.hash(data: data)); name = "SHA-384"
        case "sha-512", "sha512":
            out = Data(SHA512.hash(data: data)); name = "SHA-512"
        default:
            throw Failure(message: "unsupported hash '\(raw)' (use SHA-256, SHA-384 or SHA-512)")
        }
        let encoded = try encode(out, args["output_encoding"] ?? "hex")
        return ToolSupport.success(["status": "OK", "alg": name, "hash": encoded, "bytes": out.count])
    }

    private static func hmac(_ args: ToolArgs) throws -> ToolResult {
        let hash = args["hash"] ?? args["alg"] ?? args["algorithm"] ?? "SHA-256"
        let key = try decode(args["key"] ?? args["secret"] ?? "", args["key_encoding"] ?? "base64")
        let data = try decode(args["data"] ?? args["input"] ?? args["text"] ?? "",
                              args["encoding"] ?? args["input_encoding"] ?? "utf8")
        let mac = try authenticationCode(hash, key: key, data: data)
        let encoded = try encode(mac, args["output_encoding"] ?? "hex")
        return ToolSupport.success([
            "status": "OK",
            "alg": "HMAC-\(canonicalHash(hash))",
            "mac": encoded,
            "bytes": mac.count,
        ])
    }

    private static func canonicalHash(_ raw: String) -> String {
        switch raw.lowercased().replacingOccurrences(of: "_", with: "-") {
        case "sha-384", "sha384": return "SHA-384"
        case "sha-512", "sha512": return "SHA-512"
        default: return "SHA-256"
        }
    }

    private static func authenticationCode(_ hash: String, key: Data, data: Data) throws -> Data {
        let symmetric = SymmetricKey(data: key)
        switch canonicalHash(hash) {
        case "SHA-384":
            return Data(HMAC<SHA384>.authenticationCode(for: data, using: symmetric))
        case "SHA-512":
            return Data(HMAC<SHA512>.authenticationCode(for: data, using: symmetric))
        default:
            return Data(HMAC<SHA256>.authenticationCode(for: data, using: symmetric))
        }
    }

    private static func hkdf(_ args: ToolArgs) throws -> ToolResult {
        let hash = canonicalHash(args["hash"] ?? args["alg"] ?? "SHA-256")
        let encoding = args["encoding"] ?? args["input_encoding"] ?? "utf8"
        guard let ikmText = args["ikm"] ?? args["key"] ?? args["secret"] else {
            throw Failure(message: "hkdf needs ikm")
        }
        let ikm = try decode(ikmText, args["key_encoding"] ?? encoding)
        let salt = try decode(args["salt"] ?? "", args["salt_encoding"] ?? encoding)
        let info = try decode(args["info"] ?? "", args["info_encoding"] ?? encoding)
        let size = length(args, 32, "length", "bytes")
        let okm: Data
        switch hash {
        case "SHA-384":
            okm = Data(HKDF<SHA384>.deriveKey(
                inputKeyMaterial: SymmetricKey(data: ikm), salt: salt, info: info, outputByteCount: size
            ).withUnsafeBytes { Data($0) })
        case "SHA-512":
            okm = Data(HKDF<SHA512>.deriveKey(
                inputKeyMaterial: SymmetricKey(data: ikm), salt: salt, info: info, outputByteCount: size
            ).withUnsafeBytes { Data($0) })
        default:
            okm = Data(HKDF<SHA256>.deriveKey(
                inputKeyMaterial: SymmetricKey(data: ikm), salt: salt, info: info, outputByteCount: size
            ).withUnsafeBytes { Data($0) })
        }
        let encoded = try encode(okm, args["output_encoding"] ?? "hex")
        return ToolSupport.success(["status": "OK", "alg": "HKDF-\(hash)", "key": encoded, "length": size])
    }

    private static func pbkdf2(_ args: ToolArgs) throws -> ToolResult {
        let hash = canonicalHash(args["hash"] ?? args["alg"] ?? "SHA-256")
        let encoding = args["encoding"] ?? args["input_encoding"] ?? "utf8"
        guard let passwordText = args["password"] ?? args["data"] ?? args["key"] else {
            throw Failure(message: "pbkdf2 needs a password")
        }
        let password = try decode(passwordText, args["key_encoding"] ?? encoding)
        let salt = try decode(args["salt"] ?? "", args["salt_encoding"] ?? encoding)
        let iterations = min(max(Int(args["iterations"] ?? "") ?? 100_000, 1), 10_000_000)
        let size = length(args, 32, "length", "bytes")

        // RFC 8018 F(P, S, c, i): the block index is appended big-endian to the salt.
        var derived = Data()
        var block: UInt32 = 1
        while derived.count < size {
            var salted = salt
            salted.append(contentsOf: [UInt8(block >> 24 & 0xff), UInt8(block >> 16 & 0xff),
                                       UInt8(block >> 8 & 0xff), UInt8(block & 0xff)])
            var u = try authenticationCode(hash, key: password, data: salted)
            var t = u
            if iterations > 1 {
                for _ in 1..<iterations {
                    u = try authenticationCode(hash, key: password, data: u)
                    for index in 0..<t.count { t[index] ^= u[index] }
                }
            }
            derived.append(t)
            block += 1
        }
        let key = derived.prefix(size)
        let encoded = try encode(Data(key), args["output_encoding"] ?? "hex")
        return ToolSupport.success([
            "status": "OK",
            "alg": "PBKDF2-\(hash)",
            "key": encoded,
            "length": size,
            "iterations": iterations,
        ])
    }

    private static func cipher(_ args: ToolArgs, encrypting: Bool) throws -> ToolResult {
        let alg = (args["alg"] ?? args["algorithm"] ?? "AES-GCM").uppercased().replacingOccurrences(of: "_", with: "-")
        guard alg == "AES-GCM" else {
            throw Failure(message: "crypto/\(encrypting ? "encrypt" : "decrypt") on iOS supports AES-GCM; '\(alg)' needs a platform cipher")
        }
        let key = try decode(args["key"] ?? args["secret"] ?? "", args["key_encoding"] ?? "base64")
        guard [16, 24, 32].contains(key.count) else {
            throw Failure(message: "AES key must be 16, 24 or 32 bytes (got \(key.count))")
        }
        let symmetric = SymmetricKey(data: key)
        let aadText = args["aad"] ?? args["additional_data"]
        let aad = try aadText.map { try decode($0, args["aad_encoding"] ?? "utf8") } ?? Data()

        if encrypting {
            let iv = try (args["iv"] ?? args["nonce"]).map { try decode($0, args["iv_encoding"] ?? "base64") }
                ?? Data((0..<12).map { _ in UInt8.random(in: 0...255) })
            let plaintext = try decode(args["data"] ?? args["plaintext"] ?? args["input"] ?? "",
                                       args["encoding"] ?? "utf8")
            let sealed = try AES.GCM.seal(plaintext, using: symmetric, nonce: try AES.GCM.Nonce(data: iv), authenticating: aad)
            let combined = sealed.ciphertext + sealed.tag
            let encoded = try encode(combined, args["output_encoding"] ?? "base64")
            let ivOut = try encode(iv, args["iv_output_encoding"] ?? "base64")
            return ToolSupport.success([
                "status": "OK",
                "alg": "AES-GCM",
                "ciphertext": encoded,
                "iv": ivOut,
                "bytes": combined.count,
            ])
        }

        guard let ivText = args["iv"] ?? args["nonce"] else {
            throw Failure(message: "decrypt needs the iv the ciphertext was produced with")
        }
        let iv = try decode(ivText, args["iv_encoding"] ?? "base64")
        let combined = try decode(args["data"] ?? args["ciphertext"] ?? args["input"] ?? "",
                                  args["encoding"] ?? "base64")
        guard combined.count > 16 else { throw Failure(message: "ciphertext is too short to hold a tag") }
        let box = try AES.GCM.SealedBox(nonce: try AES.GCM.Nonce(data: iv),
                                        ciphertext: Data(combined.dropLast(16)),
                                        tag: Data(combined.suffix(16)))
        let plaintext = try AES.GCM.open(box, using: symmetric, authenticating: aad)
        let encoded = try encode(plaintext, args["output_encoding"] ?? "utf8")
        return ToolSupport.success([
            "status": "OK",
            "alg": "AES-GCM",
            "plaintext": encoded,
            "bytes": plaintext.count,
        ])
    }

    private static func sign(_ args: ToolArgs, signing: Bool) throws -> ToolResult {
        let alg = (args["alg"] ?? args["algorithm"] ?? "HMAC").uppercased().replacingOccurrences(of: "_", with: "-")
        let encoding = args["encoding"] ?? "utf8"
        let data = try decode(args["data"] ?? args["input"] ?? args["text"] ?? "", encoding)

        if alg == "HMAC" {
            let hash = args["hash"] ?? "SHA-256"
            let key = try decode(args["key"] ?? args["secret"] ?? "", args["key_encoding"] ?? "base64")
            let mac = try authenticationCode(hash, key: key, data: data)
            if signing {
                let encoded = try encode(mac, args["output_encoding"] ?? "base64")
                return ToolSupport.success([
                    "status": "OK", "alg": "HMAC", "signature": encoded, "bytes": mac.count,
                ])
            }
            let provided = try decode(args["signature"] ?? "", args["signature_encoding"] ?? "base64")
            let valid = provided == mac
            return ToolSupport.success(["status": valid ? "VALID" : "INVALID", "valid": valid, "alg": "HMAC"])
        }

        if alg == "ED25519" {
            if signing {
                guard let keyText = args["key"] ?? args["private_key"] else {
                    throw Failure(message: "sign needs a key")
                }
                let raw = try decode(keyText, args["key_encoding"] ?? "base64")
                let privateKey: Curve25519.Signing.PrivateKey
                if raw.count == 32 {
                    privateKey = try Curve25519.Signing.PrivateKey(rawRepresentation: raw)
                } else {
                    privateKey = try Curve25519.Signing.PrivateKey(rawRepresentation: raw.suffix(32))
                }
                let signature = try privateKey.signature(for: data)
                let encoded = try encode(signature, args["output_encoding"] ?? "base64")
                return ToolSupport.success([
                    "status": "OK", "alg": "Ed25519", "signature": encoded, "bytes": signature.count,
                ])
            }
            guard let keyText = args["key"] ?? args["public_key"] else {
                throw Failure(message: "verify needs a public key")
            }
            let raw = try decode(keyText, args["key_encoding"] ?? "base64")
            let publicKey = try Curve25519.Signing.PublicKey(rawRepresentation: raw.suffix(32))
            let signature = try decode(args["signature"] ?? "", args["signature_encoding"] ?? "base64")
            let valid = publicKey.isValidSignature(signature, for: data)
            return ToolSupport.success([
                "status": valid ? "VALID" : "INVALID", "valid": valid, "alg": "Ed25519",
            ])
        }

        throw Failure(message: "crypto/\(signing ? "sign" : "verify") on iOS supports HMAC and Ed25519; '\(alg)' needs a platform signer")
    }

    private static func deriveBits(_ args: ToolArgs) throws -> ToolResult {
        let alg = (args["alg"] ?? args["algorithm"] ?? "x25519").lowercased()
        let encoding = args["encoding"] ?? args["key_encoding"] ?? "base64"
        guard let privateText = args["private_key"] ?? args["key"] else {
            throw Failure(message: "derive_bits needs private_key")
        }
        guard let peerText = args["public_key"] ?? args["peer_public_key"] else {
            throw Failure(message: "derive_bits needs public_key")
        }
        let privateBytes = try decode(privateText, encoding)
        let peerBytes = try decode(peerText, encoding)
        let size = length(args, 32, "length", "bytes")
        let outEncoding = args["output_encoding"] ?? "hex"

        if alg == "x25519" || alg == "curve25519" {
            let privateKey = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: privateBytes.suffix(32))
            let publicKey = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: peerBytes.suffix(32))
            let shared = try privateKey.sharedSecretFromKeyAgreement(with: publicKey)
            let bytes = shared.withUnsafeBytes { Data($0) }
            let publicOut = try encode(privateKey.publicKey.rawRepresentation, outEncoding)
            return ToolSupport.success([
                "status": "OK",
                "alg": "X25519",
                "bits": try encode(Data(bytes.prefix(min(size, bytes.count))), outEncoding),
                "public_key": publicOut,
                "length": min(size, bytes.count),
            ])
        }

        if alg == "ecdh-p256" || alg == "p-256" || alg == "ecdh" {
            throw Failure(message: "EC key material is platform-native; use x25519 for portable key agreement")
        }

        throw Failure(message: "unsupported key agreement '\(alg)' (use x25519 or ecdh-p256)")
    }

    private static func generateKey(_ args: ToolArgs) throws -> ToolResult {
        let alg = (args["alg"] ?? args["algorithm"] ?? "AES-256").uppercased().replacingOccurrences(of: "_", with: "-")
        let encoding = args["output_encoding"] ?? args["key_encoding"] ?? "base64"

        if alg.hasPrefix("AES") {
            let bits = Int(alg.replacingOccurrences(of: "AES-", with: "")) ?? 256
            let bytes = Data((0..<(bits / 8)).map { _ in UInt8.random(in: 0...255) })
            return ToolSupport.success([
                "status": "OK", "type": "secret", "alg": "AES-\(bits)",
                "key": try encode(bytes, encoding), "bytes": bytes.count,
            ])
        }
        if alg == "HMAC" || alg.hasPrefix("HMAC-") {
            let hash = canonicalHash(alg.replacingOccurrences(of: "HMAC-", with: ""))
            let size = length(args, 32, "length", "bytes")
            let bytes = Data((0..<size).map { _ in UInt8.random(in: 0...255) })
            return ToolSupport.success([
                "status": "OK", "type": "secret", "alg": "HMAC-\(hash)",
                "key": try encode(bytes, encoding), "bytes": size,
            ])
        }
        if alg == "ED25519" {
            let privateKey = Curve25519.Signing.PrivateKey()
            return ToolSupport.success([
                "status": "OK", "type": "private", "alg": "Ed25519",
                "key": try encode(privateKey.rawRepresentation, encoding),
                "public_key": try encode(privateKey.publicKey.rawRepresentation, encoding),
            ])
        }
        if alg == "X25519" {
            let privateKey = Curve25519.KeyAgreement.PrivateKey()
            return ToolSupport.success([
                "status": "OK", "type": "private", "alg": "X25519",
                "key": try encode(privateKey.rawRepresentation, encoding),
                "public_key": try encode(privateKey.publicKey.rawRepresentation, encoding),
            ])
        }
        if alg == "ECDH-P256" || alg == "P-256" {
            throw Failure(message: "EC key material is platform-native; use X25519 for portable key pairs")
        }
        throw Failure(message: "unsupported key algorithm '\(alg)' on iOS (AES-128/192/256, HMAC, Ed25519, X25519, ECDH-P256)")
    }
    #endif

    private static func random(_ args: ToolArgs) throws -> ToolResult {
        let size = length(args, 32, "length", "bytes")
        let bytes = Data((0..<size).map { _ in UInt8.random(in: 0...255) })
        let encoded = try encode(bytes, args["output_encoding"] ?? "base64")
        let hex = bytes.map { String(format: "%02x", $0) }.joined()
        return ToolSupport.success([
            "status": "OK", "bytes": encoded, "hex": hex, "length": size,
        ])
    }
}
