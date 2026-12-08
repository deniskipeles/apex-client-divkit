// ---------------------------------------------------------------------------
// Expected outcomes for every conformance case, keyed `<slug>/<case>`.
//
// They live beside the cases rather than inside them so the table stays readable
// and so `build-tool-cases.mjs` can fail when a case has no expectation. Every
// entry asserts `success` and the exact `status`; the matchers below pin the
// payload values a user actually reads off the card.
//
// A status here is a contract, not a transcript: `INVALID`, `UNSUPPORTED` and
// `DENIED` are deliberate — those are the paths where the app must not invent a
// result.
// ---------------------------------------------------------------------------

import type { Expect } from '../types.ts'

export const EXPECTATIONS: Record<string, Expect> = {
  // --- scanner ---------------------------------------------------------
  'scan/simulated_payload_decodes': { success: true, status: 'SUCCESS', data: { raw_value: { equals: 'APEX-4006381333931' } } },
  'scan/simulate_returns_payload': { success: true, status: 'SUCCESS', data: { raw_value: { equals: 'APEX-SIM-1' } } },
  'scan/parse_extracts_symbology': { success: true, status: 'SUCCESS', data: { raw_value: { equals: 'APEX-7788' } } },
  'scan/no_input_refuses': { success: false, status: 'NO_INPUT', errorContains: 'Provide a camera frame' },
  'scan/ocr_without_host_refuses': { success: false, status: 'NO_INPUT', errorContains: 'No image source host' },
  'scan/format_mismatch_is_reported': { success: false, status: 'FORMAT_MISMATCH', errorContains: 'does not match' },
  'scan/continuous_scan_needs_host': { success: false, status: 'NO_INPUT' },

  // --- haptics / beeper ------------------------------------------------
  'haptics/click_plays': { success: true, status: 'SUCCESS' },
  'haptics/heavy_plays': { success: true, status: 'SUCCESS' },
  'haptics/vibrate_one_shot': { success: true, status: 'SUCCESS' },
  'haptics/stop_cancels': { success: true, status: 'CANCELLED' },
  'haptics/status_reports_ready': { success: true, status: 'READY' },
  'haptics/perform_pattern': { success: true, status: 'SUCCESS' },
  'haptics/tick_plays': { success: true, status: 'SUCCESS' },
  'haptics/success_plays': { success: true, status: 'SUCCESS' },
  'haptics/warning_plays': { success: true, status: 'SUCCESS' },
  'haptics/error_plays': { success: true, status: 'SUCCESS' },
  'haptics/repeat_is_stable': { success: true, status: 'SUCCESS' },
  'beeper/tone_plays': { success: true, status: 'SUCCESS' },
  'beeper/beep_alias': { success: true, status: 'SUCCESS' },
  'beeper/chime_sequence': { success: true, status: 'SUCCESS' },
  'beeper/play_alias': { success: true, status: 'SUCCESS' },
  'beeper/stop_stops': { success: true, status: 'MUTED' },
  'beeper/status_reports': { success: true, status: 'READY' },

  // --- camera ----------------------------------------------------------
  'camera/capture_without_host_fails_closed': { success: false, status: 'UNSUPPORTED', errorContains: 'No camera host' },
  'camera/torch_without_host_fails_closed': { success: false, status: 'UNSUPPORTED' },
  'camera/status_reports': { success: true, status: 'READY' },

  // --- files -----------------------------------------------------------
  'files/write_read_round_trip': {
    success: true,
    status: 'SUCCESS',
    data: { path: { equals: 'notes/hello.txt' }, content: { equals: 'apex conformance' } },
  },
  'files/append_extends': { success: true, status: 'SUCCESS', data: { content: { equals: 'one-two' } } },
  'files/copy_then_move': { success: true, status: 'SUCCESS', data: { path: { equals: 'notes/moved.txt' } } },
  'files/list_and_info': { success: true, status: 'SUCCESS', data: { path: { equals: 'notes' } } },
  'files/delete_removes': { success: true, status: 'SUCCESS' },
  'files/uri_resolves': { success: true, status: 'SUCCESS', data: { uri: { startsWith: 'file://' } } },
  'files/read_missing_fails': { success: false, status: 'FAILED', errorContains: 'No such file' },

  // --- image manipulation ---------------------------------------------
  'image-manipulation/process_without_image_fails': { success: false, status: 'NO_INPUT' },
  'image-manipulation/crop_without_image_fails': { success: false, status: 'NO_INPUT' },
  'image-manipulation/resize_without_image_fails': { success: false, status: 'NO_INPUT' },
  'image-manipulation/threshold_without_image_fails': { success: false, status: 'NO_INPUT' },
  'image-manipulation/adjust_color_without_image_fails': { success: false, status: 'NO_INPUT' },
  'image-manipulation/smooth_without_image_fails': { success: false, status: 'NO_INPUT' },
  'image-manipulation/remove_background_without_image_fails': { success: false, status: 'NO_INPUT' },

  // --- embedding -------------------------------------------------------
  'embedding/text_embeds': { success: true, status: 'SUCCESS', data: { dim: { equals: '512' } }, outputs: { 'user.vector_dim': { nonEmpty: true } } },
  'embedding/text_similarity_scores': { success: true, status: 'SUCCESS', data: { score: { range: { min: 0.99, max: 1.0 } } } },
  'embedding/image_without_host_fails': { success: false, status: 'FAILED', errorContains: 'decodable' },
  'embedding/image_text_without_host_fails': { success: false, status: 'FAILED' },
  'embedding/similarity_alias': { success: false, status: 'FAILED', errorContains: 'packed vectors' },

  // --- clipboard -------------------------------------------------------
  'clipboard/copy_then_paste': { success: true, status: 'SUCCESS', data: { text: { equals: 'apex clipboard' } } },
  'clipboard/clear_empties': { success: true, status: 'EMPTY', data: { text: { equals: '' } } },

  // --- biometrics ------------------------------------------------------
  'biometrics/denied_without_host': { success: false, status: 'UNSUPPORTED', errorContains: 'No biometric' },
  'biometrics/refusing_sink_denies': { success: false, status: 'FAILED', errorContains: 'cancelled or denied' },
  'biometrics/accepting_sink_succeeds': { success: true, status: 'AUTHORIZED', data: { authenticated: { equals: true } } },

  // --- crypto ----------------------------------------------------------
  'crypto/digest_sha256': { success: true, status: 'OK', data: { hash: { equals: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' } } },
  'crypto/hmac_sha256': { success: true, status: 'OK', data: { mac: { equals: 'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8' } } },
  'crypto/hkdf_rfc5869': { success: true, status: 'OK', data: { key: { equals: '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865' } } },
  'crypto/pbkdf2_sha256': { success: true, status: 'OK', data: { key: { equals: '120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b' } } },
  'crypto/aes_gcm_round_trip': { success: true, status: 'OK', data: { plaintext: { equals: 'apex crypto round trip' } } },
  'crypto/aes_gcm_wrong_key_fails': { success: false, status: 'FAILED' },
  'crypto/x25519_shared_secret': { success: true, status: 'OK', data: { bits: { equals: '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742' } } },
  'crypto/ed25519_sign_verify': { success: true, status: 'VALID', data: { valid: { equals: true } } },
  'crypto/hmac_sign_tampered_rejects': { success: false, status: 'INVALID', data: { valid: { equals: false } } },
  'crypto/random_bytes': { success: true, status: 'OK', data: { bytes: { nonEmpty: true }, length: { equals: 32 } } },
  'crypto/random_uuid': { success: true, status: 'OK', data: { uuid: { regex: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-' } } },
  'crypto/unsupported_hash_fails': { success: false, status: 'FAILED', errorContains: 'unsupported hash' },
  // --- ml --------------------------------------------------------------
  'mobilenetv4/classify_without_image_fails_closed': { success: false, status: 'NO_INPUT' },
  'mobilenetv4/detect_alias_fails_closed': { success: false, status: 'NO_INPUT' },
  'mobilenetv4/predict_alias_fails_closed': { success: false, status: 'NO_INPUT' },
  'u2net/segment_reports_unsupported': { success: false, status: 'NO_INPUT' },
  'u2net/infer_reports_unsupported': { success: false, status: 'NO_INPUT' },
  'u2net/mask_reports_unsupported': { success: false, status: 'NO_INPUT' },

  // --- push ------------------------------------------------------------
  'push/send_alert_posts': { success: true, status: 'LOGGED_TO_LEDGER', data: { notification_id: { startsWith: 'push_' } } },
  'push/notify_posts': { success: true, status: 'LOGGED_TO_LEDGER' },
  'push/send_posts': { success: true, status: 'LOGGED_TO_LEDGER' },

  // --- offline cache ---------------------------------------------------
  'offline-cache/cache_then_stats': { success: true, status: 'CACHED_OFFLINE_READY', data: { cached_pages: { range: { min: 1 } } } },
  'offline-cache/clear_empties_cache': { success: true, status: 'CACHED_OFFLINE_READY', data: { cached_pages: { equals: '0' } } },

  // --- realtime --------------------------------------------------------
  'realtime-ws/connect_without_url_fails': { success: false, status: 'FAILED', errorContains: 'missing url' },
  'realtime-ws/ws_to_dead_socket_fails': { success: false, status: 'FAILED', errorContains: 'could not open' },
  'realtime-ws/wss_to_dead_socket_fails': { success: false, status: 'FAILED', errorContains: 'could not open' },
  'realtime-ws/sse_to_dead_endpoint_fails': { success: false, status: 'FAILED', errorContains: 'could not open' },
  'realtime-ws/send_without_channel_fails': { success: false, status: 'FAILED', errorContains: 'not connected' },
  'realtime-ws/read_without_channel_fails': { success: false, status: 'FAILED', errorContains: 'not connected' },
  'realtime-ws/disconnect_without_channel_fails': { success: false, status: 'FAILED', errorContains: 'not connected' },
  'realtime-ws/status_without_channels': { success: true, status: 'SUCCESS' },
  // --- net -------------------------------------------------------------
  'net/hub_lifecycle': { success: true, status: 'STOPPED', data: { port: { equals: '0' } } },
  'net/status_without_hub': { success: true, status: 'IDLE' },
  'net/share_without_content_fails': { success: false, status: 'FAILED', errorContains: 'missing content' },
  'net/share_without_hub_is_staged': { success: true, status: 'STAGED', data: { hub_running: { equals: false } } },
  'net/get_unreachable_fails': { success: false, status: 'FAILED', errorContains: 'Connection refused' },
  'net/post_unreachable_fails': { success: false, status: 'FAILED' },
  'net/download_unreachable_fails': { success: false, status: 'FAILED' },
  'net/upload_unreachable_fails': { success: false, status: 'FAILED' },
  'net/request_unreachable_fails': { success: false, status: 'FAILED' },
  'net/stop_twice_is_safe': { success: true, status: 'NOT_RUNNING' },

  // --- printer ---------------------------------------------------------
  'print/scan_reports_adapter_state': { success: false, status: 'DENIED' },
  'print/status_reports_ready': { success: true, status: 'READY' },
  'print/connect_without_device_fails': { success: false, status: 'DENIED' },
  'print/print_without_receipt_fails': { success: false, status: 'FAILED', errorContains: 'missing receipt' },
  'print/print_without_printer_fails': { success: false, status: 'UNSUPPORTED', errorContains: 'printer' },
  'print/pair_without_device_fails': { success: false, status: 'DENIED' },
  'print/disconnect_is_safe': { success: false, status: 'FAILED', errorContains: 'missing address' },

  // --- codec -----------------------------------------------------------
  'codec/base64_round_trip': { success: true, status: 'SUCCESS', data: { text: { equals: 'YXBleCBwb3M=' } } },
  'codec/base45_round_trip': { success: true, status: 'SUCCESS', data: { text: { nonEmpty: true } } },
  'codec/json_validate_ok': { success: true, status: 'SUCCESS' },
  'codec/json_validate_rejects': { success: false, status: 'INVALID', data: { valid: { equals: false } } },
  'codec/json_extract_paths': { success: true, status: 'SUCCESS', data: { count: { equals: '1' } } },
  'codec/json_stringify': { success: true, status: 'SUCCESS', data: { json: { contains: '"order":1042' } } },
  'codec/chunk_assemble_round_trip': {
    success: true,
    status: 'COMPLETE',
    data: { checksum_ok: { equals: true }, json: { contains: '"order":1042' } },
  },
  'codec/out_of_order_chunks_assemble': { success: true, status: 'COMPLETE', data: { json: { equals: 'abcdef' }, checksum_ok: { equals: true } } },
  'codec/missing_chunk_reports_partial': { success: true, status: 'PARTIAL', data: { missing: { nonEmpty: true } } },
  'codec/duplicate_chunk_does_not_complete': { success: true, status: 'PARTIAL', data: { missing: { nonEmpty: true } } },
  'codec/corrupted_chunk_fails_checksum': { success: false, status: 'FAILED', data: { checksum_ok: { equals: false } }, errorContains: 'Checksum' },

  // --- code generation -------------------------------------------------
  'code-generate/qr_renders': { success: true, status: 'SUCCESS', data: { format: { equals: 'QR_CODE' }, uri: { startsWith: 'file://' } } },
  'code-generate/ean13_renders': { success: true, status: 'SUCCESS', data: { format: { equals: 'EAN_13' }, uri: { startsWith: 'file://' } } },
  'code-generate/code128_renders': { success: true, status: 'SUCCESS', data: { format: { equals: 'CODE_128' } } },
  'code-generate/qr_alias_renders': { success: true, status: 'SUCCESS', data: { content: { equals: 'APEX-QR-77' } } },
  'code-generate/render_alias': { success: true, status: 'SUCCESS' },
  'code-generate/missing_content_fails': { success: false, status: 'FAILED', errorContains: 'content' },

  // --- screen ----------------------------------------------------------
  'screen/keep_awake_on': { success: true, status: 'ENABLED', data: { enabled: { equals: true } } },
  'screen/keep_awake_off': { success: true, status: 'DISABLED', data: { enabled: { equals: false } } },
  'screen/screenshot_without_host_fails': { success: false, status: 'UNSUPPORTED', errorContains: 'host' },
  'screen/recording_without_host_fails': { success: false, status: 'UNSUPPORTED', errorContains: 'host' },
  'screen/status_reports_state': { success: true, status: 'READY' },
}

/** Step-level expectations where the interesting value is not the last step. */
export const STEP_EXPECTATIONS: Record<string, Record<number, Expect>> = {
  // The plaintext must come back byte-for-byte, quotes and punctuation included.
  'crypto/aes_gcm_round_trip': {
    0: { success: true, status: 'OK', data: { key: { nonEmpty: true } } },
    1: { success: true, status: 'OK', data: { ciphertext: { nonEmpty: true }, iv: { nonEmpty: true } } },
    2: { success: true, status: 'OK', data: { plaintext: { equals: 'apex crypto round trip' } } },
  },
  'crypto/aes_gcm_wrong_key_fails': {
    3: { success: false, status: 'FAILED' },
  },
  'crypto/ed25519_sign_verify': {
    1: { success: true, status: 'OK', data: { signature: { nonEmpty: true } } },
    2: { success: true, status: 'VALID', data: { valid: { equals: true } } },
  },
  'crypto/hmac_sign_tampered_rejects': {
    2: { success: false, status: 'INVALID', data: { valid: { equals: false } } },
  },
  'net/hub_lifecycle': {
    0: { success: true, status: 'SERVING', data: { port: { equals: '8089' } } },
    2: { success: true, status: 'SHARED', data: { id: { nonEmpty: true } } },
    3: { success: true, status: 'OK', data: { count: { range: { min: 1 } } } },
    4: { success: true, status: 'REMOVED' },
  },
  'codec/chunk_assemble_round_trip': {
    0: { success: true, status: 'SUCCESS', data: { count: { range: { min: 2 } }, checksum: { nonEmpty: true } } },
  },
  'files/append_extends': {
    1: { success: true, status: 'SUCCESS' },
  },
}
