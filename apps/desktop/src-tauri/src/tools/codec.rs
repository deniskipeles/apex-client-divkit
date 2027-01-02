//! `data.codec@1` — the generic text/JSON codec. Mirrors Android `engine.tools.impl.CodecTool`,
//! the iOS `CodecTool` and the dev-server `impl/codec`: Base64, Base45 and JSON
//! validate/extract/stringify/chunk/assemble. It never interprets domain content; the caller
//! chooses paths, encodings and chunk limits, and the `C1|…` envelope is generic.
//!
//! The chunk envelope is what makes a workspace transferable by QR: a card chunks a document,
//! renders one code per chunk, and reassembles them on the other side. Both halves clamp to the
//! same limits as the mobile engines so a transfer that works there works here.

use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::commands::ToolError;

use super::support::{flag_arg, int_arg, str_arg};

const DEFAULT_MAX_BYTES: i64 = 500;
const DEFAULT_MAX_CHUNKS: i64 = 32;
const ENVELOPE_PREFIX: &str = "C1";

const BASE45_ALPHABET: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

pub fn invoke(args: Value) -> Result<Value, ToolError> {
    let codec = str_arg(&args, "codec")
        .or_else(|| str_arg(&args, "op"))
        .unwrap_or("base64")
        .to_lowercase();

    match codec.as_str() {
        "base64" => codec_base64(&args),
        "base45" => codec_base45(&args),
        "json" | "json/validate" | "validate" => json_validate(&args),
        "json/extract" | "extract" => json_extract(&args),
        "json/stringify" | "stringify" => json_stringify(&args),
        "json/chunk" | "chunk" => json_chunk(&args),
        "json/assemble" | "assemble" => json_assemble(&args),
        other => Ok(json!({
            "state": "failed",
            "status": "FAILED",
            "error": format!("Unsupported codec '{other}'"),
        })),
    }
}

/// `text` / `value` carry the payload; `action` (or `mode`) selects encode or decode.
fn codec_base64(args: &Value) -> Result<Value, ToolError> {
    let action = action_of(args);
    let Some(text) = str_arg(args, "text").or_else(|| str_arg(args, "value")) else {
        return Ok(missing("missing text argument"));
    };
    let url_safe = flag_arg(args, "url_safe");
    let outcome = if action == "decode" {
        decode_base64(text, url_safe)
    } else {
        encode_base64(text, url_safe)
    };
    let text = match outcome {
        Ok(text) => text,
        Err(message) => return Ok(failed(message)),
    };
    Ok(json!({
        "state": "ok",
        "status": "SUCCESS",
        "encoding": "base64",
        "action": action,
        "text": text,
        "length": text.chars().count(),
    }))
}

fn codec_base45(args: &Value) -> Result<Value, ToolError> {
    let action = action_of(args);
    let Some(text) = str_arg(args, "text").or_else(|| str_arg(args, "value")) else {
        return Ok(missing("missing text argument"));
    };
    let outcome = if action == "decode" {
        base45_decode(text).ok_or_else(|| "Invalid Base45 input".to_string())
    } else {
        Ok(base45_encode(text.as_bytes()))
    };
    let text = match outcome {
        Ok(text) => text,
        Err(message) => return Ok(failed(message)),
    };
    Ok(json!({
        "state": "ok",
        "status": "SUCCESS",
        "encoding": "base45",
        "action": action,
        "text": text,
        "length": text.chars().count(),
    }))
}

fn json_validate(args: &Value) -> Result<Value, ToolError> {
    let Some(raw) = str_arg(args, "json").or_else(|| str_arg(args, "text")) else {
        return Ok(missing("missing json argument"));
    };
    // A document that does not parse is a rejected document, not a passing check.
    Ok(match serde_json::from_str::<Value>(raw) {
        Ok(parsed) => json!({
            "state": "ok",
            "status": "SUCCESS",
            "valid": true,
            "kind": kind(&parsed),
        }),
        Err(error) => json!({
            "state": "ok",
            "status": "INVALID",
            "valid": false,
            "error": error.to_string(),
        }),
    })
}

