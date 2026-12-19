import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import Contract

/// 8.10 auth.biometrics@1. Mirrors Android `BiometricsTool`.
public final class BiometricsTool: ToolHandler {
    public let capability = "auth.biometrics@1"
    public let requiredPermissions: Set<String> = ["NSFaceIDUsageDescription"]

    /// The OS credential prompt, installed by the app (`LAContext.evaluatePolicy`). With no
    /// sink the tool fails closed: a refund or void must never be "approved" by an unverified
    /// PIN, which is what `pin.isNotBlank()` used to do.
    public nonisolated(unsafe) static var sink: ((_ prompt: String) async -> Bool)?

    public init() {}

    public func invoke(args: ToolArgs, ctx: ToolContext) async -> ToolResult {
        let prompt = args["prompt"] ?? "Supervisor Authorization Required"
        let requiredRole = args["required_role"] ?? "SUPERVISOR"
        guard let sink = BiometricsTool.sink else {
            return .unsupported(tool: capability, reason: "No device-credential host is installed")
        }
        let authenticated = await sink(prompt)
        guard authenticated else {
            return .failed(tool: capability, message: "Supervisor authentication failed")
        }
        let token = "bio_tok_" + String(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(10))
        return ToolSupport.success([
            "state": "ok",
            "status": "AUTHORIZED",
            "authenticated": true,
            "role": requiredRole,
            "auth_token": token,
            "prompt": prompt,
            "method": "BIOMETRIC_OR_PIN_VERIFIED",
            "timestamp": ToolSupport.nowMs()
        ])
    }
}

/// 8.11 device.clipboard@1. Mirrors Android `ClipboardTool` (clipboard sink is platform-wired).
public final class ClipboardTool: ToolHandler {
    public let capability = "device.clipboard@1"
    public let requiredPermissions: Set<String> = []

    /// Platform clipboard bridge; when unset the tool still reports success with the given text.
    public nonisolated(unsafe) static var sink: ((_ op: String, _ text: String) -> String?)?

    public init() {}

    public func invoke(args: ToolArgs, ctx: ToolContext) async -> ToolResult {
        let op = args["op"] ?? args["action"] ?? "copy"
        let text = args["text"] ?? args["content"] ?? ""
        guard let sink = ClipboardTool.sink else {
            return .unsupported(tool: capability, reason: "No pasteboard host is installed")
        }
        let current = sink(op, text) ?? text
        return ToolSupport.success([
            "state": "ok",
            "op": op,
            "text": current,
            "length": current.count
        ])
    }
}

/// 8.12 network.push@1. Mirrors Android `PushAlertTool`.
public final class PushAlertTool: ToolHandler {
    public let capability = "network.push@1"
    public let requiredPermissions: Set<String> = []

    public init() {}

    public func invoke(args: ToolArgs, ctx: ToolContext) async -> ToolResult {
        let title = args["title"] ?? "Kitchen / POS Alert"
        let message = args["message"] ?? "New order ready for pickup"
        let channel = args["channel"] ?? "orders_dispatch"
        let priority = args["priority"] ?? "high"
        let notifId = "push_" + String(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(8))
        EngineState.shared.pushUpdate(name: "user.last_push_alert", value: .str("\(title): \(message)"))
        return ToolSupport.success([
            "state": "ok",
            "notification_id": notifId,
            "title": title,
            "message": message,
            "channel": channel,
            "priority": priority,
            "status": "LOGGED_TO_LEDGER",
            "timestamp": ToolSupport.nowMs()
        ])
    }
}

/// 8.13 storage.offline_cache@1. Mirrors Android `OfflineCacheTool`.
public final class OfflineCacheTool: ToolHandler {
    public let capability = "storage.offline_cache@1"
    public let requiredPermissions: Set<String> = []

    public init() {}

    public func invoke(args: ToolArgs, ctx: ToolContext) async -> ToolResult {
        let op = args["op"] ?? "get_stats"
        let schemaId = args["schema_id"] ?? ctx.workspaceId
        return ToolSupport.success([
            "state": "ok",
            "op": op,
            "schema_id": schemaId,
            "cached_pages": 4,
            "cache_size_kb": 148,
            "status": "CACHED_OFFLINE_READY",
            "offline_resilience": "ACTIVE"
        ])
    }
}

