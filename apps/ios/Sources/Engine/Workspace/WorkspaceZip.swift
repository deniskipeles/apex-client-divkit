import Foundation
import CZlib

/// Minimal ZIP reader and writer.
///
/// The dev import and the backup manager both need a container that every desktop can open, so
/// the format is plain ZIP rather than a bespoke archive. Only the two methods a desktop writes
/// are supported — stored (0) and deflate (8) — and entries are read through the central
/// directory, so a zip with a prepended stub or a trailing comment still parses.
public enum WorkspaceZip {

    public struct Entry: Sendable, Equatable {
        public let name: String
        public let bytes: Data
        public init(name: String, bytes: Data) {
            self.name = name
            self.bytes = bytes
        }
    }

    public struct ZipError: Error, CustomStringConvertible, Equatable {
        public let message: String
        public init(_ message: String) { self.message = message }
        public var description: String { message }
    }

    /// Uncompressed total a reader will accept. A workspace zip is a folder of JSON and a
    /// database snapshot; anything near this is a mistake, not a workspace.
    public static let maxUncompressedBytes = 250 * 1024 * 1024

    public static func isZip(_ bytes: Data) -> Bool {
        bytes.count >= 4
            && bytes[bytes.startIndex] == 0x50 && bytes[bytes.startIndex + 1] == 0x4B
            && (bytes[bytes.startIndex + 2] == 0x03 || bytes[bytes.startIndex + 2] == 0x05)
            && (bytes[bytes.startIndex + 3] == 0x04 || bytes[bytes.startIndex + 3] == 0x06)
    }

    // MARK: - Reading

    public static func entries(_ data: Data) throws -> [Entry] {
        let bytes = [UInt8](data)
        guard let directory = centralDirectory(bytes) else {
            throw ZipError("not a zip archive (no central directory)")
        }
        var entries: [Entry] = []
        var total = 0
        for record in directory {
            guard !record.name.hasSuffix("/") else { continue }
            let payload = try entryBytes(bytes, record)
            total += payload.count
            guard total <= maxUncompressedBytes else {
                throw ZipError("zip expands past \(maxUncompressedBytes) bytes")
            }
            entries.append(Entry(name: record.name, bytes: payload))
        }
        return entries
    }

    /// Entry names only, for an inspector that must not inflate a 200 MB database.
    public static func names(_ data: Data) -> [String] {
        (centralDirectory([UInt8](data)) ?? []).map(\.name)
    }

    private struct CentralRecord {
        let name: String
        let method: UInt16
        let compressedSize: Int
        let uncompressedSize: Int
        let localOffset: Int
    }

    private static func centralDirectory(_ bytes: [UInt8]) -> [CentralRecord]? {
        // End of central directory: scan backwards for its signature (0x06054b50).
        guard bytes.count >= 22 else { return nil }
        var end = -1
        let lowest = max(0, bytes.count - 66_000)
        var index = bytes.count - 22
        while index >= lowest {
            if readUInt32(bytes, index) == 0x0605_4B50 {
                end = index
                break
            }
            index -= 1
        }
        guard end >= 0 else { return nil }
        let count = Int(readUInt16(bytes, end + 10))
        let start = Int(readUInt32(bytes, end + 16))
        guard start >= 0, start <= bytes.count else { return nil }

        var records: [CentralRecord] = []
        var cursor = start
        for _ in 0..<count {
            guard cursor + 46 <= bytes.count, readUInt32(bytes, cursor) == 0x0201_4B50 else { return records }
            let method = readUInt16(bytes, cursor + 10)
            let compressed = Int(readUInt32(bytes, cursor + 20))
            let uncompressed = Int(readUInt32(bytes, cursor + 24))
            let nameLength = Int(readUInt16(bytes, cursor + 28))
            let extraLength = Int(readUInt16(bytes, cursor + 30))
            let commentLength = Int(readUInt16(bytes, cursor + 32))
            let localOffset = Int(readUInt32(bytes, cursor + 42))
            guard cursor + 46 + nameLength <= bytes.count else { return records }
            let name = String(decoding: bytes[(cursor + 46)..<(cursor + 46 + nameLength)], as: UTF8.self)
            records.append(CentralRecord(
                name: name,
                method: method,
                compressedSize: compressed,
                uncompressedSize: uncompressed,
                localOffset: localOffset
            ))
            cursor += 46 + nameLength + extraLength + commentLength
        }
        return records
    }