fn json_extract(args: &Value) -> Result<Value, ToolError> {
    let Some(raw) = str_arg(args, "json").or_else(|| str_arg(args, "text")) else {
        return Ok(missing("missing json argument"));
    };
    let root: Value = match serde_json::from_str(raw) {
        Ok(value) => value,
        Err(error) => return Ok(failed(error.to_string())),
    };
    let paths = string_list(args.get("paths").or_else(|| args.get("keys")));

    let mut values = Vec::with_capacity(paths.len());
    let mut missing_paths = Vec::new();
    for path in &paths {
        match traverse(&root, path) {
            Some(Value::Null) | None => {
                values.push(String::new());
                missing_paths.push(path.clone());
            }
            Some(found) => values.push(as_text(found)),
        }
    }

    let mut data = Map::new();
    data.insert("state".into(), json!("ok"));
    data.insert("status".into(), json!("SUCCESS"));
    data.insert("values".into(), json!(values));
    data.insert("count".into(), json!(values.len()));
    data.insert("missing".into(), json!(missing_paths));

    if let Some(subtree_path) = str_arg(args, "subtree_path").or_else(|| str_arg(args, "subtree")) {
        let subtree = traverse(&root, subtree_path)
            .filter(|found| !found.is_null())
            .map(|found| found.to_string())
            .unwrap_or_default();
        data.insert("subtree_json".into(), json!(subtree));
        data.insert("subtree_path".into(), json!(subtree_path));
    }
    Ok(Value::Object(data))
}

fn json_stringify(args: &Value) -> Result<Value, ToolError> {
    let keys = string_list(args.get("keys"));
    let values = args.get("values").and_then(Value::as_array).cloned();
    let rendered = if let Some(values) = values.filter(|_| !keys.is_empty()) {
        let mut object = Map::new();
        for (index, key) in keys.iter().enumerate() {
            object.insert(
                key.clone(),
                values.get(index).cloned().unwrap_or(Value::Null),
            );
        }
        Value::Object(object).to_string()
    } else {
        let Some(raw) = str_arg(args, "json").or_else(|| str_arg(args, "text")) else {
            return Ok(missing("missing json or keys/values"));
        };
        match serde_json::from_str::<Value>(raw) {
            Ok(parsed) => parsed.to_string(),
            Err(error) => return Ok(failed(error.to_string())),
        }
    };
    Ok(json!({
        "state": "ok",
        "status": "SUCCESS",
        "json": rendered,
        "length": rendered.chars().count(),
    }))
}

fn json_chunk(args: &Value) -> Result<Value, ToolError> {
    let Some(raw) = str_arg(args, "json").or_else(|| str_arg(args, "text")) else {
        return Ok(missing("missing json argument"));
    };
    let encoding = str_arg(args, "encoding").unwrap_or("base45").to_lowercase();
    if encoding != "base45" && encoding != "base64" {
        return Ok(failed(format!("Unsupported chunk encoding '{encoding}'")));
    }
    let max_bytes = int_arg(args, "max_bytes", DEFAULT_MAX_BYTES).clamp(64, DEFAULT_MAX_BYTES);
    let max_chunks = int_arg(args, "max_chunks", DEFAULT_MAX_CHUNKS).clamp(1, DEFAULT_MAX_CHUNKS);
    let bytes = raw.as_bytes();
    let transfer_id: String = super::support::new_id("", 8);
    let checksum: String = hex_sha256(bytes).chars().take(12).collect();
    let prefix = format!("{ENVELOPE_PREFIX}|{transfer_id}|00|00|{checksum}|");

    let mut chunks: Vec<String> = Vec::new();
    let mut offset = 0usize;
    while offset < bytes.len() {
        let mut take = (max_bytes as usize).min(bytes.len() - offset);
        let mut candidate = String::new();
        while take > 0 {
            let payload = encode_bytes(&bytes[offset..offset + take], &encoding);
            candidate = format!("{prefix}{payload}");
            if candidate.chars().count() <= max_bytes as usize {
                break;
            }
            take -= 1;
        }
        if take == 0 {
            return Ok(failed(format!(
                "max_bytes={max_bytes} is too small for the envelope"
            )));
        }
        chunks.push(candidate);
        offset += take;
    }

    if chunks.len() > max_chunks as usize {
        return Ok(failed(format!(
            "Transfer needs {} QR chunks, maximum is {max_chunks}",
            chunks.len()
        )));
    }

    let total = chunks.len();
    let finalized: Vec<String> = chunks
        .iter()
        .enumerate()
        .map(|(index, chunk)| {
            chunk.replacen(
                &format!("{ENVELOPE_PREFIX}|{transfer_id}|00|00|"),
                &format!("{ENVELOPE_PREFIX}|{transfer_id}|{}|{}|", pad(index), pad(total)),
                1,
            )
        })
        .collect();

    Ok(json!({
        "state": "ok",
        "status": "SUCCESS",
        "encoding": encoding,
        "transfer_id": transfer_id,
        "checksum": checksum,
        "chunks": finalized,
        "count": total,
        "raw_bytes": bytes.len(),
        "max_bytes": max_bytes,
        "max_chunks": max_chunks,
    }))
}

