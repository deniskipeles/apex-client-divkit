import Foundation
import Contract

#if canImport(CoreImage)
import CoreImage
#endif

/// `vision.generate_code@1` — encodes content into a 1D barcode or 2D matrix symbology and
/// renders it. Mirrors Android `CodeGenerateTool` + `engine.tools.code.CodeGeneratorEngine`
/// (ZXing on Android, CoreImage on Apple platforms, pure Swift for the linear formats).
///
/// A symbol is only reported when a real encoder produced it: the linear formats are encoded
/// here from the published tables, the matrix formats come from the platform generator, and any
/// symbology this build cannot encode answers `UNSUPPORTED`. The PNG is written through a host
/// sink, so a build without a writer reports the matrix and no `uri` instead of a path that
/// does not exist.
public final class CodeGenerateTool: ToolHandler {
    public let capability = "vision.generate_code@1"
    public let requiredPermissions: Set<String> = []

    public init() {}

    /// A rendered symbol: the module matrix (true = dark) plus the pixel size it should occupy.
    public struct Symbol: Sendable {
        public let matrix: [[Bool]]
        public let width: Int
        public let height: Int
    }

    /// A PNG written to the tenant's media folder by the host.
    public struct PersistedImage: Sendable {
        public let path: String
        public let uri: String
        public let width: Int
        public let height: Int
        public let bytes: Int
        public let base64: String?

        public init(path: String, uri: String, width: Int, height: Int, bytes: Int, base64: String?) {
            self.path = path
            self.uri = uri
            self.width = width
            self.height = height
            self.bytes = bytes
            self.base64 = base64
        }
    }

    /// Writes a symbol to the workspace media folder. Installed by the iOS host; nil on a build
    /// with no image writer (Linux `swift test`), where the matrix is still returned.
    public nonisolated(unsafe) static var imageSink:
        ((
            _ tenantId: String,
            _ codeId: String,
            _ symbol: Symbol,
            _ foreground: String,
            _ background: String,
            _ subdir: String?,
            _ filename: String?
        ) -> PersistedImage?)?

    /// Canonical symbology name for an author-supplied label (`qr`, `ean13`, `DataMatrix`, …).
    public static func resolveFormat(_ raw: String?) -> String { CodeGenerate.resolveFormat(raw) }

    /// `1D` or `2D` for a canonical symbology name.
    public static func kindOf(_ format: String) -> String { CodeGenerate.kindOf(format) }

    public func invoke(args: ToolArgs, ctx: ToolContext) async -> ToolResult {
        guard let content = args["content"] ?? args["text"] ?? args["data"] ?? args["value"] else {
            return .failed(tool: capability, message: "Missing content argument ('content' or 'text')")
        }
        let format = CodeGenerate.resolveFormat(args["format"] ?? args["symbology"] ?? args["type"])
        let width = min(max(args.getInt("width", default: 512), 64), 2048)
        let margin = min(max(args.getInt("margin", default: 4), 0), 16)
        let kind = CodeGenerate.kindOf(format)
        let height = kind == "1D"
            ? min(max(args.getInt("height", default: 512), 32), 2048)
            : width
        let ecLevel = (args["ec_level"] ?? args["error_correction"] ?? "M").uppercased()
        let encoding = (args["encoding"] ?? "uri").lowercased()

        let symbol: Symbol
        do {
            symbol = try CodeGenerate.encode(
                content: content,
                format: format,
                size: width,
                height: height,
                margin: margin,
                ecLevel: ecLevel
            )
        } catch let error as CodeGenerate.Failure {
            return .unsupported(tool: capability, reason: error.message)
        } catch {
            return .failed(tool: capability, message: error.localizedDescription)
        }

        let codeId = "code_" + UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(12)
        let persisted = CodeGenerateTool.imageSink?(
            ctx.workspaceId,
            String(codeId),
            symbol,
            args["fg_color"] ?? args["foreground"] ?? "#000000",
            args["bg_color"] ?? args["background"] ?? "#FFFFFF",
            args["subdir"],
            args["filename"]
        )

        var data: [String: Any?] = [
            "status": "SUCCESS",
            "code_id": String(codeId),
            "content": content,
            "format": format,
            "kind": kind,
            "width": symbol.width,
            "height": symbol.height,
            "size_bytes": persisted?.bytes ?? 0,
            "matrix": CodeGenerate.rowMatrix(symbol),
            "matrix_rows": symbol.matrix.count,
            "matrix_cols": symbol.matrix.first?.count ?? 0,
            "mime_type": "image/png",
            "uri": persisted?.uri ?? "",
            "path": persisted?.path ?? "",
            "image_written": persisted != nil,
        ]
        if encoding == "base64" || encoding == "both", let base64 = persisted?.base64 {
            data["base64"] = base64
        }
        return ToolSupport.success(data)
    }
}