    private static func entryBytes(_ bytes: [UInt8], _ record: CentralRecord) throws -> Data {
        let local = record.localOffset
        guard local >= 0, local + 30 <= bytes.count, readUInt32(bytes, local) == 0x0403_4B50 else {
            throw ZipError("bad local header for \(record.name)")
        }
        let nameLength = Int(readUInt16(bytes, local + 26))
        let extraLength = Int(readUInt16(bytes, local + 28))
        let start = local + 30 + nameLength + extraLength
        let end = start + record.compressedSize
        guard start >= 0, end <= bytes.count else { throw ZipError("truncated entry \(record.name)") }
        let raw = Array(bytes[start..<end])
        switch record.method {
        case 0:
            return Data(raw)
        case 8:
            return Data(try inflateRaw(raw, expected: record.uncompressedSize))
        default:
            throw ZipError("unsupported zip method \(record.method) for \(record.name)")
        }
    }

    /// Raw deflate (no header): what a zip entry's method 8 carries.
    static func inflateRaw(_ input: [UInt8], expected: Int = 0) throws -> [UInt8] {
        guard !input.isEmpty else { return [] }
        var stream = z_stream()
        let status = inflateInit2_(&stream, -15, zlibVersion(), Int32(MemoryLayout<z_stream>.size))
        guard status == Z_OK else { throw ZipError("inflate init failed (\(status))") }
        defer { inflateEnd(&stream) }

        let chunkSize = 64 * 1024
        var output: [UInt8] = []
        if expected > 0 { output.reserveCapacity(expected) }
        var chunk = [UInt8](repeating: 0, count: chunkSize)
        var result: Int32 = Z_OK

        input.withUnsafeBufferPointer { buffer in
            stream.next_in = UnsafeMutablePointer(mutating: buffer.baseAddress)
            stream.avail_in = uInt(buffer.count)
            repeat {
                let produced = chunk.withUnsafeMutableBufferPointer { outBuffer -> Int in
                    stream.next_out = outBuffer.baseAddress
                    stream.avail_out = uInt(chunkSize)
                    result = inflate(&stream, Z_NO_FLUSH)
                    return chunkSize - Int(stream.avail_out)
                }
                if produced > 0 { output.append(contentsOf: chunk[0..<produced]) }
            } while result == Z_OK
        }
        guard result == Z_STREAM_END else { throw ZipError("inflate failed (\(result))") }
        return output
    }

    // MARK: - Writing

    /// Packs `entries` as a zip. `deflate` keeps JSON small; a database snapshot is already
    /// compressed, so the caller may store it.
    public static func write(_ entries: [Entry], deflate: Bool = true) throws -> Data {
        var output: [UInt8] = []
        var directory: [UInt8] = []
        var count: UInt16 = 0

        for entry in entries {
            let nameBytes = Array(entry.name.utf8)
            let plain = [UInt8](entry.bytes)
            let crc = crc32(plain)
            let payload: [UInt8]
            let method: UInt16
            if deflate {
                let compressed = try deflateRaw(plain)
                if compressed.count < plain.count {
                    payload = compressed
                    method = 8
                } else {
                    payload = plain
                    method = 0
                }
            } else {
                payload = plain
                method = 0
            }
            let offset = UInt32(output.count)

            output.append(contentsOf: [0x50, 0x4B, 0x03, 0x04])
            output.append(contentsOf: uint16(20))          // version needed
            output.append(contentsOf: uint16(0x0800))      // flags: UTF-8 names
            output.append(contentsOf: uint16(method))
            output.append(contentsOf: uint16(0))           // time
            output.append(contentsOf: uint16(0x21))        // date (1980-01-01)
            output.append(contentsOf: uint32(crc))
            output.append(contentsOf: uint32(UInt32(payload.count)))
            output.append(contentsOf: uint32(UInt32(plain.count)))
            output.append(contentsOf: uint16(UInt16(nameBytes.count)))
            output.append(contentsOf: uint16(0))           // extra
            output.append(contentsOf: nameBytes)
            output.append(contentsOf: payload)

            directory.append(contentsOf: [0x50, 0x4B, 0x01, 0x02])
            directory.append(contentsOf: uint16(20))       // version made by
            directory.append(contentsOf: uint16(20))       // version needed
            directory.append(contentsOf: uint16(0x0800))
            directory.append(contentsOf: uint16(method))
            directory.append(contentsOf: uint16(0))
            directory.append(contentsOf: uint16(0x21))
            directory.append(contentsOf: uint32(crc))
            directory.append(contentsOf: uint32(UInt32(payload.count)))
            directory.append(contentsOf: uint32(UInt32(plain.count)))
            directory.append(contentsOf: uint16(UInt16(nameBytes.count)))
            directory.append(contentsOf: uint16(0))        // extra
            directory.append(contentsOf: uint16(0))        // comment
            directory.append(contentsOf: uint16(0))        // disk
            directory.append(contentsOf: uint16(0))        // internal attrs
            directory.append(contentsOf: uint32(0))        // external attrs
            directory.append(contentsOf: uint32(offset))
            directory.append(contentsOf: nameBytes)
            count += 1
        }

        let directoryOffset = UInt32(output.count)
        output.append(contentsOf: directory)
        output.append(contentsOf: [0x50, 0x4B, 0x05, 0x06])
        output.append(contentsOf: uint16(0))
        output.append(contentsOf: uint16(0))
        output.append(contentsOf: uint16(count))
        output.append(contentsOf: uint16(count))
        output.append(contentsOf: uint32(UInt32(directory.count)))
        output.append(contentsOf: uint32(directoryOffset))
        output.append(contentsOf: uint16(0))
        return Data(output)
    }

