import Foundation

/// One value a card expression can produce.
public enum ExpressionValue: Equatable, Sendable {
    case string(String)
    case number(Double)
    case bool(Bool)
    case null

    public var text: String {
        switch self {
        case let .string(value): return value
        case let .number(value):
            if value == value.rounded(), value.magnitude < 9e15 { return String(Int64(value)) }
            return String(value)
        case let .bool(value): return value ? "true" : "false"
        case .null: return ""
        }
    }

    public var numeric: Double? {
        switch self {
        case let .number(value): return value
        case let .string(value): return Double(value)
        case let .bool(value): return value ? 1 : 0
        case .null: return nil
        }
    }

    public var isTruthy: Bool {
        switch self {
        case let .bool(value): return value
        case let .number(value): return value != 0
        case let .string(value):
            let lowered = value.lowercased()
            return !value.isEmpty && lowered != "false" && lowered != "0"
        case .null: return false
        }
    }

    public var string: String? {
        if case let .string(value) = self { return value }
        return nil
    }
}

/// Evaluates the DivKit expression subset the cards use: `@{…}` interpolation, string
/// concatenation with `+`, arithmetic, comparisons, `&&`/`||`/`!`, the ternary `cond ? a : b`,
/// dotted variable references and a fixed function table.
///
/// DivKit evaluates these itself; the iOS host needs its own evaluator because it renders the
/// transformed document with native views. There is no `if()` function — DivKit has none — so a
/// card writes a nested ternary.
public enum DivExpression {

    /// Replaces every `@{…}` in `text`, leaving literal text alone.
    public static func resolve(_ text: String, variables: [String: String]) -> String {
        guard text.contains("@{") else { return text }
        var out = ""
        var index = text.startIndex
        while let start = text.range(of: "@{", range: index..<text.endIndex) {
            out += text[index..<start.lowerBound]
            guard let end = text.range(of: "}", range: start.upperBound..<text.endIndex) else {
                out += text[start.lowerBound...]
                return out
            }
            let source = String(text[start.upperBound..<end.lowerBound])
            out += evaluate(source, variables: variables)?.text ?? ""
            index = end.upperBound
        }
        out += text[index...]
        return out
    }

    /// Evaluates an expression body (without the `@{`/`}` wrapper).
    public static func evaluate(_ source: String, variables: [String: String]) -> ExpressionValue? {
        var parser = Parser(text: source, variables: variables)
        guard let value = try? parser.parseTernary(), parser.isAtEnd else { return nil }
        return value
    }

    /// Evaluates a boolean guard, accepting the `@{…}` wrapper a card writes.
    public static func bool(_ source: String, variables: [String: String]) -> Bool? {
        var text = source.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.hasPrefix("@{"), text.hasSuffix("}") {
            text = String(text.dropFirst(2).dropLast())
        }
        return evaluate(text, variables: variables)?.isTruthy
    }

    /// Resolves `@{…}` in every string of an action payload.
    ///
    /// A payload value that is exactly one expression keeps the expression's type, so
    /// `{"fare": "@{user.fare}"}` sends a number and `{"id": "@{user.id}"}` keeps a long
    /// digit-only identifier as text instead of rounding it through a Double.
    public static func resolvePayload(_ value: JsonValue, variables: [String: String]) -> JsonValue {
        switch value {
        case let .string(text):
            if text.hasPrefix("@{"), text.hasSuffix("}"),
               !text.dropFirst(2).dropLast().contains("}") {
                let body = String(text.dropFirst(2).dropLast())
                switch evaluate(body, variables: variables) {
                case let .number(number):
                    return number == number.rounded() && number.magnitude < 9e15
                        ? .int(Int64(number))
                        : .double(number)
                case let .bool(flag):
                    return .bool(flag)
                case let .string(string):
                    return .string(string)
                case .null, .none:
                    return .string("")
                }
            }
            return .string(resolve(text, variables: variables))
        case let .array(items):
            return .array(items.map { resolvePayload($0, variables: variables) })
        case let .object(pairs):
            return .object(pairs.map { ($0.0, resolvePayload($0.1, variables: variables)) })
        default:
            return value
        }
    }

    // MARK: - Parser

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