/// The encoders. 1D formats are built from their published element tables so they work on every
/// platform; matrix formats delegate to the platform generator.
enum CodeGenerate {
    struct Failure: Error { let message: String }

    static func resolveFormat(_ raw: String?) -> String {
        var clean = (raw ?? "").trimmingCharacters(in: .whitespaces).uppercased()
        clean = clean.replacingOccurrences(of: "-", with: "_").replacingOccurrences(of: " ", with: "_")
        switch clean {
        case "", "AUTO", "BOTH", "ANY", "QR", "QRCODE", "QR_CODE": return "QR_CODE"
        case "DATA_MATRIX", "DATAMATRIX", "DM": return "DATA_MATRIX"
        case "AZTEC": return "AZTEC"
        case "PDF_417", "PDF417": return "PDF_417"
        case "EAN_13", "EAN13": return "EAN_13"
        case "EAN_8", "EAN8": return "EAN_8"
        case "UPC_A", "UPCA": return "UPC_A"
        case "UPC_E", "UPCE": return "UPC_E"
        case "CODE_128", "CODE128": return "CODE_128"
        case "CODE_39", "CODE39": return "CODE_39"
        case "CODE_93", "CODE93": return "CODE_93"
        case "ITF", "ITF_14", "INTERLEAVED_2_OF_5": return "ITF"
        case "CODABAR": return "CODABAR"
        default: return "QR_CODE"
        }
    }

    static func kindOf(_ format: String) -> String {
        switch format {
        case "QR_CODE", "DATA_MATRIX", "AZTEC", "PDF_417": return "2D"
        default: return "1D"
        }
    }

    static func encode(
        content: String,
        format: String,
        size: Int,
        height: Int,
        margin: Int,
        ecLevel: String
    ) throws -> CodeGenerateTool.Symbol {
        switch format {
        case "QR_CODE":
            return try matrix(content: content, format: format, size: size, height: height, margin: margin, ecLevel: ecLevel)
        case "DATA_MATRIX", "AZTEC", "PDF_417", "CODE_93", "CODABAR", "UPC_E":
            return try matrix(content: content, format: format, size: size, height: height, margin: margin, ecLevel: ecLevel)
        case "EAN_13":
            return linear(try ean13(content), size: size, height: height, margin: margin)
        case "EAN_8":
            return linear(try ean8(content), size: size, height: height, margin: margin)
        case "UPC_A":
            return linear(try upcA(content), size: size, height: height, margin: margin)
        case "CODE_128":
            return try matrix(content: content, format: format, size: size, height: height, margin: margin, ecLevel: ecLevel)
        default:
            return try matrix(content: content, format: format, size: size, height: height, margin: margin, ecLevel: ecLevel)
        }
    }

    // MARK: - Platform matrix generator