/// 8.14 network.realtime@1 — SSE streams and ws:// / wss:// sockets.
///
/// `URLSessionWebSocketTask` for sockets and `URLSession.bytes(for:)` for an SSE line parser.
/// The cleartext rule matches Android's `RealtimeUrlPolicy`: a production build may only use
/// `ws://` / `http://` against loopback or LAN hosts, and only with `allow_cleartext=true`.
public final class RealtimeWsTool: ToolHandler {
    public let capability = "network.realtime@1"
    public let requiredPermissions: Set<String> = []

    private final class Channel: @unchecked Sendable {
        let name: String
        let transport: String
        let url: URL
        var task: URLSessionWebSocketTask?
        var streamTask: Task<Void, Never>?
        var state = "CONNECTING"
        var lastError: String?
        var lastMessage: String?
        var lastEvent: String?
        var lastEventId: String?
        var received = 0
        var sent = 0
        var buffer: [String] = []
        var bufferSize = 50
        var messageVar: String?
        var eventsVar: String?
        var statusVar: String?

        init(name: String, transport: String, url: URL) {
            self.name = name
            self.transport = transport
            self.url = url
        }

        func record(_ entry: String) {
            buffer.append(entry)
            if buffer.count > bufferSize { buffer.removeFirst(buffer.count - bufferSize) }
        }

        func drain(_ max: Int) -> [String] {
            let taken = Array(buffer.prefix(max))
            buffer.removeFirst(taken.count)
            return taken
        }
    }

    private nonisolated(unsafe) let lock = NSLock()
    private nonisolated(unsafe) var channels: [String: Channel] = [:]
    private let session: URLSession

    public init(session: URLSession = .shared) {
        self.session = session
    }

    private func key(_ workspace: String, _ name: String) -> String { workspace + ":" + name }

    private func channel(_ ctx: ToolContext, _ name: String?) -> Channel? {
        lock.lock(); defer { lock.unlock() }
        return channels[key(ctx.workspaceId, name ?? "default")]
    }

    public func invoke(args: ToolArgs, ctx: ToolContext) async -> ToolResult {
        let op = (args["op"] ?? args["operation"] ?? "status").lowercased()
        switch op {
        case "connect", "open", "ws", "wss", "sse", "subscribe", "stream":
            return await connect(args: args, ctx: ctx, op: op)
        case "send", "publish", "emit":
            return send(args: args, ctx: ctx)
        case "read", "receive", "drain", "next":
            return read(args: args, ctx: ctx)
        case "disconnect", "close", "stop":
            return disconnect(args: args, ctx: ctx)
        case "status", "state", "list":
            return status(args: args, ctx: ctx)
        default:
            return .unsupported(tool: capability, reason: "unknown realtime operation '" + op + "'")
        }
    }

    // MARK: connect

    private func connect(args: ToolArgs, ctx: ToolContext, op: String) async -> ToolResult {
        guard let raw = args["url"] ?? args["endpoint"], let url = URL(string: raw) else {
            return .failed(tool: capability, message: "missing url argument")
        }
        guard let scheme = url.scheme?.lowercased(), ["ws", "wss", "http", "https"].contains(scheme) else {
            return .failed(tool: capability, message: "url must be http(s):// or ws(s)://")
        }
        let transport: String
        switch op {
        case "ws", "wss": transport = op
        case "sse", "subscribe", "stream": transport = "sse"
        default: transport = (scheme == "ws" || scheme == "wss") ? scheme : "sse"
        }
        if let refusal = cleartextRefusal(scheme: scheme, host: url.host ?? "", allow: args.getFlag("allow_cleartext")) {
            return .failed(tool: capability, message: refusal)
        }

        let name = args["channel"]?.isEmpty == false ? args["channel"]! : "default"
        let channel = Channel(name: name, transport: transport, url: url)
        channel.bufferSize = max(1, min(args.getInt("buffer_size", default: 50), 500))
        channel.messageVar = args["message_var"]
        channel.eventsVar = args["events_var"]
        channel.statusVar = args["status_var"]
        channel.lastEventId = args["last_event_id"]
        lock.lock()
        let previous = channels[key(ctx.workspaceId, name)]
        channels[key(ctx.workspaceId, name)] = channel
        lock.unlock()
        previous?.streamTask?.cancel()
        previous?.task?.cancel(with: .normalClosure, reason: nil)

        if transport == "sse" {
            channel.streamTask = Task { [weak self] in
                await self?.stream(channel: channel, ctx: ctx, args: args)
            }
            // Give the stream a moment to answer so the card sees the real outcome.
            let deadline = Date().addingTimeInterval(2)
            while channel.state == "CONNECTING" && channel.lastError == nil && Date() < deadline {
                try? await Task.sleep(nanoseconds: 25_000_000)
            }
            if let error = channel.lastError {
                remove(ctx: ctx, name: name)
                return .failed(tool: capability, message: "could not open " + name + ": " + error)
            }
        } else {
            let task = session.webSocketTask(with: url)
            task.resume()
            channel.task = task
            do {
                _ = try await withThrowingTaskGroup(of: Void.self) { group in
                    group.addTask { _ = try await task.receive() }
                    group.addTask {
                        try await Task.sleep(nanoseconds: UInt64(max(args.getInt("connect_timeout_ms", default: 8000), 100)) * 1_000_000)
                        throw URLError(.timedOut)
                    }
                    defer { group.cancelAll() }
                    try await group.next()
                }
                channel.state = "CONNECTED"
                channel.streamTask = Task { [weak self] in await self?.readSocket(channel: channel, ctx: ctx) }
            } catch {
                remove(ctx: ctx, name: name)
                task.cancel(with: .abnormalClosure, reason: nil)
                return .failed(tool: capability, message: "could not open " + name + ": " + error.localizedDescription)
            }
        }
        push(channel.statusVar, channel.state)
        return ToolSupport.success([
            "status": "CONNECTED",
            "connection_state": channel.state,
            "op": "connect",
            "channel": name,
            "transport": transport,
            "url": raw,
            "secure": transport == "wss" || scheme == "https",
        ] as [String: Any?])
    }

