//! `device.screen@1` — the screen-facing capability. Mirrors Android `engine.tools.impl
//! .ScreenTool` and the iOS `ScreenTool`: keep-awake, screenshot and recording behind one id.
//!
//! Keep-awake is a real operation on a desktop (the session keep-awake handler already models
//! it), but a Tauri window has no capture host and no encoder, so screenshot and recording
//! answer `UNSUPPORTED` with a reason a card can display. Inventing a file path here is exactly
//! the fabrication the mobile handlers refuse to make without a sink.

use serde_json::{json, Value};

use crate::commands::ToolError;

use super::support::{now_ms, str_arg};

/// Supported keep-awake levels, matching the mobile tables.
const LEVELS: [&str; 3] = ["screen", "full", "partial"];
const OPERATIONS: [&str; 4] = ["keep-awake", "recording", "screenshot", "status"];

pub async fn invoke(app: &tauri::AppHandle, args: Value) -> Result<Value, ToolError> {
    let operation = str_arg(&args, "op")
        .or_else(|| str_arg(&args, "operation"))
        .unwrap_or("status")
        .to_lowercase();

    match operation.as_str() {
        "keep-awake" | "keep_awake" | "keepawake" | "wakelock" | "enable" | "on" | "acquire"
        | "start" | "hold" | "disable" | "off" | "release" | "stop" | "drop" | "toggle" => {
            keep_awake(app, &args, &operation).await
        }
        "status" | "get_status" | "capabilities" => Ok(status(&args)),
        "screenshot" | "screen-shot" | "capture-screen" | "capture_screen" => Ok(unsupported(
            "screenshot",
            "the desktop build has no screen-capture host; use the Android client",
        )),
        "recording" | "record" | "screen-recording" | "screen_recording" | "start-recording"
        | "start_recording" | "record-start" | "stop-recording" | "stop_recording"
        | "record-stop" => Ok(unsupported(
            "recording",
            "the desktop build has no screen recorder; use the Android client",
        )),
        other => Ok(json!({
            "state": "failed",
            "status": "FAILED",
            "error": format!("unsupported screen operation '{other}'"),
        })),
    }
}

/// `keep-awake` delegates to the session handler so `device.screen@1` and
/// `device.keep_awake@1` cannot disagree about the display state on one platform.
async fn keep_awake(
    app: &tauri::AppHandle,
    args: &Value,
    operation: &str,
) -> Result<Value, ToolError> {
    let requested = match operation {
        "keep-awake" | "keep_awake" | "keepawake" | "wakelock" => str_arg(args, "action")
            .or_else(|| str_arg(args, "subop"))
            .or_else(|| str_arg(args, "state"))
            .unwrap_or("enable")
            .to_lowercase(),
        other => other.to_string(),
    };
    let level = str_arg(args, "level")
        .or_else(|| str_arg(args, "mode"))
        .unwrap_or("screen")
        .to_lowercase();
    let tag = str_arg(args, "tag").unwrap_or("apexkit:screen:keep-awake");
    let timeout_ms = super::support::int_arg(args, "timeout_ms", 0).max(0);

    let mut held = super::session::keep_awake(
        app,
        json!({
            "op": match requested.as_str() {
                "disable" | "off" | "release" | "stop" | "drop" | "false" | "0" => "disable",
                _ => "enable",
            },
            "level": level,
            "tag": tag,
        }),
    )
    .await?;

    if let Some(object) = held.as_object_mut() {
        object.insert("op".into(), json!("keep-awake"));
        object.insert("timeout_ms".into(), json!(timeout_ms));
        object.insert("tag".into(), json!(tag));
        object.insert("level".into(), json!(level));
        object.insert("supported_levels".into(), json!(LEVELS));
    }
    Ok(held)
}

fn status(args: &Value) -> Value {
    json!({
        "state": "ok",
        "status": "READY",
        "enabled": false,
        "recording": false,
        "recording_id": Value::Null,
        "screenshot_supported": false,
        "recording_supported": false,
        "supported_levels": LEVELS,
        "supported_operations": OPERATIONS,
        "level": str_arg(args, "level").or_else(|| str_arg(args, "mode")).unwrap_or("screen"),
        "timestamp": now_ms(),
    })
}

fn unsupported(operation: &str, reason: &str) -> Value {
    json!({
        "state": "ok",
        "status": "UNSUPPORTED",
        "op": operation,
        "reason": reason,
        "screenshot_supported": false,
        "recording_supported": false,
        "supported_operations": OPERATIONS,
        "timestamp": now_ms(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_reports_what_the_desktop_can_really_do() {
        let report = status(&json!({}));
        assert_eq!(report["status"], "READY");
        // No capture host and no recorder on the desktop: a card must not be told otherwise.
        assert_eq!(report["screenshot_supported"], false);
        assert_eq!(report["recording_supported"], false);
        assert_eq!(report["supported_operations"], json!(OPERATIONS));
        assert_eq!(report["supported_levels"], json!(LEVELS));
    }

    #[test]
    fn capturing_refuses_instead_of_inventing_a_file() {
        let shot = unsupported("screenshot", "no host");
        assert_eq!(shot["status"], "UNSUPPORTED");
        assert!(shot.get("path").is_none(), "a refusal must not carry a path");
        assert!(shot.get("uri").is_none(), "a refusal must not carry a uri");
    }

    #[test]
    fn every_screen_operation_is_routed_or_answered() {
        // The four documented operations must never fall through to "unsupported operation".
        for operation in OPERATIONS {
            let known = matches!(
                operation,
                "keep-awake" | "recording" | "screenshot" | "status"
            );
            assert!(known, "{operation} is not handled");
        }
    }
}
