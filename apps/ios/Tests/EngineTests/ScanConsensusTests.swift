import XCTest
@testable import Engine

/// The quorum rules that keep a single blurred camera frame from reporting a line of text, and
/// the symbology rules that keep a scan from inventing a format.
final class ScanConsensusTests: XCTestCase {

    func testASingleFrameIsNotARead() {
        let consensus = OcrFrameConsensus()
        XCTAssertNil(consensus.push("TOTAL 12.50"))
        XCTAssertEqual(consensus.bufferedCount(), 1)
    }

    func testTwoAgreeingFramesProduceAConsensus() {
        let consensus = OcrFrameConsensus()
        XCTAssertNil(consensus.push("TOTAL 12.50"))
        let match = consensus.push("TOTAL 12.50")
        XCTAssertEqual(match?.text, "TOTAL 12.50")
        XCTAssertEqual(match?.framesMatched, 2)
        XCTAssertEqual(match?.similarity, 1.0)
        // A match clears the window, so the next read starts from scratch.
        XCTAssertEqual(consensus.bufferedCount(), 0)
    }

    func testADisagreeingFrameDoesNotReachQuorum() {
        let consensus = OcrFrameConsensus()
        XCTAssertNil(consensus.push("TOTAL 12.50"))
        XCTAssertNil(consensus.push("SUBTOTAL 99.00"))
        XCTAssertNil(consensus.push("RECEIPT 2024"))
    }

    func testOneWrongCharacterStillAgrees() {
        let consensus = OcrFrameConsensus()
        XCTAssertNil(consensus.push("TOTAL 12.50"))
        XCTAssertNotNil(consensus.push("TOTAL 12.5O"))
    }

    func testNormalizationIgnoresSpacingAndLinePadding() {
        let consensus = OcrFrameConsensus()
        XCTAssertNil(consensus.push("  TOTAL   12.50 \n"))
        XCTAssertNotNil(consensus.push("TOTAL 12.50"))
    }

    func testShortTextIsIgnored() {
        let consensus = OcrFrameConsensus(minChars: 3)
        XCTAssertNil(consensus.push("ok"))
        XCTAssertNil(consensus.push("ok"))
        XCTAssertEqual(consensus.bufferedCount(), 0)
    }

    func testSimilarityIsNormalizedEditDistance() {
        XCTAssertEqual(OcrFrameConsensus.similarity("abc", "abc"), 1.0)
        XCTAssertEqual(OcrFrameConsensus.similarity("abc", ""), 0.0)
        XCTAssertEqual(OcrFrameConsensus.similarity("abc", "abd"), 1.0 - 1.0 / 3.0, accuracy: 1e-9)
        XCTAssertFalse(OcrFrameConsensus.canReachThreshold("abc", "abcdefgh", threshold: 0.9))
    }

    func testFormatTypeFollowsTheSymbologyFamily() {
        XCTAssertEqual(ScanFormat.typeOf("QR_CODE"), "2D")
        XCTAssertEqual(ScanFormat.typeOf("pdf-417"), "2D")
        XCTAssertEqual(ScanFormat.typeOf("EAN_13"), "1D")
        XCTAssertEqual(ScanFormat.typeOf("UNKNOWN"), "UNKNOWN")
    }

    func testTargetFormatFiltering() {
        XCTAssertTrue(ScanFormat.matches("QR_CODE", target: "both"))
        XCTAssertTrue(ScanFormat.matches("QR_CODE", target: "qr"))
        XCTAssertTrue(ScanFormat.matches("EAN_13", target: "1d"))
        XCTAssertTrue(ScanFormat.matches("ean-13", target: "EAN_13"))
        XCTAssertFalse(ScanFormat.matches("EAN_13", target: "qr"))
        // An undeclared format only satisfies an unfiltered card.
        XCTAssertFalse(ScanFormat.matches("UNKNOWN", target: "qr"))
        XCTAssertTrue(ScanFormat.matches("UNKNOWN", target: "both"))
    }

    func testCanonicalisation() {
        XCTAssertEqual(ScanFormat.canonical(" ean-13 "), "EAN_13")
        XCTAssertEqual(ScanFormat.canonical("QR Code"), "QR_CODE")
        XCTAssertEqual(ScanFormat.canonical(""), "UNKNOWN")
    }
}
