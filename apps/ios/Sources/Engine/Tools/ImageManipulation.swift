import Foundation
import Contract

/// One pixel-processing request, handed to the platform image pipeline.
///
/// The engine cannot decode or encode an image portably, so the work is delegated to a host
/// sink (`CoreImage` on iOS). A build with no sink answers `UNSUPPORTED`: the previous handler
/// reported `SUCCESS` with a `file:///workspaces/…` URI that was never written, which made a
/// card display a broken image and a successful status at the same time.
public struct ImageManipulationRequest: Sendable {
    public let workspaceId: String
    public let source: String
    public let steps: [[String: String]]
    public let outputFormat: String
    public let encoding: String
    public let quality: Int

    public init(
        workspaceId: String,
        source: String,
        steps: [[String: String]],
        outputFormat: String = "png",
        encoding: String = "uri",
        quality: Int = 100
    ) {
        self.workspaceId = workspaceId
        self.source = source
        self.steps = steps
        self.outputFormat = outputFormat
        self.encoding = encoding
        self.quality = quality
    }
}

/// What the host produced: a real file in the tenant's media folder.
public struct ImageManipulationResult: Sendable {
    public let uri: String
    public let imageId: String
    public let width: Int
    public let height: Int
    public let sizeBytes: Int
    public let mimeType: String
    public let operationsApplied: [String]
    public let base64: String?

    public init(
        uri: String,
        imageId: String,
        width: Int,
        height: Int,
        sizeBytes: Int,
        mimeType: String,
        operationsApplied: [String],
        base64: String? = nil
    ) {
        self.uri = uri
        self.imageId = imageId
        self.width = width
        self.height = height
        self.sizeBytes = sizeBytes
        self.mimeType = mimeType
        self.operationsApplied = operationsApplied
        self.base64 = base64
    }
}

/// Universal image manipulation ("vision.image_manipulation@1"). Mirrors Android
/// `ImageManipulationTool`'s operation vocabulary and result shape; all pixel work happens in
/// the host so the same `tools://` and `div-action://` paths share one implementation.
public final class ImageManipulationTool: ToolHandler {
    public let capability = "vision.image_manipulation@1"
    public let requiredPermissions: Set<String> = []

    /// Installed by the app (`CoreImage` + `Vision` person segmentation).
    public nonisolated(unsafe) static var sink: ((_ request: ImageManipulationRequest) async throws -> ImageManipulationResult)?

    public init() {}

    public func invoke(args: ToolArgs, ctx: ToolContext) async -> ToolResult {
        let source = args["uri"] ?? args["image"] ?? args["base64"] ?? args["data_url"]
        guard let source, !source.isEmpty else {
            return .failed(tool: capability, message: "Missing source image argument ('uri', 'base64' or 'data_url')")
        }
        guard let sink = ImageManipulationTool.sink else {
            return .unsupported(tool: capability, reason: "No image pipeline host is installed")
        }

        let steps = ImageManipulationTool.steps(from: args)
        guard !steps.isEmpty else {
            return .failed(tool: capability, message: "No operation to apply; pass 'op' or 'pipeline'")
        }

        let request = ImageManipulationRequest(
            workspaceId: ctx.workspaceId,
            source: source,
            steps: steps,
            outputFormat: (args["format"] ?? args["mime_type"] ?? "png").lowercased(),
            encoding: (args["encoding"] ?? "uri").lowercased(),
            quality: Int(args["quality"] ?? "") ?? 100
        )

        do {
            let result = try await sink(request)
            var data: [String: Any] = [
                "status": "SUCCESS",
                "uri": result.uri,
                "image_id": result.imageId,
                "width": result.width,
                "height": result.height,
                "size_bytes": result.sizeBytes,
                "mime_type": result.mimeType,
                "operations": result.operationsApplied.joined(separator: ","),
                "source_image": source
            ]
            if let base64 = result.base64 { data["base64"] = base64 }
            return ToolSupport.success(data)
        } catch let error as ImageManipulationError {
            return .failed(tool: capability, message: error.message)
        } catch {
            return .failed(tool: capability, message: error.localizedDescription)
        }
    }

    /// A `pipeline` array wins; otherwise the single `op` plus its parameters is one step.
    static func steps(from args: ToolArgs) -> [[String: String]] {
        if let raw = args["pipeline"], let data = raw.data(using: .utf8),
           let parsed = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]], !parsed.isEmpty {
            return parsed.map { step in
                step.reduce(into: [String: String]()) { out, pair in
                    out[pair.key] = ImageManipulationTool.flatString(pair.value)
                }
            }
        }
        let op = args["op"] ?? args["action"] ?? args["operation"] ?? "process"
        let ignored: Set<String> = [
            "uri", "image", "base64", "data_url", "pipeline", "encoding", "format", "mime_type",
            "quality", "out", "result_var", "op", "action", "operation"
        ]
        var step = ["op": op]
        for (key, value) in args.toMap() where !ignored.contains(key) { step[key] = value }
        return [step]
    }

    private static func flatString(_ value: Any) -> String {
        switch value {
        case let text as String: return text
        case let number as NSNumber: return number.stringValue
        case let flag as Bool: return flag ? "true" : "false"
        default: return "\(value)"
        }
    }
}

/// A pipeline failure the card can render verbatim.
public struct ImageManipulationError: Error {
    public let message: String

    public init(_ message: String) {
        self.message = message
    }
}