fn json_assemble(args: &Value) -> Result<Value, ToolError> {
    let raw_chunks = args
        .get("chunks")
        .or_else(|| args.get("blocks"))
        .and_then(Value::as_array);
    let Some(raw_chunks) = raw_chunks else {
        return Ok(missing("missing chunks array"));
    };
    let chunks = string_list(Some(&Value::Array(raw_chunks.clone())));
    if chunks.is_empty() {
        return Ok(missing("chunks array is empty"));
    }
    let encoding = str_arg(args, "encoding").unwrap_or("base45").to_lowercase();
    if encoding != "base45" && encoding != "base64" {
        return Ok(failed(format!("Unsupported chunk encoding '{encoding}'")));
    }

    let mut transfer_id = String::new();
    let mut checksum = String::new();
    let mut total: i64 = -1;
    let mut by_index: std::collections::BTreeMap<usize, String> = Default::default();

    for chunk in &chunks {
        let parts: Vec<&str> = chunk.splitn(6, '|').collect();
        if parts.len() != 6 || parts[0] != ENVELOPE_PREFIX {
            return Ok(failed("Malformed chunk envelope"));
        }
        let Some(index) = parts[2].parse::<usize>().ok() else {
            return Ok(failed("Malformed chunk index"));
        };
        let Some(declared_total) = parts[3].parse::<i64>().ok() else {
            return Ok(failed("Malformed chunk total"));
        };
        if total >= 0 && total != declared_total {
            return Ok(failed("Chunk totals do not match"));
        }
        if !transfer_id.is_empty() && transfer_id != parts[1] {
            return Ok(failed("Chunk transfer ids do not match"));
        }
        transfer_id = parts[1].to_string();
        checksum = parts[4].to_string();
        total = declared_total;
        by_index.insert(index, parts[5].to_string());
    }

    let missing_indexes: Vec<String> = (0..total.max(0) as usize)
        .filter(|index| !by_index.contains_key(index))
        .map(pad)
        .collect();
    if !missing_indexes.is_empty() {
        return Ok(json!({
            "state": "ok",
            "status": "PARTIAL",
            "transfer_id": transfer_id,
            "checksum": checksum,
            "missing": missing_indexes,
            "count": chunks.len(),
            "expected": total,
        }));
    }

    let mut bytes: Vec<u8> = Vec::new();
    for index in 0..total.max(0) as usize {
        let Some(decoded) = decode_bytes(by_index.get(&index).map(String::as_str).unwrap_or(""), &encoding)
        else {
            return Ok(failed("Chunk payload is not valid for its encoding"));
        };
        bytes.extend_from_slice(&decoded);
    }

    let actual_checksum: String = hex_sha256(&bytes).chars().take(12).collect();
    if actual_checksum != checksum {
        return Ok(json!({
            "state": "ok",
            "status": "FAILED",
            "transfer_id": transfer_id,
            "checksum": checksum,
            "checksum_ok": false,
            "error": "Checksum mismatch",
            "count": chunks.len(),
        }));
    }

    Ok(json!({
        "state": "ok",
        "status": "COMPLETE",
        "encoding": encoding,
        "transfer_id": transfer_id,
        "checksum": checksum,
        "checksum_ok": true,
        "json": String::from_utf8_lossy(&bytes),
        "count": total,
        "raw_bytes": bytes.len(),
        "missing": Vec::<String>::new(),
    }))
}

fn action_of(args: &Value) -> String {
    let raw = str_arg(args, "action")
        .or_else(|| str_arg(args, "mode"))
        .unwrap_or("encode")
        .to_lowercase();
    match raw.as_str() {
        "d" | "dec" => "decode".into(),
        "e" | "enc" => "encode".into(),
        other => other.to_string(),
    }
}

fn missing(message: impl Into<String>) -> Value {
    json!({ "state": "failed", "status": "FAILED", "error": message.into() })
}

fn failed(message: impl Into<String>) -> Value {
    json!({ "state": "failed", "status": "FAILED", "error": message.into() })
}

fn kind(value: &Value) -> &'static str {
    match value {
        Value::Object(_) => "object",
        Value::Array(_) => "array",
        _ => "scalar",
    }
}

fn as_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}

fn traverse<'a>(root: &'a Value, path: &str) -> Option<&'a Value> {
    let mut current = root;
    for segment in path.split('.') {
        current = match current {
            Value::Object(map) => map.get(segment)?,
            Value::Array(items) => items.get(segment.parse::<usize>().ok()?)?,
            _ => return None,
        };
    }
    Some(current)
}

