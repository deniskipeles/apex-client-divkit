import Foundation
import Contract

/// `device.screen@1` — keep-awake, screenshot and screen recording behind one capability.
/// Mirrors Android `engine.tools.impl.ScreenTool`.
///
/// Hardware lives behind sinks the host installs, so the handler stays portable and testable:
/// with no sink an operation answers `UNSUPPORTED` instead of inventing a file. Recording is not
/// implemented on iOS (ReplayKit writes through a preview controller, not a workspace path), so it
/// reports the missing sink rather than a fabricated MP4.
public final class ScreenTool: ToolHandler {
    public let capability = "device.screen@1"
    public let requiredPermissions: Set<String> = []

    public init() {}

    public struct Screenshot: Sendable {
        public let path: String
        public let uri: String
        public let width: Int
        public let height: Int
        public let bytes: Int
        public let imageId: String

        public init(path: String, uri: String, width: Int, height: Int, bytes: Int, imageId: String) {
            self.path = path
            self.uri = uri
            self.width = width
            self.height = height
            self.bytes = bytes
            self.imageId = imageId
        }
    }

    /// Captures the terminal screen and persists it to the workspace media folder.
    public nonisolated(unsafe) static var screenshotSink:
        ((_ tenantId: String, _ format: String, _ quality: Int) async -> Screenshot?)?

    private static let lock = NSLock()
    private static var enabledState = false
    private static var recordingState = false

    public func invoke(args: ToolArgs, ctx: ToolContext) async -> ToolResult {
        let operation = (args["op"] ?? args["operation"] ?? "status").lowercased()
        switch operation {
        case "keep-awake", "keep_awake", "keepawake", "wakelock":
            return await keepAwake(args, forced: nil)
        case "enable", "on", "acquire", "start", "hold":
            return await keepAwake(args, forced: "enable")
        case "disable", "off", "release", "stop", "drop":
            return await keepAwake(args, forced: "disable")
        case "toggle":
            return await keepAwake(args, forced: "toggle")
        case "recording", "record", "screen-recording", "screen_recording":
            return recording(args, forced: nil)
        case "start-recording", "start_recording", "record-start":
            return recording(args, forced: "start")
        case "stop-recording", "stop_recording", "record-stop":
            return recording(args, forced: "stop")
        case "screenshot", "screen-shot", "capture-screen", "capture_screen":
            return await screenshot(args, ctx: ctx)
        case "status", "get_status", "capabilities":
            return status()
        default:
            return .failed(tool: capability, message: "unsupported screen operation '\(operation)'")
        }
    }

    private func keepAwake(_ args: ToolArgs, forced: String?) async -> ToolResult {
        let requested = (forced ?? args["action"] ?? args["subop"] ?? args["state"] ?? "enable").lowercased()
        let current = ScreenTool.isEnabled
        let enabled: Bool
        switch requested {
        case "disable", "off", "release", "stop", "false", "0": enabled = false
        case "toggle": enabled = !current
        default: enabled = true
        }
        let level = (args["level"] ?? args["mode"] ?? "screen").lowercased()
        let timeoutMs = max(args.getInt("timeout_ms", default: 0), 0)
        let tag = args["tag"] ?? "apexkit:screen:keep-awake"

        var forwarded = args.toMap()
        forwarded.removeValue(forKey: "op")
        forwarded["action"] = enabled ? "enable" : "disable"
        let outcome = await KeepAwakeTool().invoke(args: ToolArgs(forwarded), ctx: ToolContext())
        var applied = true
        if case let .success(data) = outcome, let reached = data["enabled"] as? Bool { applied = reached }

        ScreenTool.setEnabled(enabled && applied)
        if enabled && timeoutMs > 0 {
            DispatchQueue.global().asyncAfter(deadline: .now() + .milliseconds(timeoutMs)) {
                ScreenTool.setEnabled(false)
            }
        }
        return ToolSupport.success([
            "status": enabled ? "ENABLED" : "DISABLED",
            "enabled": enabled,
            "level": level,
            "timeout_ms": timeoutMs,
            "tag": tag,
            "applied": applied,
            "timestamp": ToolSupport.nowMs(),
        ])
    }

    private func screenshot(_ args: ToolArgs, ctx: ToolContext) async -> ToolResult {
        guard let sink = ScreenTool.screenshotSink else {
            return .unsupported(tool: capability, reason: "no screen-capture host installed")
        }
        let format = (args["format"] ?? "png").lowercased()
        let quality = min(max(args.getInt("quality", default: 95), 1), 100)
        guard let shot = await sink(ctx.workspaceId, format, quality) else {
            return .failed(tool: capability, message: "screen capture was cancelled or produced no frame")
        }
        return ToolSupport.success([
            "status": "CAPTURED",
            "uri": shot.uri,
            "path": shot.path,
            "width": shot.width,
            "height": shot.height,
            "bytes": shot.bytes,
            "image_id": shot.imageId,
            "format": format,
            "timestamp": ToolSupport.nowMs(),
        ])
    }

    private func recording(_ args: ToolArgs, forced: String?) -> ToolResult {
        let action = (forced ?? args["action"] ?? args["subop"] ?? args["state"] ?? "start").lowercased()
        switch action {
        case "start", "begin", "on":
            if ScreenTool.isRecording {
                return ToolSupport.success([
                    "status": "RECORDING", "recording": true, "recording_id": "", "started_at": 0,
                ])
            }
            return .unsupported(tool: capability, reason: "no screen-recording host installed")
        case "stop", "end", "off":
            if !ScreenTool.isRecording {
                return ToolSupport.success(["status": "IDLE", "recording": false])
            }
            return .unsupported(tool: capability, reason: "no screen-recording host installed")
        case "status":
            return ToolSupport.success(recordingStatus())
        default:
            return .failed(tool: capability, message: "unsupported recording action '\(action)'")
        }
    }

    private func recordingStatus() -> [String: Any?] {
        [
            "status": ScreenTool.isRecording ? "RECORDING" : "IDLE",
            "recording": ScreenTool.isRecording,
            "recording_id": nil as String?,
            "started_at": nil as Int64?,
            "supported_actions": "[\"start\",\"stop\",\"status\"]",
        ]
    }

    private func status() -> ToolResult {
        let enabled = ScreenTool.isEnabled
        let recording = ScreenTool.isRecording
        return ToolSupport.success([
            "status": recording ? "RECORDING" : (enabled ? "ENABLED" : "READY"),
            "enabled": enabled,
            "recording": recording,
            "recording_id": nil as String?,
            "screenshot_supported": ScreenTool.screenshotSink != nil,
            "recording_supported": false,
            "supported_levels": "[\"screen\",\"full\",\"partial\"]",
            "supported_operations": "[\"keep-awake\",\"recording\",\"screenshot\",\"status\"]",
            "timestamp": ToolSupport.nowMs(),
        ])
    }

    // MARK: - State

    public static var isEnabled: Bool {
        lock.lock(); defer { lock.unlock() }
        return enabledState
    }

    public static var isRecording: Bool {
        lock.lock(); defer { lock.unlock() }
        return recordingState
    }

    private static func setEnabled(_ value: Bool) {
        lock.lock(); defer { lock.unlock() }
        enabledState = value
    }
}