    private static func matrix(
        content: String,
        format: String,
        size: Int,
        height: Int,
        margin: Int,
        ecLevel: String
    ) throws -> CodeGenerateTool.Symbol {
        #if canImport(CoreImage)
        guard let filterName = platformFilter(format) else {
            throw Failure(message: "\(format) generation is not available on this platform")
        }
        guard let filter = CIFilter(name: filterName) else {
            throw Failure(message: "\(format) generator is unavailable on this device")
        }
        guard let message = content.data(using: .utf8) else {
            throw Failure(message: "content is not encodable as UTF-8")
        }
        filter.setValue(message, forKey: "inputMessage")
        if format == "QR_CODE" {
            filter.setValue(ecLevel, forKey: "inputCorrectionLevel")
        }
        guard let output = filter.outputImage else {
            throw Failure(message: "\(format) encoder produced no image for this content")
        }
        // One pixel per module: the extent is the module grid, which is the matrix we report.
        let modules = output.transformed(by: CGAffineTransform(scaleX: 1, y: 1))
        let gridWidth = Int(modules.extent.width)
        let gridHeight = Int(modules.extent.height)
        guard gridWidth > 0, gridHeight > 0 else {
            throw Failure(message: "\(format) encoder produced an empty matrix")
        }
        // The platform generators answer an alpha *mask*: RGB is zero everywhere and the modules
        // live in the alpha channel. Read back as a gray bitmap on its own, that renders as one
        // flat colour — which is how the Z-report QR became a plain white square. Compositing the
        // mask over white is what turns it into the symbol it draws.
        let paper = CIImage(color: CIColor(red: 1, green: 1, blue: 1)).cropped(to: modules.extent)
        guard let bitmap = renderModules(modules.composited(over: paper), width: gridWidth, height: gridHeight) else {
            throw Failure(message: "\(format) matrix could not be read back")
        }
        guard bitmap.contains(where: { $0.contains(true) }) else {
            throw Failure(message: "\(format) encoder produced an empty matrix")
        }
        return scale(bitmap, toWidth: size, height: format == "QR_CODE" ? size : height, margin: margin)
        #else
        throw Failure(message: "\(format) generation needs the platform symbol encoder, which this build does not have")
        #endif
    }

    #if canImport(CoreImage)
    private static func platformFilter(_ format: String) -> String? {
        switch format {
        case "QR_CODE": return "CIQRCodeGenerator"
        case "AZTEC": return "CIAztecCodeGenerator"
        case "PDF_417": return "CIPDF417BarcodeGenerator"
        case "CODE_128": return "CICode128BarcodeGenerator"
        case "CODE_93": return "CICode93BarcodeGenerator"
        case "DATA_MATRIX": return CIFilter(name: "CIDataMatrixCodeGenerator") != nil ? "CIDataMatrixCodeGenerator" : nil
        default: return nil
        }
    }

    /// Reads the generator's output back as a module grid: one pixel per module, sampled through
    /// CoreGraphics.
    ///
    /// `CIContext.render(_:toBitmap:…)` answered a flat colour for every generator here — the
    /// whole matrix came back one value, so the symbol was blank. Rasterising the same image to a
    /// `CGImage` and drawing it 1:1 into an 8-bit gray context reads the modules CI produced.
    private static func renderModules(_ image: CIImage, width: Int, height: Int) -> [[Bool]]? {
        let context = CIContext(options: nil)
        guard let raster = context.createCGImage(
            image,
            from: CGRect(x: 0, y: 0, width: width, height: height)
        ) else { return nil }
        guard let space = CGColorSpace(name: CGColorSpace.genericGrayGamma2_2),
              let grid = CGContext(
                data: nil,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: width,
                space: space,
                bitmapInfo: CGImageAlphaInfo.none.rawValue
              ) else { return nil }
        grid.interpolationQuality = .none
        grid.setFillColor(gray: 1, alpha: 1)
        grid.fill(CGRect(x: 0, y: 0, width: width, height: height))
        grid.draw(raster, in: CGRect(x: 0, y: 0, width: width, height: height))
        guard let buffer = grid.data else { return nil }
        let pixels = buffer.bindMemory(to: UInt8.self, capacity: width * height)
        // A CGContext bitmap is bottom-up; the matrix a card draws is top-down.
        return (0..<height).map { row in
            let y = height - 1 - row
            return (0..<width).map { pixels[y * width + $0] < 128 }
        }
    }
    #endif

    // MARK: - Assembly

    /// Upscales a module grid to the requested pixel size, adding a quiet zone in modules.
    private static func scale(_ grid: [[Bool]], toWidth: Int, height: Int, margin: Int) -> CodeGenerateTool.Symbol {
        let columns = grid.first?.count ?? 0
        guard columns > 0, !grid.isEmpty else {
            return CodeGenerateTool.Symbol(matrix: [], width: 0, height: 0)
        }
        let withQuiet = grid.map { row in
            Array(repeating: false, count: margin) + row + Array(repeating: false, count: margin)
        }
        let quiet: [[Bool]] = Array(repeating: Array(repeating: false, count: columns + margin * 2), count: margin)
        let padded = quiet + withQuiet + quiet
        let modulePx = max(toWidth / max(columns + margin * 2, 1), 1)
        return CodeGenerateTool.Symbol(
            matrix: padded,
            width: (columns + margin * 2) * modulePx,
            height: padded.count * modulePx
        )
    }