fn string_list(raw: Option<&Value>) -> Vec<String> {
    raw.and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

fn pad(value: usize) -> String {
    format!("{value:02}")
}

fn encode_bytes(bytes: &[u8], encoding: &str) -> String {
    if encoding == "base64" {
        STANDARD.encode(bytes)
    } else {
        base45_encode(bytes)
    }
}

fn decode_bytes(text: &str, encoding: &str) -> Option<Vec<u8>> {
    if encoding == "base64" {
        STANDARD.decode(text).ok()
    } else {
        base45_decode_bytes(text)
    }
}

fn encode_base64(text: &str, url_safe: bool) -> Result<String, String> {
    let encoded = if url_safe {
        base64::engine::general_purpose::URL_SAFE.encode(text.as_bytes())
    } else {
        STANDARD.encode(text.as_bytes())
    };
    Ok(encoded)
}

fn decode_base64(text: &str, url_safe: bool) -> Result<String, String> {
    let decoded = if url_safe {
        base64::engine::general_purpose::URL_SAFE.decode(text)
    } else {
        STANDARD.decode(text)
    }
    .map_err(|error| error.to_string())?;
    String::from_utf8(decoded).map_err(|error| error.to_string())
}

/// Base45 (RFC 9285) — the encoding a QR carries, because its alphabet is QR alphanumeric.
pub fn base45_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 3 / 2 + 3);
    for pair in bytes.chunks(2) {
        let value = if pair.len() == 2 {
            (pair[0] as u32) * 256 + pair[1] as u32
        } else {
            pair[0] as u32
        };
        let chars = if pair.len() == 2 {
            let mut n = value;
            let mut parts = [0usize; 3];
            for part in parts.iter_mut() {
                *part = (n % 45) as usize;
                n /= 45;
            }
            parts.to_vec()
        } else {
            let mut n = value;
            let mut parts = [0usize; 2];
            for part in parts.iter_mut() {
                *part = (n % 45) as usize;
                n /= 45;
            }
            parts.to_vec()
        };
        for index in chars {
            out.push(BASE45_ALPHABET[index] as char);
        }
    }
    out
}

pub fn base45_decode(text: &str) -> Option<String> {
    let bytes = base45_decode_bytes(text)?;
    String::from_utf8(bytes).ok()
}

fn base45_decode_bytes(text: &str) -> Option<Vec<u8>> {
    let cleaned: String = text.chars().filter(|c| *c != '\n' && *c != '\r').collect();
    if cleaned.is_empty() {
        return Some(Vec::new());
    }
    if cleaned.len() % 3 == 1 {
        return None;
    }
    let mut bytes = Vec::with_capacity(cleaned.len() * 2 / 3 + 2);
    for chunk in cleaned.as_bytes().chunks(3) {
        let mut value: u32 = 0;
        let mut multiplier: u32 = 1;
        for &char in chunk {
            let digit = BASE45_ALPHABET.iter().position(|&c| c == char)? as u32;
            value += digit * multiplier;
            multiplier *= 45;
        }
        if chunk.len() == 3 {
            if value > 0xFFFF {
                return None;
            }
            bytes.push((value / 256) as u8);
            bytes.push((value % 256) as u8);
        } else if chunk.len() == 2 {
            if value > 0xFF {
                return None;
            }
            bytes.push(value as u8);
        } else {
            return None;
        }
    }
    Some(bytes)
}