        mutating func parseTernary() throws -> ExpressionValue {
            let condition = try parseOr()
            skipSpaces()
            guard match("?") else { return condition }
            let whenTrue = try parseTernary()
            skipSpaces()
            _ = match(":")
            let whenFalse = try parseTernary()
            return condition.isTruthy ? whenTrue : whenFalse
        }

        mutating func parseOr() throws -> ExpressionValue {
            var value = try parseAnd()
            while true {
                skipSpaces()
                guard match("||") else { return value }
                let right = try parseAnd()
                value = .bool(value.isTruthy || right.isTruthy)
            }
        }

        mutating func parseAnd() throws -> ExpressionValue {
            var value = try parseEquality()
            while true {
                skipSpaces()
                guard match("&&") else { return value }
                let right = try parseEquality()
                value = .bool(value.isTruthy && right.isTruthy)
            }
        }

        mutating func parseEquality() throws -> ExpressionValue {
            var value = try parseRelational()
            while true {
                skipSpaces()
                if match("==") {
                    value = .bool(equal(value, try parseRelational()))
                } else if match("!=") {
                    value = .bool(!equal(value, try parseRelational()))
                } else {
                    return value
                }
            }
        }

        mutating func parseRelational() throws -> ExpressionValue {
            var value = try parseAdditive()
            while true {
                skipSpaces()
                if match("<=") {
                    value = .bool(compare(value, try parseAdditive(), { $0 <= $1 }))
                } else if match(">=") {
                    value = .bool(compare(value, try parseAdditive(), { $0 >= $1 }))
                } else if match("<") {
                    value = .bool(compare(value, try parseAdditive(), { $0 < $1 }))
                } else if match(">") {
                    value = .bool(compare(value, try parseAdditive(), { $0 > $1 }))
                } else {
                    return value
                }
            }
        }

        mutating func parseAdditive() throws -> ExpressionValue {
            var value = try parseMultiplicative()
            while true {
                skipSpaces()
                if match("+") {
                    let right = try parseMultiplicative()
                    // `+` concatenates when either side is not a number, like DivKit.
                    if let left = value.numeric, let other = right.numeric,
                       !isString(value) || !isString(right) {
                        value = .number(left + other)
                    } else {
                        value = .string(value.text + right.text)
                    }
                } else if match("-") {
                    let right = try parseMultiplicative()
                    value = .number((value.numeric ?? 0) - (right.numeric ?? 0))
                } else {
                    return value
                }
            }
        }

        mutating func parseMultiplicative() throws -> ExpressionValue {
            var value = try parseUnary()
            while true {
                skipSpaces()
                if match("*") {
                    let right = (try parseUnary()).numeric ?? 0
                    value = .number((value.numeric ?? 0) * right)
                } else if match("/") {
                    let divisor = (try parseUnary()).numeric ?? 0
                    value = divisor == 0 ? .null : .number((value.numeric ?? 0) / divisor)
                } else if match("%") {
                    let divisor = (try parseUnary()).numeric ?? 0
                    value = divisor == 0 ? .null : .number((value.numeric ?? 0).truncatingRemainder(dividingBy: divisor))
                } else {
                    return value
                }
            }
        }

        mutating func parseUnary() throws -> ExpressionValue {
            skipSpaces()
            if match("!") { return .bool(!(try parseUnary()).isTruthy) }
            if match("-") { return .number(-((try parseUnary()).numeric ?? 0)) }
            return try parsePrimary()
        }

        mutating func parsePrimary() throws -> ExpressionValue {
            skipSpaces()
            if match("(") {
                let value = try parseTernary()
                skipSpaces()
                _ = match(")")
                return value
            }
            if index < characters.count, characters[index] == "'" {
                return .string(try parseQuoted())
            }
            if index < characters.count, characters[index].isNumber {
                return .number(parseNumber())
            }
            let name = parseIdentifier()
            guard !name.isEmpty else { return .null }
            skipSpaces()
            if match("(") {
                var arguments: [ExpressionValue] = []
                skipSpaces()
                if !match(")") {
                    repeat {
                        arguments.append(try parseTernary())
                        skipSpaces()
                    } while match(",")
                    _ = match(")")
                }
                return apply(name, arguments)
            }
            switch name {
            case "true": return .bool(true)
            case "false": return .bool(false)
            case "null": return .null
            default: return .string(variables[name] ?? "")
            }
        }