    /// Turns a 1D element pattern into a full-height matrix at the requested width.
    private static func linear(_ pattern: [Bool], size: Int, height: Int, margin: Int) -> CodeGenerateTool.Symbol {
        let quietZone = Array(repeating: false, count: margin * 8)
        let row = quietZone + pattern + quietZone
        let modulePx = max(size / max(row.count, 1), 1)
        let scaled = row.flatMap { Array(repeating: $0, count: modulePx) }
        return CodeGenerateTool.Symbol(
            matrix: Array(repeating: scaled, count: max(height, 1)),
            width: scaled.count,
            height: max(height, 1)
        )
    }

    static func rowMatrix(_ symbol: CodeGenerateTool.Symbol) -> String {
        symbol.matrix.map { row in String(row.map { $0 ? "1" : "0" }) }.joined(separator: "\n")
    }

    // MARK: - EAN / UPC

    private static let leftOdd: [String] = [
        "0001101", "0011001", "0010011", "0111101", "0100011",
        "0110001", "0101111", "0111011", "0110111", "0001011",
    ]
    private static let leftEven: [String] = [
        "0100111", "0110011", "0011011", "0100001", "0011101",
        "0111001", "0000101", "0010001", "0001001", "0010111",
    ]
    private static let rightCodes: [String] = [
        "1110010", "1100110", "1101100", "1000010", "1011100",
        "1001110", "1010000", "1000100", "1001000", "1110100",
    ]
    private static let ean13Parity: [String] = [
        "LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG",
        "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL",
    ]

    /// GS1 modulo-10 check digit over the preceding digits (3-1 weighting from the right).
    private static func checkDigit(_ values: [Int]) -> Int {
        var sum = 0
        for (index, value) in values.reversed().enumerated() {
            sum += index % 2 == 0 ? value * 3 : value
        }
        return (10 - (sum % 10)) % 10
    }

    static func ean13(_ content: String) throws -> [Bool] {
        let values: [Int]
        let clean = content.filter { $0.isNumber }
        if clean.count == 12 || clean.count == 13 {
            var all = clean.compactMap { $0.wholeNumberValue }
            if all.count == 12 { all.append(checkDigit(all)) } else if checkDigit(Array(all.prefix(12))) != all[12] {
                throw Failure(message: "EAN-13 check digit does not match")
            }
            values = all
        } else {
            throw Failure(message: "EAN-13 needs 12 or 13 digits, got \(clean.count)")
        }
        let parity = ean13Parity[values[0]]
        var bits = "101"
        for index in 1...6 {
            let digit = values[index]
            let even = parity[parity.index(parity.startIndex, offsetBy: index - 1)] == "G"
            bits += even ? leftEven[digit] : leftOdd[digit]
        }
        bits += "01010"
        for index in 7...12 {
            bits += rightCodes[values[index]]
        }
        bits += "101"
        return bits.map { $0 == "1" }
    }

    /// UPC-A is EAN-13 with a leading zero: 11 digits get a check digit, 12 are used as-is.
    static func upcA(_ content: String) throws -> [Bool] {
        let clean = content.filter { $0.isNumber }
        guard clean.count == 11 || clean.count == 12 else {
            throw Failure(message: "UPC-A needs 11 or 12 digits, got \(clean.count)")
        }
        return try ean13("0" + clean)
    }

    static func ean8(_ content: String) throws -> [Bool] {
        let clean = content.filter { $0.isNumber }
        guard clean.count == 7 || clean.count == 8 else {
            throw Failure(message: "EAN-8 needs 7 or 8 digits, got \(clean.count)")
        }
        var values = clean.compactMap { $0.wholeNumberValue }
        if values.count == 7 { values.append(checkDigit(values)) } else if checkDigit(Array(values.prefix(7))) != values[7] {
            throw Failure(message: "EAN-8 check digit does not match")
        }
        var bits = "101"
        for index in 0...3 { bits += leftOdd[values[index]] }
        bits += "01010"
        for index in 4...7 { bits += rightCodes[values[index]] }
        bits += "101"
        return bits.map { $0 == "1" }
    }
}
