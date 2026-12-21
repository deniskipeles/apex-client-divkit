import Foundation

/// RFC 9285 Base45 codec. Mirrors `engine.tools.codec.Base45`.
///
/// The alphabet is fixed by the RFC and includes a space, so input whitespace is not stripped
/// except for CR/LF that scanners sometimes insert between chunks.
public enum Base45 {

    static let alphabet: [Character] = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:")
    static let values: [Int] = {
        var table = [Int](repeating: -1, count: 128)
        for (index, character) in alphabet.enumerated() where character.asciiValue != nil {
            table[Int(character.asciiValue!)] = index
        }
        return table
    }()

    public static func encode(_ bytes: [UInt8]) -> String {
        var out = ""
        var index = 0
        while index < bytes.count {
            let b0 = Int(bytes[index])
            if index + 1 < bytes.count {
                let b1 = Int(bytes[index + 1])
                let value = b0 * 256 + b1
                out.append(alphabet[value % 45])
                out.append(alphabet[(value / 45) % 45])
                out.append(alphabet[value / 2025])
                index += 2
            } else {
                out.append(alphabet[b0 % 45])
                out.append(alphabet[b0 / 45])
                index += 1
            }
        }
        return out
    }

    public static func decode(_ text: String) throws -> [UInt8] {
        // Work on UTF-8 bytes: a CRLF literal is a single Swift `Character`, so filtering
        // `Character`s would leave the pair in place and break the length check.
        let cleaned = Array(text.utf8).filter { $0 != 0x0A && $0 != 0x0D }
        if cleaned.isEmpty { return [] }
        guard cleaned.count % 3 != 1 else { throw Base45Error("Invalid Base45 length") }

        var out: [UInt8] = []
        var index = 0
        while index < cleaned.count {
            let chunk = cleaned.count - index >= 3 ? 3 : 2
            var value = 0
            var multiplier = 1
            for offset in 0..<chunk {
                let code = Int(cleaned[index + offset])
                guard code < 128, values[code] >= 0 else {
                    throw Base45Error("Invalid Base45 character: \(code)")
                }
                value += values[code] * multiplier
                multiplier *= 45
            }
            if chunk == 3 {
                guard value <= 0xFFFF else { throw Base45Error("Invalid Base45 chunk") }
                out.append(UInt8((value >> 8) & 0xff))
                out.append(UInt8(value & 0xff))
            } else {
                guard value <= 0xFF else { throw Base45Error("Invalid Base45 tail") }
                out.append(UInt8(value & 0xff))
            }
            index += chunk
        }
        return out
    }

    public struct Base45Error: Error, CustomStringConvertible, Equatable {
        public let message: String
        public init(_ message: String) { self.message = message }
        public var description: String { message }
    }
}