fn hex_sha256(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(args: Value) -> Value {
        invoke(args).expect("the codec reports failures in its payload")
    }

    #[test]
    fn base64_round_trips_with_the_mobile_result_shape() {
        let encoded = run(json!({ "op": "base64", "text": "order-42" }));
        assert_eq!(encoded["status"], "SUCCESS");
        assert_eq!(encoded["encoding"], "base64");
        assert_eq!(encoded["text"], "b3JkZXItNDI=");
        assert_eq!(encoded["length"], 12);

        let decoded = run(json!({ "op": "base64", "action": "decode", "text": "b3JkZXItNDI=" }));
        assert_eq!(decoded["text"], "order-42");
    }

    #[test]
    fn base45_matches_the_known_vectors() {
        // RFC 9285 worked examples.
        assert_eq!(base45_encode(b"AB"), "BB8");
        assert_eq!(base45_encode(b"Hello!!"), "%69 VD92EX0");
        assert_eq!(base45_decode("BB8").as_deref(), Some("AB"));
        assert_eq!(base45_decode("%69 VD92EX0").as_deref(), Some("Hello!!"));
        assert_eq!(base45_decode("not base45!"), None);
    }

    #[test]
    fn json_extract_reports_values_and_missing_paths() {
        let result = run(json!({
            "codec": "json/extract",
            "json": r#"{"receipt":{"total":12.5,"lines":[{"sku":"A1"}]}}"#,
            "paths": ["receipt.total", "receipt.lines.0.sku", "receipt.missing"],
            "subtree_path": "receipt",
        }));
        assert_eq!(result["status"], "SUCCESS");
        assert_eq!(result["values"], json!(["12.5", "A1", ""]));
        assert_eq!(result["count"], 3);
        assert_eq!(result["missing"], json!(["receipt.missing"]));
        assert_eq!(result["subtree_path"], "receipt");
        assert_eq!(
            result["subtree_json"],
            json!(r#"{"lines":[{"sku":"A1"}],"total":12.5}"#)
        );
    }

    #[test]
    fn json_validate_separates_invalid_documents_from_failures() {
        let ok = run(json!({ "codec": "json", "json": "[1,2]" }));
        assert_eq!(ok["status"], "SUCCESS");
        assert_eq!(ok["kind"], "array");

        let bad = run(json!({ "codec": "json", "json": "{oops" }));
        assert_eq!(bad["status"], "INVALID");
        assert_eq!(bad["valid"], false);
        assert!(bad["error"].as_str().is_some_and(|e| !e.is_empty()));
    }

    #[test]
    fn json_stringify_pairs_keys_with_values() {
        let result = run(json!({
            "codec": "json/stringify",
            "keys": ["sku", "qty"],
            "values": ["A1", 2],
        }));
        assert_eq!(result["status"], "SUCCESS");
        assert_eq!(result["json"], r#"{"qty":2,"sku":"A1"}"#);
    }

    /// The chunk half is what a QR transfer exercises: chunk → assemble must give the document
    /// back, and a shuffled or dropped chunk must answer PARTIAL rather than pretend to finish.
    #[test]
    fn chunks_assemble_back_into_the_document() {
        let document = json!({
            "id": "order_42",
            "lines": (0..12).map(|i| json!({ "sku": format!("A{i}"), "qty": i + 1 })).collect::<Vec<_>>(),
        })
        .to_string();

        let chunked = run(json!({
            "codec": "json/chunk",
            "json": document,
            "encoding": "base45",
            "max_bytes": 240,
            "max_chunks": 32,
        }));
        assert_eq!(chunked["status"], "SUCCESS");
        let chunks = chunked["chunks"].as_array().expect("chunks").clone();
        assert!(chunks.len() > 1, "the document should span several codes");
        assert_eq!(chunked["count"], chunks.len());
        assert!(chunks
            .iter()
            .all(|chunk| chunk.as_str().unwrap().chars().count() <= 240));

        let assembled = run(json!({
            "codec": "json/assemble",
            "chunks": chunks,
            "encoding": "base45",
        }));
        assert_eq!(assembled["status"], "COMPLETE");
        assert_eq!(assembled["checksum_ok"], true);
        assert_eq!(assembled["json"].as_str().unwrap(), document);

        let partial = run(json!({
            "codec": "json/assemble",
            "chunks": [chunks[0].clone(), chunks[1].clone()],
            "encoding": "base45",
        }));
        assert_eq!(partial["status"], "PARTIAL");
        assert!(!partial["missing"].as_array().unwrap().is_empty());
    }

    #[test]
    fn a_tampered_chunk_fails_the_checksum() {
        let chunked = run(json!({
            "codec": "json/chunk",
            "json": "{\"total\":12.5}",
            "encoding": "base64",
            "max_bytes": 96,
        }));
        let chunks: Vec<Value> = chunked["chunks"]
            .as_array()
            .unwrap()
            .iter()
            .map(|chunk| {
                let text = chunk.as_str().unwrap();
                let mut parts: Vec<&str> = text.splitn(6, '|').collect();
                parts[4] = "000000000000";
                json!(parts.join("|"))
            })
            .collect();
        let assembled = run(json!({
            "codec": "json/assemble",
            "chunks": chunks,
            "encoding": "base64",
        }));
        assert_eq!(assembled["status"], "FAILED");
        assert_eq!(assembled["checksum_ok"], false);
    }

    #[test]
    fn an_unknown_codec_is_a_failure_not_a_success() {
        let result = run(json!({ "codec": "rot13", "text": "hello" }));
        assert_eq!(result["status"], "FAILED");
    }
}
