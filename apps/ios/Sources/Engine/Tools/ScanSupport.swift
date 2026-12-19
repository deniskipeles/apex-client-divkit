import Foundation

/// One symbology decoded from real pixels or declared by the caller.
///
/// Mirrors Android `engine.tools.scan.ScanResult`. A format is only ever reported from a
/// decoder or an explicit declaration — never inferred from the length of the payload.
public struct ScanResult: Sendable, Equatable {
    public let rawValue: String
    public let format: String
    public let type: String

    public init(rawValue: String, format: String, type: String) {
        self.rawValue = rawValue
        self.format = format
        self.type = type
    }
}

/// One OCR read of a still image or a camera frame.
public struct OcrTextResult: Sendable, Equatable {
    public let text: String
    public let confidence: Double
    public let blockCount: Int

    public init(text: String, confidence: Double, blockCount: Int) {
        self.text = text
        self.confidence = confidence
        self.blockCount = blockCount
    }
}

/// Symbology helpers shared by the scan dispatcher and the hosts.
public enum ScanFormat {
    public static let qrFamily: Set<String> = [
        "QR_CODE", "AZTEC", "PDF_417", "DATA_MATRIX", "MICRO_QR", "MAXICODE"
    ]

    /// Canonicalises a decoder or caller format (`ean-13`, `EAN13` → `EAN_13`).
    public static func canonical(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "UNKNOWN" }
        return trimmed
            .uppercased()
            .replacingOccurrences(of: "-", with: "_")
            .replacingOccurrences(of: " ", with: "_")
    }

    /// `1D` for linear symbologies, `2D` for matrix codes, `UNKNOWN` when nothing was decoded.
    public static func typeOf(_ format: String) -> String {
        let normalized = canonical(format)
        if normalized == "UNKNOWN" { return "UNKNOWN" }
        return qrFamily.contains(normalized) ? "2D" : "1D"
    }

    /// Whether a decoded symbology satisfies a card's `target_format`.
    public static func matches(_ format: String, target: String) -> Bool {
        let target = target.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let normalized = canonical(format)
        switch target {
        case "", "both", "all", "*":
            return true
        case "barcode", "1d", "linear":
            return typeOf(normalized) == "1D"
        case "qr", "2d", "matrix":
            return typeOf(normalized) == "2D"
        default:
            return normalized == canonical(target)
        }
    }
}

/// A text read that consecutive frames agreed on.
public struct OcrConsensusMatch: Sendable, Equatable {
    public let text: String
    public let similarity: Double
    public let framesMatched: Int

    public init(text: String, similarity: Double, framesMatched: Int) {
        self.text = text
        self.similarity = similarity
        self.framesMatched = framesMatched
    }
}

/// Decides when consecutive OCR reads describe the same scene.
///
/// A single frame is a guess: motion blur, a partial line or a reflection turns "TOTAL 12.50"
/// into "TOTAL 12.5O". Requiring two or three reads of the same view to agree within
/// `similarityThreshold` removes that noise without asking the user to press a shutter.
/// Pure Swift on purpose — no AVFoundation or Vision types — so the quorum rules are
/// unit-testable on Linux, exactly like Android's `OcrFrameConsensus`.
public final class OcrFrameConsensus {
    public let requiredMatches: Int
    public let windowSize: Int
    public let similarityThreshold: Double
    public let minChars: Int

    private var window: [String] = []
    private let lock = NSRecursiveLock()

    public init(
        requiredMatches: Int = 2,
        windowSize: Int = 3,
        similarityThreshold: Double = 0.90,
        minChars: Int = 2
    ) {
        precondition(windowSize >= 2, "windowSize (\(windowSize)) must be at least 2")
        precondition(
            requiredMatches >= 2 && requiredMatches <= windowSize,
            "requiredMatches (\(requiredMatches)) must be between 2 and windowSize (\(windowSize))"
        )
        precondition((0.0...1.0).contains(similarityThreshold), "similarityThreshold must be in 0.0..1.0")
        precondition(minChars >= 0, "minChars (\(minChars)) must not be negative")
        self.requiredMatches = requiredMatches
        self.windowSize = windowSize
        self.similarityThreshold = similarityThreshold
        self.minChars = minChars
    }

    public func reset() {
        lock.lock(); defer { lock.unlock() }
        window.removeAll()
    }

    /// Frames currently buffered toward the next consensus, for a "1/2" style progress hint.
    public func bufferedCount() -> Int {
        lock.lock(); defer { lock.unlock() }
        return window.count
    }

    /// Adds one read and returns the consensus when this frame is the `requiredMatches`-th
    /// agreeing one. The window clears on a match so the next read starts from scratch.
    public func push(_ rawText: String) -> OcrConsensusMatch? {
        lock.lock(); defer { lock.unlock() }
        let text = rawText.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalized = OcrFrameConsensus.normalize(text)
        if normalized.count < minChars { return nil }

        if window.count >= windowSize { window.removeFirst() }
        window.append(normalized)
        if window.count < requiredMatches { return nil }

        let current = window[window.count - 1]
        var agreeing = 1
        var weakest = 1.0
        for other in window.dropLast() {
            guard OcrFrameConsensus.canReachThreshold(other, current, threshold: similarityThreshold) else { continue }
            let similarity = OcrFrameConsensus.similarity(other, current)
            if similarity >= similarityThreshold {
                agreeing += 1
                weakest = min(weakest, similarity)
            }
        }
        guard agreeing >= requiredMatches else { return nil }

        let match = OcrConsensusMatch(text: text, similarity: weakest, framesMatched: agreeing)
        window.removeAll()
        return match
    }

    /// Trims each line and collapses horizontal whitespace, so a re-read that only differs by
    /// spacing still counts as the same text. Line structure and case are preserved.
    public static func normalize(_ raw: String) -> String {
        raw.replacingOccurrences(of: "\r\n", with: "\n")
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .map { $0.replacingOccurrences(of: "[ \t]+", with: " ", options: .regularExpression) }
            .filter { !$0.isEmpty }
            .joined(separator: "\n")
    }

    /// 1.0 for identical strings, falling linearly to 0.0 as the edit distance grows.
    public static func similarity(_ a: String, _ b: String) -> Double {
        if a.isEmpty || b.isEmpty { return 0.0 }
        if a == b { return 1.0 }
        let longest = max(a.count, b.count)
        return 1.0 - Double(levenshtein(a, b)) / Double(longest)
    }

    /// A cheap impossibility check: the edit distance is at least the length difference, so a
    /// pair that differs by more than `1 - threshold` of the longer string cannot reach it.
    public static func canReachThreshold(_ a: String, _ b: String, threshold: Double) -> Bool {
        let longest = max(a.count, b.count)
        if longest == 0 { return false }
        return Double(min(a.count, b.count)) >= threshold * Double(longest)
    }

    static func levenshtein(_ a: String, _ b: String) -> Int {
        let short = Array(a.count <= b.count ? a : b)
        let long = Array(a.count <= b.count ? b : a)
        guard !short.isEmpty else { return long.count }
        var previous = Array(0...short.count)
        var current = Array(repeating: 0, count: short.count + 1)
        for i in 1...long.count {
            current[0] = i
            let c = long[i - 1]
            for j in 1...short.count {
                let substitution = short[j - 1] == c ? 0 : 1
                current[j] = min(min(current[j - 1] + 1, previous[j] + 1), previous[j - 1] + substitution)
            }
            swap(&previous, &current)
        }
        return previous[short.count]
    }
}
