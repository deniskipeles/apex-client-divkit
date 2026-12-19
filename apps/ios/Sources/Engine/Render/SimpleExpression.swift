import Foundation

/// Boolean evaluator for the small subset of DivKit expressions a host needs before rendering:
/// a sheet's `visible` guard and a viewfinder's `active` flag.
///
/// DivKit itself evaluates every `@{…}` in the card. The host only needs to know *whether* a
/// conditional block is on, so it can present a sheet or attach a camera. This evaluator
/// therefore understands comparisons, `&&`, `||`, `!`, parentheses and literals — not the full
/// DivKit function table.
public enum SimpleExpression {

    public static func evaluateBoolean(_ expression: String, variables: [String: String]) -> Bool? {
        var text = expression.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.hasPrefix("@{") && text.hasSuffix("}") {
            text = String(text.dropFirst(2).dropLast())
        }
        var parser = Parser(text: text, variables: variables)
        guard let value = try? parser.parseOr(), parser.isAtEnd else { return nil }
        return value.isTruthy
    }

    enum Value: Equatable {
        case string(String)
        case number(Double)
        case bool(Bool)
        case null

        var isTruthy: Bool {
            switch self {
            case let .bool(value): return value
            case let .number(value): return value != 0
            case let .string(value):
                let lowered = value.lowercased()
                return !value.isEmpty && lowered != "false" && lowered != "0"
            case .null: return false
            }
        }

        var numeric: Double? {
            switch self {
            case let .number(value): return value
            case let .string(value): return Double(value)
            case let .bool(value): return value ? 1 : 0
            case .null: return nil
            }
        }

        var text: String {
            switch self {
            case let .string(value): return value
            case let .number(value):
                return value == value.rounded() ? String(Int64(value)) : String(value)
            case let .bool(value): return value ? "true" : "false"
            case .null: return ""
            }
        }
    }

    struct Parser {
        let characters: [Character]
        var index = 0
        let variables: [String: String]

        init(text: String, variables: [String: String]) {
            characters = Array(text)
            self.variables = variables
        }

        var isAtEnd: Bool {
            var copy = self
            copy.skipSpaces()
            return copy.index >= copy.characters.count
        }

        mutating func parseOr() throws -> Value {
            var value = try parseAnd()
            while true {
                skipSpaces()
                guard match("||") else { return value }
                let right = try parseAnd()
                value = .bool(value.isTruthy || right.isTruthy)
            }
        }

        mutating func parseAnd() throws -> Value {
            var value = try parseUnary()
            while true {
                skipSpaces()
                guard match("&&") else { return value }
                let right = try parseUnary()
                value = .bool(value.isTruthy && right.isTruthy)
            }
        }

        mutating func parseUnary() throws -> Value {
            skipSpaces()
            if match("!") {
                let value = try parseUnary()
                return .bool(!value.isTruthy)
            }
            return try parseComparison()
        }

        mutating func parseComparison() throws -> Value {
            let left = try parsePrimary()
            skipSpaces()
            for op in ["==", "!=", ">=", "<=", ">", "<"] {
                if match(op) {
                    let right = try parsePrimary()
                    return .bool(compare(left, right, op))
                }
            }
            return left
        }

        mutating func parsePrimary() throws -> Value {
            skipSpaces()
            guard index < characters.count else { throw ParseError.empty }
            if match("(") {
                let value = try parseOr()
                skipSpaces()
                guard match(")") else { throw ParseError.unbalanced }
                return value
            }
            if let quote = peek(), quote == "'" || quote == "\"" {
                return .string(try parseString(quote))
            }
            let word = parseWord()
            if word.isEmpty { throw ParseError.unexpected }
            if word == "true" { return .bool(true) }
            if word == "false" { return .bool(false) }
            if word == "null" { return .null }
            if let number = Double(word) { return .number(number) }
            return .string(variables[word] ?? "")
        }

        mutating func parseString(_ quote: Character) throws -> String {
            index += 1
            var out = ""
            while index < characters.count {
                let character = characters[index]
                index += 1
                if character == quote { return out }
                if character == "\\", index < characters.count {
                    out.append(characters[index])
                    index += 1
                    continue
                }
                out.append(character)
            }
            throw ParseError.unterminated
        }

        mutating func parseWord() -> String {
            let start = index
            while index < characters.count {
                let character = characters[index]
                if character.isLetter || character.isNumber || character == "_" || character == "." || character == "-" {
                    index += 1
                } else {
                    break
                }
            }
            return String(characters[start..<index])
        }

        func compare(_ left: Value, _ right: Value, _ op: String) -> Bool {
            if let a = left.numeric, let b = right.numeric {
                switch op {
                case "==": return a == b
                case "!=": return a != b
                case ">=": return a >= b
                case "<=": return a <= b
                case ">": return a > b
                case "<": return a < b
                default: return false
                }
            }
            let a = left.text
            let b = right.text
            switch op {
            case "==": return a == b
            case "!=": return a != b
            case ">=": return a >= b
            case "<=": return a <= b
            case ">": return a > b
            case "<": return a < b
            default: return false
            }
        }

        mutating func skipSpaces() {
            while index < characters.count, characters[index].isWhitespace { index += 1 }
        }

        func peek() -> Character? {
            index < characters.count ? characters[index] : nil
        }

        mutating func match(_ token: String) -> Bool {
            let tokenCharacters = Array(token)
            guard index + tokenCharacters.count <= characters.count else { return false }
            guard Array(characters[index..<(index + tokenCharacters.count)]) == tokenCharacters else { return false }
            index += tokenCharacters.count
            return true
        }

        enum ParseError: Error {
            case empty
            case unbalanced
            case unexpected
            case unterminated
        }
    }
}