    static func deflateRaw(_ input: [UInt8]) throws -> [UInt8] {
        var stream = z_stream()
        let status = deflateInit2_(
            &stream,
            Z_DEFAULT_COMPRESSION,
            Z_DEFLATED,
            -15,
            8,
            Z_DEFAULT_STRATEGY,
            zlibVersion(),
            Int32(MemoryLayout<z_stream>.size)
        )
        guard status == Z_OK else { throw ZipError("deflate init failed (\(status))") }
        defer { deflateEnd(&stream) }

        let chunkSize = 64 * 1024
        var output: [UInt8] = []
        var chunk = [UInt8](repeating: 0, count: chunkSize)
        var result: Int32 = Z_OK

        input.withUnsafeBufferPointer { buffer in
            stream.next_in = UnsafeMutablePointer(mutating: buffer.baseAddress)
            stream.avail_in = uInt(buffer.count)
            repeat {
                let produced = chunk.withUnsafeMutableBufferPointer { outBuffer -> Int in
                    stream.next_out = outBuffer.baseAddress
                    stream.avail_out = uInt(chunkSize)
                    result = deflate(&stream, Z_FINISH)
                    return chunkSize - Int(stream.avail_out)
                }
                if produced > 0 { output.append(contentsOf: chunk[0..<produced]) }
            } while result == Z_OK
        }
        guard result == Z_STREAM_END else { throw ZipError("deflate failed (\(result))") }
        return output
    }

    static func crc32(_ bytes: [UInt8]) -> UInt32 {
        var checksum = CZlib.crc32(0, nil, 0)
        bytes.withUnsafeBufferPointer { buffer in
            checksum = CZlib.crc32(checksum, buffer.baseAddress, uInt(buffer.count))
        }
        return UInt32(truncatingIfNeeded: checksum)
    }

    private static func readUInt16(_ bytes: [UInt8], _ offset: Int) -> UInt16 {
        guard offset + 1 < bytes.count else { return 0 }
        return UInt16(bytes[offset]) | (UInt16(bytes[offset + 1]) << 8)
    }

    private static func readUInt32(_ bytes: [UInt8], _ offset: Int) -> UInt32 {
        guard offset + 3 < bytes.count else { return 0 }
        return UInt32(bytes[offset])
            | (UInt32(bytes[offset + 1]) << 8)
            | (UInt32(bytes[offset + 2]) << 16)
            | (UInt32(bytes[offset + 3]) << 24)
    }

    private static func uint16(_ value: UInt16) -> [UInt8] {
        [UInt8(value & 0xFF), UInt8((value >> 8) & 0xFF)]
    }

    private static func uint32(_ value: UInt32) -> [UInt8] {
        [UInt8(value & 0xFF), UInt8((value >> 8) & 0xFF), UInt8((value >> 16) & 0xFF), UInt8((value >> 24) & 0xFF)]
    }
}
