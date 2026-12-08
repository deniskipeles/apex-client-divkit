# Realtime channels — SSE, WebSocket, WSS (`tools://realtime` / `network.realtime@1`)

Server-sent events and WebSockets over **Ktor 3.3.1 CIO**.

| Scheme | Transport | Operation |
| --- | --- | --- |
| `http://` `https://` | server-sent events (`text/event-stream`) | `sse` |
| `ws://` `wss://` | WebSocket session | `ws` / `wss` |

A channel is long-lived: `connect` opens it and starts a reader job, `read` drains what the
reader buffered, `send` writes a frame, `status` reports it, `disconnect` closes it. The
reader also pushes variables, so a card can render the stream without polling.

CIO is a requirement, not a preference. Android enforces `usesCleartextTraffic` in
`HttpURLConnection`, OkHttp and the WebView; CIO opens its own sockets, so a LAN
`ws://192.168.1.20:8080` works in a **prod** build without turning on cleartext for every
origin in the app. What replaces that switch is an explicit per-call gate (§3).

## 1. Operations

| Operation | Aliases | Purpose |
| --- | --- | --- |
| `connect` | `open` | open a channel; `protocol` picks the transport (`auto` from the scheme) |
| `sse` | `stream`, `events`, `subscribe` | `connect` forced to `protocol=sse` |
| `ws` | `socket` | `connect` forced to `protocol=ws` |
| `wss` | — | `connect` forced to `protocol=wss` |
| `send` | `publish`, `emit`, `write` | write a text or base64 frame on an open socket |
| `read` | `receive`, `drain`, `next`, `poll` | drain buffered events |
| `status` | `state`, `list`, `channels` | report the channel, its counters and the workspace's channels |
| `disconnect` | `close`, `stop` | close the channel and drop it |

## 2. Arguments

| Argument | Applies to | Meaning |
| --- | --- | --- |
| `url` (`endpoint`, `target`) | all | `http(s)://` or `ws(s)://` target |
| `protocol` | `connect` | `auto` (default), `sse`, `ws`, `wss` |
| `channel` | all | channel key, scoped to the workspace; default `default` |
| `headers` | `connect` | JSON object of request headers (`\r`/`\n` are stripped) |
| `event` | `connect` (SSE) | keep only events with this `event:` name |
| `last_event_id` | `connect` (SSE) | resume from this id (`Last-Event-ID`) |
| `heartbeat_ms` | `connect` (SSE) | idle timeout: a silent stream is cancelled and, with `reconnect`, reopened (default 20 s) |
| `connect_timeout_ms` | `connect` | handshake bound (default 8 s) |
| `reconnect` | `connect` (SSE) | re-open a dropped stream with 250 ms → 5 s backoff |
| `buffer_size` | `connect` | events kept per channel (default 50, capped 500) |
| `message_var` / `events_var` / `status_var` | `connect` | DivKit variables that receive the last message, the buffered events and the state |
| `message` (`data`, `payload`) | `send` | frame to send |
| `encoding` | `send` | `text` (default) or `base64` for a binary frame |
| `max_messages` (`max_events`) | `read` | events drained in one call (default 50, capped 500) |
| `allow_cleartext` | `connect` | required opt-in for a plaintext LAN target in a production build |

## 3. Cleartext policy

`RealtimeUrlPolicy` decides before a socket is opened, and takes the build mode plus a DNS
resolver as parameters so both policies are unit-testable:

* `wss://` and `https://` are always allowed.
* **dev** build: any cleartext host is allowed — `src/dev/AndroidManifest.xml` already sets
  `usesCleartextTraffic="true"`.
* **prod** build: cleartext needs `allow_cleartext=true` **and** a host that resolves
  exclusively to a LAN address — loopback, `10/8`, `172.16/12`, `192.168/16`,
  `169.254/16`, `::1`, `fe80::/10`, `fc00::/7`. One public address in the answer refuses the
  call, so a DNS rebind cannot slip past.

The refusal names the remedy (`allow_cleartext=true`, or `wss://` / `https://`), and the
app's global cleartext setting stays off.

## 4. Output

| Key | Meaning |
| --- | --- |
| `status` | `CONNECTED`, `SENT`, `SUCCESS`, `DISCONNECTED`, `FAILED` |
| `connection_state` | `CONNECTING`, `CONNECTED`, `CLOSED`, `ERROR`, `DISCONNECTED` |
| `transport` | `ws`, `wss` or `sse` |
| `channel` | channel key |
| `event_count` / `count` / `message_count` | events drained by `read` |
| `events_json` | drained events as `[{event, data, id?}]` |
| `last_message` / `last_event` / `last_event_id` | newest event |
| `messages_received` / `messages_sent` | per-channel counters |
| `channels` / `channel_count` | the workspace's channels, for `status` |
| `last_error` | why the channel stopped |
| `secure` | `true` for `wss`/`https` |

`NativeToolsSuite` maps `connection_state`, `channel`, `event_count` and `message_count`
into `user.realtime_*` variables.

## 5. Card usage

```json
{
  "type": "button",
  "text": "Connect SSE",
  "action": {
    "log_id": "open_ticker",
    "url": "tools://realtime-ws/sse",
    "payload": {
      "options": {
        "channel": "ticker",
        "url": "http://192.168.1.20:8080/events",
        "allow_cleartext": "true",
        "message_var": "user.realtime_last_message",
        "status_var": "user.realtime_status"
      },
      "output": { "connection_state": "user.realtime_connection_state" }
    }
  }
}
```

Then `tools://realtime-ws/read` (drain) and `tools://realtime-ws/send` (socket only) act on
the same `channel`. The `acme_pos` workspace's *Realtime channels* card is the worked
example.

## 6. Limits and failure modes

* A connect to a closed port or a refused handshake fails with `could not open <channel>: …`
  and never reports `CONNECTED` without a socket.
* `send` on an SSE channel fails (`send is websocket-only`); an SSE stream is read-only.
* `send` / `read` / `disconnect` on a channel that is not open fail with `not connected`.
* The reader is a job on the tool's IO scope; `disconnect` cancels it, and
  `disconnectWorkspace` (called by `workspace://clear_all`) closes every channel a tenant
  opened.
* Channels live in the tool instance, which is a process singleton
  (`NativeToolsSuite.realtimeTool`), so a channel survives across card actions.
* `INTERNET` is the only permission; no cleartext manifest flag is involved.

## 7. Platform parity

| Platform | State |
| --- | --- |
| Android | full (`RealtimeTool`, Ktor CIO, SSE + WS + WSS, background reader, DivKit pushes) |
| dev-server | SSE + WS in server mode (Node `fetch` stream / global `WebSocket`), same refusal shapes |
| desktop | routed; refuses with `UNSUPPORTED` — the Rust build bundles no WS client |
| iOS | refuses with a reason — no socket transport in that build |
