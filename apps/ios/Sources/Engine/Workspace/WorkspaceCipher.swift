import Foundation
import CZlib

#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto
#endif

public struct WorkspaceCipherError: Error, CustomStringConvertible, Equatable {
    public let message: String
    public init(_ message: String) { self.message = message }
    public var description: String { message }
}

/// Seals and opens the `APXW` workspace container, byte-compatible with
/// `engine.workspace.WorkspaceCipher` (Android) and `@apex/workspace-bin` (gateway):
///
///     "APXW" | version (1) | nonce (12) | AES-256-GCM(gzip(bundle JSON))
public enum WorkspaceCipher {
    static let magic: [UInt8] = Array("APXW".utf8)
    static let version: UInt8 = 1
    static let nonceBytes = 12
    static let tagBytes = 16

    /// 64 hex chars → bytes, 43-char base64 + `=` → bytes, any other non-blank text → SHA-256.
    public static func key(from text: String) throws -> [UInt8] {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw WorkspaceCipherError("workspace key is empty") }
        if trimmed.count == 64, trimmed.allSatisfy({ $0.isHexDigit }) {
            return stride(from: 0, to: 64, by: 2).map { offset in
                let start = trimmed.index(trimmed.startIndex, offsetBy: offset)
                let end = trimmed.index(start, offsetBy: 2)
                return UInt8(trimmed[start..<end], radix: 16) ?? 0
            }
        }
        if trimmed.count == 44, trimmed.hasSuffix("="),
           let data = Data(base64Encoded: trimmed) {
            return Array(data)
        }
        return Array(sha256(Array(trimmed.utf8)))
    }

    public static func isEncrypted(_ blob: Data) -> Bool {
        blob.count > 5 && Array(blob.prefix(4)) == magic && blob[4] == version
    }

    public static func encrypt(_ plain: Data, key: [UInt8]) throws -> Data {
        guard key.count == 32 else {
            throw WorkspaceCipherError("workspace key must be 32 bytes, was \(key.count)")
        }
        let compressed = try Gzip.compress(Array(plain))
        let nonce = randomNonce()
        let sealed = try AES.GCM.seal(Data(compressed), using: SymmetricKey(data: key), nonce: AES.GCM.Nonce(data: Data(nonce)))
        var out = Data(magic)
        out.append(version)
        out.append(contentsOf: nonce)
        out.append(sealed.ciphertext)
        out.append(sealed.tag)
        return out
    }

    public static func decrypt(_ blob: Data, key: [UInt8]) throws -> Data {
        guard isEncrypted(blob) else { throw WorkspaceCipherError("not an encrypted workspace bundle") }
        guard blob.count > 5 + nonceBytes + tagBytes else {
            throw WorkspaceCipherError("encrypted workspace bundle is truncated")
        }
        guard key.count == 32 else {
            throw WorkspaceCipherError("workspace key must be 32 bytes, was \(key.count)")
        }
        let body = blob.dropFirst(5)
        let nonce = Data(body.prefix(nonceBytes))
        let sealed = body.dropFirst(nonceBytes)
        let box = try AES.GCM.SealedBox(
            nonce: AES.GCM.Nonce(data: nonce),
            ciphertext: Data(sealed.dropLast(tagBytes)),
            tag: Data(sealed.suffix(tagBytes))
        )
        let compressed = try AES.GCM.open(box, using: SymmetricKey(data: key))
        return Data(try Gzip.decompress(Array(compressed)))
    }

    /// Decrypts an `APXW` blob to its bundle document.
    public static func openBundle(_ blob: Data, key: [UInt8]) throws -> String {
        let plain = try decrypt(blob, key: key)
        guard let text = String(data: plain, encoding: .utf8) else {
            throw WorkspaceCipherError("workspace bundle is not UTF-8")
        }
        return text
    }

    private static func randomNonce() -> [UInt8] {
        var bytes = [UInt8](repeating: 0, count: nonceBytes)
        for index in bytes.indices { bytes[index] = UInt8.random(in: 0...255) }
        return bytes
    }

    private static func sha256(_ bytes: [UInt8]) -> [UInt8] {
        Array(SHA256.hash(data: Data(bytes)))
    }

    static func sha256Hex(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}

/// gzip through the platform zlib, so the container matches Java's `GZIPOutputStream` and the
/// gateway's `CompressionStream`.
enum Gzip {
    static func compress(_ input: [UInt8]) throws -> [UInt8] {
        var stream = z_stream()
        let initStatus = deflateInit2_(
            &stream,
            Z_DEFAULT_COMPRESSION,
            Z_DEFLATED,
            15 + 16,
            8,
            Z_DEFAULT_STRATEGY,
            zlibVersion(),
            Int32(MemoryLayout<z_stream>.size)
        )
        guard initStatus == Z_OK else {
            throw WorkspaceCipherError("gzip init failed (\(initStatus))")
        }
        defer { deflateEnd(&stream) }

        let chunkSize = 32 * 1024
        var output: [UInt8] = []
        var chunk = [UInt8](repeating: 0, count: chunkSize)
        var status: Int32 = Z_OK

        input.withUnsafeBufferPointer { inputBuffer in
            stream.next_in = UnsafeMutablePointer(mutating: inputBuffer.baseAddress)
            stream.avail_in = uInt(inputBuffer.count)
            repeat {
                let produced = chunk.withUnsafeMutableBufferPointer { outBuffer -> Int in
                    stream.next_out = outBuffer.baseAddress
                    stream.avail_out = uInt(chunkSize)
                    status = deflate(&stream, Z_FINISH)
                    return chunkSize - Int(stream.avail_out)
                }
                if produced > 0 { output.append(contentsOf: chunk[0..<produced]) }
            } while status == Z_OK
        }
        guard status == Z_STREAM_END else {
            throw WorkspaceCipherError("gzip deflate failed (\(status))")
        }
        return output
    }

    static func decompress(_ input: [UInt8]) throws -> [UInt8] {
        guard !input.isEmpty else { throw WorkspaceCipherError("gzip input is empty") }
        var stream = z_stream()
        // 15 + 32: gzip or zlib header, decided by the stream itself.
        let initStatus = inflateInit2_(&stream, 15 + 32, zlibVersion(), Int32(MemoryLayout<z_stream>.size))
        guard initStatus == Z_OK else {
            throw WorkspaceCipherError("gunzip init failed (\(initStatus))")
        }
        defer { inflateEnd(&stream) }

        let chunkSize = 32 * 1024
        var output: [UInt8] = []
        var chunk = [UInt8](repeating: 0, count: chunkSize)
        var status: Int32 = Z_OK

        input.withUnsafeBufferPointer { inputBuffer in
            stream.next_in = UnsafeMutablePointer(mutating: inputBuffer.baseAddress)
            stream.avail_in = uInt(inputBuffer.count)
            repeat {
                let produced = chunk.withUnsafeMutableBufferPointer { outBuffer -> Int in
                    stream.next_out = outBuffer.baseAddress
                    stream.avail_out = uInt(chunkSize)
                    status = inflate(&stream, Z_NO_FLUSH)
                    return chunkSize - Int(stream.avail_out)
                }
                if produced > 0 { output.append(contentsOf: chunk[0..<produced]) }
            } while status == Z_OK
        }
        guard status == Z_STREAM_END else {
            throw WorkspaceCipherError("gunzip inflate failed (\(status))")
        }
        return output
    }
}
