import { DivContainer, DivText } from '@divkitframework/jsonbuilder'
import type { DivNode } from '../../../core/kit/div.ts'

/**
 * `tools://realtime` showcase — SSE stream and LAN WebSocket side by side.
 *
 * The connect buttons point at the LAN host in `meta.urls.lan`; the reader job pushes
 * `user.realtime_last_message` / `user.realtime_status`, so the readout updates without
 * polling. `read` drains the buffer the card never sees.
 */
const button = (
  id: string,
  text: string,
  subtitle: string,
  icon: string,
  url: string,
  options: Record<string, string>,
  output: Record<string, string>,
) => ({
  type: 'button',
  id,
  text,
  subtitle,
  icon,
  background_color: '#0F766E',
  text_color: '#FFFFFF',
  corner_radius: 10,
  action: {
    log_id: `exec_${id}`,
    url,
    payload: { options, output },
  },
})

const row = (...items: DivNode[]) =>
  new DivContainer({ orientation: 'horizontal', item_spacing: 8, items } as any)

export const realtimeWsCard: DivNode = new DivContainer({
  orientation: 'vertical',
  background: [{ type: 'solid', color: '#0B1F2A' }],
  corner_radius: 12,
  paddings: { left: 12, right: 12, top: 10, bottom: 10 },
  border: { corner_radius: 12, stroke: { color: '#2DD4BF', width: 1 } },
  items: [
    new DivText({
      text: '📡 REALTIME CHANNELS (tools://realtime)',
      font_size: 11,
      font_weight: 'bold',
      text_color: '#5EEAD4',
    } as any),
    new DivText({
      text: 'State: @{user.realtime_connection_state} • Transport: @{user.realtime_transport} • Channel: @{user.realtime_channel}',
      font_size: 12,
      text_color: '#CCFBF1',
      font_family: 'monospace',
    } as any),
    new DivText({
      text: 'Last event: @{user.realtime_last_message}',
      font_size: 12,
      text_color: '#99F6E4',
      font_family: 'monospace',
    } as any),
    new DivText({
      text: 'Buffered: @{user.realtime_event_count} • Status var: @{user.realtime_status}',
      font_size: 11,
      text_color: '#5EEAD4',
    } as any),
    row(
      new DivContainer({
        weight: 1,
        items: [
          button(
            'tool_realtime-ws_sse',
            'Connect SSE',
            'tools://realtime-ws/sse • http:// LAN',
            'sync',
            'tools://realtime-ws/sse',
            {
              channel: 'sse_demo',
              url: 'http://192.168.1.10:8080/events',
              allow_cleartext: 'true',
              message_var: 'user.realtime_last_message',
              status_var: 'user.realtime_status',
            },
            {
              connection_state: 'user.realtime_connection_state',
              channel: 'user.realtime_channel',
              transport: 'user.realtime_transport',
            },
          ),
        ],
      } as any),
      new DivContainer({
        weight: 1,
        items: [
          button(
            'tool_realtime-ws_ws',
            'Connect WS',
            'tools://realtime-ws/ws • ws:// LAN',
            'sync',
            'tools://realtime-ws/ws',
            {
              channel: 'kitchen_stream',
              url: 'ws://192.168.1.10:8080/socket',
              allow_cleartext: 'true',
              status_var: 'user.realtime_status',
            },
            {
              connection_state: 'user.realtime_connection_state',
              channel: 'user.realtime_channel',
              transport: 'user.realtime_transport',
            },
          ),
        ],
      } as any),
    ),
    row(
      new DivContainer({
        weight: 1,
        items: [
          button(
            'tool_realtime-ws_read',
            'Read',
            'tools://realtime-ws/read',
            'list',
            'tools://realtime-ws/read',
            { channel: 'sse_demo', max_messages: '20' },
            {
              event_count: 'user.realtime_event_count',
              last_message: 'user.realtime_last_message',
            },
          ),
        ],
      } as any),
      new DivContainer({
        weight: 1,
        items: [
          button(
            'tool_realtime-ws_send',
            'Send ping',
            'tools://realtime-ws/send',
            'send',
            'tools://realtime-ws/send',
            { channel: 'kitchen_stream', message: 'ping' },
            { connection_state: 'user.realtime_connection_state' },
          ),
        ],
      } as any),
    ),
    row(
      new DivContainer({
        weight: 1,
        items: [
          button(
            'tool_realtime-ws_status',
            'Status',
            'tools://realtime-ws/status',
            'info',
            'tools://realtime-ws/status',
            { channel: 'kitchen_stream' },
            {
              connection_state: 'user.realtime_connection_state',
              transport: 'user.realtime_transport',
              channel: 'user.realtime_channel',
            },
          ),
        ],
      } as any),
      new DivContainer({
        weight: 1,
        items: [
          button(
            'tool_realtime-ws_disconnect',
            'Disconnect',
            'tools://realtime-ws/disconnect',
            'delete',
            'tools://realtime-ws/disconnect',
            { channel: 'kitchen_stream' },
            { connection_state: 'user.realtime_connection_state' },
          ),
        ],
      } as any),
    ),
  ],
} as any)