        // MARK: Helpers

        func isString(_ value: ExpressionValue) -> Bool {
            if case .string = value { return true }
            return false
        }

        func equal(_ left: ExpressionValue, _ right: ExpressionValue) -> Bool {
            if let a = left.numeric, let b = right.numeric { return a == b }
            return left.text == right.text
        }

        func compare(_ left: ExpressionValue, _ right: ExpressionValue, _ test: (Double, Double) -> Bool) -> Bool {
            guard let a = left.numeric, let b = right.numeric else { return false }
            return test(a, b)
        }

        mutating func parseNumber() -> Double {
            var text = ""
            while index < characters.count {
                let character = characters[index]
                if character.isNumber || character == "." || character == "e" || character == "E"
                    || ((character == "+" || character == "-") && text.hasSuffix("e")) {
                    text.append(character)
                    index += 1
                } else {
                    break
                }
            }
            return Double(text) ?? 0
        }

        mutating func parseQuoted() throws -> String {
            index += 1
            var out = ""
            while index < characters.count {
                let character = characters[index]
                index += 1
                if character == "'" { return out }
                if character == "\\", index < characters.count {
                    out.append(characters[index])
                    index += 1
                    continue
                }
                out.append(character)
            }
            return out
        }

        mutating func parseIdentifier() -> String {
            var out = ""
            while index < characters.count {
                let character = characters[index]
                if character.isLetter || character.isNumber || character == "_" || character == "." {
                    out.append(character)
                    index += 1
                } else {
                    break
                }
            }
            return out
        }

        func apply(_ name: String, _ arguments: [ExpressionValue]) -> ExpressionValue {
            switch name {
            case "toString", "string":
                return .string(arguments.first?.text ?? "")
            case "toInteger", "toInt":
                guard let value = arguments.first?.numeric else { return .null }
                return .number(value.rounded(.towardZero))
            case "toNumber", "toDouble":
                return .number(arguments.first?.numeric ?? 0)
            case "round":
                return .number((arguments.first?.numeric ?? 0).rounded())
            case "floor":
                return .number((arguments.first?.numeric ?? 0).rounded(.down))
            case "ceil":
                return .number((arguments.first?.numeric ?? 0).rounded(.up))
            case "len":
                return .number(Double(arguments.first?.text.count ?? 0))
            case "min":
                let values = arguments.compactMap(\.numeric)
                return values.isEmpty ? .null : .number(values.min() ?? 0)
            case "max":
                let values = arguments.compactMap(\.numeric)
                return values.isEmpty ? .null : .number(values.max() ?? 0)
            case "coalesce":
                return arguments.first { !$0.text.isEmpty && $0 != .null } ?? .null
            case "contains":
                guard arguments.count >= 2 else { return .bool(false) }
                return .bool(arguments[0].text.contains(arguments[1].text))
            case "upper":
                return .string((arguments.first?.text ?? "").uppercased())
            case "lower":
                return .string((arguments.first?.text ?? "").lowercased())
            case "trim":
                return .string((arguments.first?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines))
            case "substring", "substr":
                let source = arguments.first?.text ?? ""
                let start = Int(arguments.count > 1 ? (arguments[1].numeric ?? 0) : 0)
                let length = Int(arguments.count > 2 ? (arguments[2].numeric ?? 0) : Double(source.count))
                return .string(substring(source, start: start, length: length))
            case "now":
                return .number(Double(Int64(Date().timeIntervalSince1970 * 1000)))
            default:
                return .null
            }
        }

        func substring(_ source: String, start: Int, length: Int) -> String {
            let characters = Array(source)
            guard start >= 0, start < characters.count, length > 0 else { return "" }
            let end = min(start + length, characters.count)
            return String(characters[start..<end])
        }

        mutating func skipSpaces() {
            while index < characters.count, characters[index] == " " || characters[index] == "\n"
                || characters[index] == "\t" || characters[index] == "\r" {
                index += 1
            }
        }

        mutating func match(_ token: String) -> Bool {
            let charactersOfToken = Array(token)
            guard index + charactersOfToken.count <= characters.count else { return false }
            guard Array(characters[index..<(index + charactersOfToken.count)]) == charactersOfToken else {
                return false
            }
            index += charactersOfToken.count
            return true
        }
    }
}
