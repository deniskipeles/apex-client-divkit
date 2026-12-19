#!/usr/bin/env bash
# Drive the dev APK on a booted emulator with the Mobilerun vision agent.
#
# `reactivecircus/android-emulator-runner` runs every line of its `script:` in a fresh
# `/usr/bin/sh -c`, so shell state does not survive between lines and the whole flow has to be
# one command: this file.
#
# Environment:
#   APK_PATH        dev debug APK to install (required)
#   PROMPT          goal handed to the agent (required)
#   GEMINI_API_KEY  absent means "skip the agent", not "fail": fork PRs have no secret
#   DEVICE, APP_PACKAGE, MODEL, STEPS, RPM, OUT  have defaults below
set -euo pipefail

: "${APK_PATH:?APK_PATH is required}"
: "${PROMPT:?PROMPT is required}"
: "${DEVICE:=emulator-5554}"
: "${APP_PACKAGE:=io.apexkit.client.terminal}"
: "${MODEL:=gemini-3.5-flash-lite}"
: "${STEPS:=20}"
: "${RPM:=15}"
: "${OUT:=apps/android/build/ui-debug}"

export PATH="$HOME/.local/bin:$PATH"
mkdir -p "$OUT"

log() { printf '\n=== %s\n' "$*"; }

log "Portal on $DEVICE"
# `setup` writes `enabled_accessibility_services` over adb; repeat that by hand if it fails, so
# a Portal that installs but cannot self-enable does not waste the run.
if ! mobilerun device setup "$DEVICE" --yes; then
  echo "::warning::mobilerun device setup failed; enabling the Portal accessibility service by hand"
  adb shell settings put secure enabled_accessibility_services \
    com.mobilerun.portal/com.mobilerun.portal.service.MobilerunAccessibilityService
  adb shell settings put secure accessibility_enabled 1
fi
mobilerun device ping "$DEVICE"

log "Install and launch $APK_PATH"
mobilerun device app install "$APK_PATH" --device "$DEVICE" -y
mobilerun device app start "$APP_PACKAGE" --device "$DEVICE" -y
sleep 10
adb exec-out screencap -p > "$OUT/01-launcher.png" || true

if [ -z "${GEMINI_API_KEY:-}" ]; then
  echo "::warning::GEMINI_API_KEY is not set (fork PR?), so the vision agent is skipped; the APK was built, installed and launched."
  adb logcat -d > "$OUT/android-logcat.log" || true
  exit 0
fi

log "Rate proxy at $RPM calls/min"
python3 tools/llm_rate_proxy.py --rpm "$RPM" --port 8765 > "$OUT/rate-proxy.log" 2>&1 &
proxy=$!
trap 'kill "$proxy" 2>/dev/null || true' EXIT
for _ in $(seq 1 20); do
  curl -fsS http://127.0.0.1:8765/healthz > /dev/null && break
  sleep 0.5
done
export GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:8765

log "Agent profile: $MODEL, vision on"
printf '%s' "$GEMINI_API_KEY" | mobilerun agent providers add gemini --api-key-stdin
mobilerun agent profiles add ci --provider gemini --model "$MODEL" --vision on
mobilerun agent configure ci --selector ci

log "Agent run, $STEPS steps"
adb logcat -c || true
status=0
mobilerun --debug agent run "$PROMPT" \
  --android --device "$DEVICE" \
  --setup ci --steps "$STEPS" --vision on \
  --mask --no-record -y \
  2>&1 | tee "$OUT/agent.log" || status=$?

log "Evidence"
adb exec-out screencap -p > "$OUT/99-final.png" || true
adb logcat -d > "$OUT/android-logcat.log" || true
adb shell dumpsys activity activities > "$OUT/activities.log" || true

# A run that acted and then reported a defect is the point of the job; one that never acted is a
# broken pipeline.
if [ "$status" -ne 0 ]; then
  if grep -qE '^[0-9]+ · ' "$OUT/agent.log"; then
    echo "::warning::the agent finished with a failure report; read agent.log for what it found"
    status=0
  else
    echo "::error::the agent failed before taking a step; see agent.log"
  fi
fi
exit "$status"