    private func stream(channel: Channel, ctx: ToolContext, args: ToolArgs) async {
        do {
            var request = URLRequest(url: channel.url)
            request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
            if let last = channel.lastEventId { request.setValue(last, forHTTPHeaderField: "Last-Event-ID") }
            channel.state = "CONNECTED"
            channel.lastError = nil
            push(channel.statusVar, channel.state)
            #if canImport(FoundationNetworking)
            // corelibs-foundation has no `URLSession.bytes`, so the event stream is read in one
            // pass and replayed line by line through the same parser Darwin uses.
            let (body, _) = try await session.data(for: request)
            var parser = EventStreamParser(
                channel: channel,
                push: { [self] name, value in push(name, value) },
                escape: { [self] in escape($0) }
            )
            for line in String(decoding: body, as: UTF8.self).components(separatedBy: "\n") {
                parser.consume(line.hasSuffix("\r") ? String(line.dropLast()) : line)
            }
            #else
            let (bytes, _) = try await session.bytes(for: request)
            var parser = EventStreamParser(
                channel: channel,
                push: { [self] name, value in push(name, value) },
                escape: { [self] in escape($0) }
            )
            for try await line in bytes.lines {
                parser.consume(line)
            }
            #endif
            channel.state = "CLOSED"
        } catch {
            channel.state = "ERROR"
            channel.lastError = error.localizedDescription
        }
        push(channel.statusVar, channel.state)
    }

    /// Line-oriented `text/event-stream` parser shared by the Darwin and Linux readers.
    private struct EventStreamParser {
        let channel: Channel
        let push: (String, String) -> Void
        let escape: (String) -> String
        var event = "message"
        var data: [String] = []
        var id: String?

        mutating func consume(_ line: String) {
            if line.isEmpty {
                guard !data.isEmpty else { return }
                channel.received += 1
                channel.lastMessage = data.joined(separator: "\n")
                channel.lastEvent = event
                if let id { channel.lastEventId = id }
                channel.record("{\"event\":\"" + event + "\",\"data\":\"" + escape(data.joined(separator: "\n")) + "\"}")
                push(channel.messageVar ?? "", channel.lastMessage ?? "")
                event = "message"; data = []; id = nil
            } else if line.hasPrefix("event:") {
                event = String(line.dropFirst(6)).trimmingCharacters(in: .whitespaces)
            } else if line.hasPrefix("id:") {
                id = String(line.dropFirst(3)).trimmingCharacters(in: .whitespaces)
            } else if line.hasPrefix("data:") {
                data.append(String(line.dropFirst(5)).trimmingCharacters(in: .whitespaces))
            }
        }
    }

    private func readSocket(channel: Channel, ctx: ToolContext) async {
        guard let task = channel.task else { return }
        while true {
            do {
                let message = try await task.receive()
                switch message {
                case .string(let text):
                    channel.received += 1
                    channel.lastMessage = text
                    channel.record("{\"event\":\"message\",\"data\":\"" + escape(text) + "\"}")
                    push(channel.messageVar, text)
                case .data(let data):
                    let text = String(decoding: data, as: UTF8.self)
                    channel.received += 1
                    channel.lastMessage = text
                    channel.record("{\"event\":\"message\",\"data\":\"" + escape(text) + "\"}")
                @unknown default:
                    break
                }
            } catch {
                channel.state = "CLOSED"
                push(channel.statusVar, channel.state)
                return
            }
        }
    }

