import Foundation
import Contract

/// Text embedding. `embedding` is the user-facing capability the cards call
/// (`tools://embedding/text`); `vectorize` stays registered because the shared contract names
/// that id, and both resolve to this one implementation.
///
/// The iOS build carries no sentence-transformer model, so every vector is the hashed lexical
/// fallback and `model` says so — a card that displays the model name must never read
/// `MediaPipe USE-Lite` for floats that came from a hash. An image embedding needs a vision
/// model, so it refuses instead of hashing a URI.
public class VectorizeTool: ToolHandler, @unchecked Sendable {
    public let capability: String
    public let requiredPermissions: Set<String> = []

    public init(capability: String = "vectorize") {
        self.capability = capability
    }

    static let fallbackModel = "Hashed lexical fallback (512-d FNV-1a)"

    public func invoke(args: ToolArgs, ctx: ToolContext) async -> ToolResult {
        let op = (args["op"] ?? args["operation"] ?? "text").lowercased()
        switch op {
        case "text":
            let text = (args["text"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty else {
                return .failed(tool: capability, message: "text embedding requires non-blank 'text'")
            }
            let v = VectorizeTool.embed(text)
            return ToolSupport.success([
                "vector_b64": FloatPacking.pack(v),
                "dim": v.count,
                "source_type": "text",
                "status": "SUCCESS",
                "model": VectorizeTool.fallbackModel,
            ])
        case "image":
            return .unsupported(tool: capability, reason: "No image embedding model is bundled on iOS")
        case "image_text":
            guard let ocrText = args["text"] else {
                return .unsupported(tool: capability, reason: "image_text needs recognized text; no OCR model is bundled on iOS")
            }
            let text = ocrText.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty else {
                return .failed(tool: capability, message: "no text found in image")
            }
            let v = VectorizeTool.embed(text)
            return ToolSupport.success([
                "vector_b64": FloatPacking.pack(v),
                "dim": v.count,
                "source_type": "image_text",
                "status": "SUCCESS",
                "ocr_text": text,
                "model": "OCR + \(VectorizeTool.fallbackModel)",
            ])
        case "text_similarity":
            let textA = (args["a"] ?? args["text_a"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let textB = (args["b"] ?? args["text_b"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !textA.isEmpty, !textB.isEmpty else {
                return .failed(tool: capability, message: "text_similarity requires non-blank 'a' and 'b' text")
            }
            let va = VectorizeTool.embed(textA)
            let vb = VectorizeTool.embed(textB)
            return ToolSupport.success([
                "score": Double(VectorMath.cosine(va, vb)),
                "dim": va.count,
                "method": "cosine",
                "source_type": "text_similarity",
                "status": "SUCCESS",
                "model": VectorizeTool.fallbackModel,
            ])
        case "similarity":
            let a = FloatPacking.unpack(args["a"] ?? "")
            let b = FloatPacking.unpack(args["b"] ?? "")
            guard a.count == b.count, !a.isEmpty else {
                return .failed(tool: capability, message: "similarity requires packed vectors 'a' and 'b'")
            }
            return ToolSupport.success([
                "score": Double(VectorMath.cosine(a, b)), "dim": a.count,
                "method": "cosine", "status": "SUCCESS",
            ])
        default:
            return .failed(tool: capability, message: "Unknown embedding op: \(op)")
        }
    }

    /// Deterministic 512-d L2-normalised embedding derived from the input bytes.
    static func embed(_ text: String, dim: Int = 512) -> [Float] {
        var out = [Float](repeating: 0, count: dim)
        let bytes = Array(text.utf8)
        guard !bytes.isEmpty else { return out }
        for (i, byte) in bytes.enumerated() {
            out[(i * 31 + Int(byte)) % dim] += Float(byte) / 255.0
        }
        return VectorMath.l2(out)
    }
}

/// `embedding` — the id the acme-pos cards call (`tools://embedding/text`). The shared contract
/// declares it so every runtime can route it; the implementation is the text embedder above.
public final class EmbeddingTool: VectorizeTool, @unchecked Sendable {
    public init() { super.init(capability: "embedding") }
}