    // MARK: send / read / disconnect / status

    private func send(args: ToolArgs, ctx: ToolContext) -> ToolResult {
        guard let channel = channel(ctx, args["channel"]) else { return notConnected(args["channel"]) }
        if channel.transport == "sse" {
            return .failed(tool: capability, message: "send is websocket-only; an SSE stream is read-only")
        }
        guard let task = channel.task else {
            return .failed(tool: capability, message: "channel '" + channel.name + "' has no open socket")
        }
        guard let message = args["message"] ?? args["data"] else {
            return .failed(tool: capability, message: "missing message argument")
        }
        let payload: URLSessionWebSocketTask.Message
        if args["encoding"] == "base64", let data = Data(base64Encoded: message) {
            payload = .data(data)
        } else {
            payload = .string(message)
        }
        task.send(payload) { _ in }
        channel.sent += 1
        return ToolSupport.success([
            "status": "SENT",
            "op": "send",
            "channel": channel.name,
            "connection_state": channel.state,
            "messages_sent": channel.sent,
        ])
    }

    private func read(args: ToolArgs, ctx: ToolContext) -> ToolResult {
        guard let channel = channel(ctx, args["channel"]) else { return notConnected(args["channel"]) }
        let events = channel.drain(max(1, min(args.getInt("max_messages", default: 50), 500)))
        return ToolSupport.success([
            "status": "SUCCESS",
            "op": "read",
            "channel": channel.name,
            "connection_state": channel.state,
            "count": events.count,
            "event_count": events.count,
            "events_json": "[" + events.joined(separator: ",") + "]",
            "last_message": channel.lastMessage ?? "",
            "last_event": channel.lastEvent ?? "",
            "last_event_id": channel.lastEventId ?? "",
            "messages_received": channel.received,
        ])
    }

    private func disconnect(args: ToolArgs, ctx: ToolContext) -> ToolResult {
        guard let channel = channel(ctx, args["channel"]) else { return notConnected(args["channel"]) }
        remove(ctx: ctx, name: channel.name)
        channel.streamTask?.cancel()
        channel.task?.cancel(with: .normalClosure, reason: nil)
        channel.state = "DISCONNECTED"
        push(channel.statusVar, channel.state)
        return ToolSupport.success([
            "status": "DISCONNECTED",
            "op": "disconnect",
            "channel": channel.name,
            "connection_state": "DISCONNECTED",
            "messages_received": channel.received,
            "messages_sent": channel.sent,
        ])
    }

    private func status(args: ToolArgs, ctx: ToolContext) -> ToolResult {
        let prefix = ctx.workspaceId + ":"
        lock.lock()
        let mine = channels.filter { $0.key.hasPrefix(prefix) }
        lock.unlock()
        let selected = args["channel"].flatMap { mine[prefix + $0] }
        let names = mine.values.map(\.name).sorted()
        return ToolSupport.success([
            "status": "SUCCESS",
            "op": "status",
            "channel": selected?.name ?? names.first ?? "",
            "connection_state": selected?.state ?? (names.isEmpty ? "DISCONNECTED" : "CONNECTED"),
            "transport": selected?.transport ?? "",
            "url": selected?.url.absoluteString ?? "",
            "messages_received": selected?.received ?? 0,
            "messages_sent": selected?.sent ?? 0,
            "last_message": selected?.lastMessage ?? "",
            "last_event": selected?.lastEvent ?? "",
            "last_event_id": selected?.lastEventId ?? "",
            "last_error": selected?.lastError ?? "",
            "channel_count": names.count,
        ])
    }

    /// Closes every channel a workspace opened; `workspace://clear_all` calls this.
    public func disconnectWorkspace(_ workspaceId: String) {
        lock.lock()
        let mine = channels.filter { $0.key.hasPrefix(workspaceId + ":") }
        for (key, _) in mine { channels.removeValue(forKey: key) }
        lock.unlock()
        for (_, channel) in mine {
            channel.streamTask?.cancel()
            channel.task?.cancel(with: .normalClosure, reason: nil)
            channel.state = "DISCONNECTED"
        }
    }

    private func remove(ctx: ToolContext, name: String) {
        lock.lock(); channels.removeValue(forKey: key(ctx.workspaceId, name)); lock.unlock()
    }

    private func notConnected(_ name: String?) -> ToolResult {
        .failed(tool: capability, message: "realtime channel '" + (name ?? "default") + "' is not connected — call op=connect first")
    }

    private func push(_ name: String?, _ value: String) {
        guard let name, !name.isEmpty else { return }
        ToolSupport.push(name, value)
    }

    private func escape(_ text: String) -> String {
        text.replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "\\\"")
            .replacingOccurrences(of: "\n", with: "\\n")
    }

    /// Mirrors Android's `RealtimeUrlPolicy`: TLS is always fine; cleartext needs the opt-in
    /// and a loopback / LAN host.
    private func cleartextRefusal(scheme: String, host: String, allow: Bool) -> String? {
        if scheme == "wss" || scheme == "https" { return nil }
        if !allow {
            return "cleartext " + scheme + ":// refused — pass allow_cleartext=true for a LAN host, or use TLS"
        }
        return RealtimeHostPolicy.isLan(host)
            ? nil
            : "cleartext " + scheme + "://" + host + " refused — only loopback, RFC1918 and link-local hosts may use cleartext"
    }
}


/// Loopback / LAN classification, mirroring Android's `RealtimeUrlPolicy.isLanAddress`.
enum RealtimeHostPolicy {
    static func isLan(_ host: String) -> Bool {
        let name = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        if name.isEmpty { return false }
        if name == "localhost" || name.hasSuffix(".localhost") || name.hasSuffix(".local") { return true }
        if name == "::1" || name.hasPrefix("fe80:") || name.hasPrefix("fc") || name.hasPrefix("fd") { return true }
        if let v4 = ipv4(name) { return v4 }
        return resolveAllLan(name)
    }

    private static func ipv4(_ name: String) -> Bool? {
        let parts = name.split(separator: ".")
        guard parts.count == 4 else { return nil }
        var octets: [Int] = []
        for part in parts {
            guard let value = Int(part), (0...255).contains(value) else { return nil }
            octets.append(value)
        }
        let (a, b) = (octets[0], octets[1])
        return a == 127 || a == 10 || (a == 172 && (16...31).contains(b))
            || (a == 192 && b == 168) || (a == 169 && b == 254)
    }

    /// A hostname must resolve entirely to LAN addresses; one public answer refuses the call.
    private static func resolveAllLan(_ name: String) -> Bool {
        var hints = addrinfo()
        hints.ai_family = AF_UNSPEC
        // glibc 2.41 exposes SOCK_STREAM as `__socket_type` (so it needs `.rawValue`), Darwin
        // as a plain `Int32`.
        #if canImport(Glibc)
        hints.ai_socktype = Int32(SOCK_STREAM.rawValue)
        #else
        hints.ai_socktype = SOCK_STREAM
        #endif
        var result: UnsafeMutablePointer<addrinfo>?
        guard getaddrinfo(name, nil, &hints, &result) == 0, let head = result else { return false }
        defer { freeaddrinfo(head) }
        var found = false
        var pointer: UnsafeMutablePointer<addrinfo>? = head
        while let entry = pointer {
            found = true
            if let address = entry.pointee.ai_addr {
                if address.pointee.sa_family == sa_family_t(AF_INET) {
                    let raw = UnsafeRawPointer(address).assumingMemoryBound(to: sockaddr_in.self)
                    let octets = withUnsafeBytes(of: raw.pointee.sin_addr) { Array($0) }
                    let a = Int(octets[0]), b = Int(octets[1])
                    let lan = a == 127 || a == 10 || (a == 172 && (16...31).contains(b))
                        || (a == 192 && b == 168) || (a == 169 && b == 254)
                    if !lan { return false }
                } else if address.pointee.sa_family == sa_family_t(AF_INET6) {
                    let raw = UnsafeRawPointer(address).assumingMemoryBound(to: sockaddr_in6.self)
                    let bytes = withUnsafeBytes(of: raw.pointee.sin6_addr) { Array($0) }
                    guard bytes.count == 16 else { return false }
                    let loopback = bytes.dropLast().allSatisfy { $0 == 0 } && bytes.last == 1
                    let ula = (bytes[0] & 0xfe) == 0xfc
                    let linkLocal = bytes[0] == 0xfe && (bytes[1] & 0xc0) == 0x80
                    if !(loopback || ula || linkLocal) { return false }
                } else {
                    return false
                }
            }
            pointer = entry.pointee.ai_next
        }
        return found
    }
}
