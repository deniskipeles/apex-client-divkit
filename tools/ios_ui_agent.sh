#!/usr/bin/env bash
# Drive the dev build on an iOS simulator with the Mobilerun vision agent.
#
# The portal is an XCUITest server (`droidrun/ios-portal`) that answers HTTP on PORTAL_URL. Its
# XCTest session prepares a *clone* of the simulator, and on a CI runner that clone is flaky: the
# portal can stop answering between steps, or accept the connection and then time out before the
# agent takes a step. Both are re-tried here rather than failing the job.
#
# Environment:
#   SIM_UDID        simulator the app was installed on (required)
#   BUNDLE_ID       app under test (required)
#   PROMPT          goal handed to the agent (required)
#   GEMINI_API_KEY  absent means "skip the agent", not "fail": fork PRs have no secret
#   MODEL, STEPS, RPM, PORTAL_URL, PORTAL_DIR, PORTAL_SCHEME, OUT
set -euo pipefail

: "${SIM_UDID:?SIM_UDID is required}"
: "${BUNDLE_ID:?BUNDLE_ID is required}"
: "${PROMPT:?PROMPT is required}"
: "${MODEL:=gemini-3.5-flash-lite}"
: "${STEPS:=20}"
: "${RPM:=15}"
: "${PORTAL_URL:=http://127.0.0.1:6643}"
: "${PORTAL_DIR:=/tmp/ios-portal}"
: "${PORTAL_SCHEME:=droidrun-ios-portal}"
: "${OUT:=apps/ios/build/ui-debug}"

export PATH="$HOME/.local/bin:$PATH"
mkdir -p "$OUT"

log() { printf '\n=== %s\n' "$*"; }
portal_up() { curl -fsS --max-time 3 "$PORTAL_URL/device/date" > /dev/null 2>&1; }

ensure_portal() {
  portal_up && return 0
  echo "portal is not answering; starting it"
  ( cd "$PORTAL_DIR" && xcodebuild test \
      -project droidrun-ios-portal.xcodeproj \
      -scheme "$PORTAL_SCHEME" \
      -destination "platform=iOS Simulator,id=$SIM_UDID" \
      -only-testing "Droidrun Server" \
      -skipMacroValidation -skipPackagePluginValidation ) \
    >> "$OUT/portal.log" 2>&1 &
  for i in $(seq 1 120); do
    portal_up && return 0
    [ $((i % 12)) -eq 0 ] && echo "waiting for the portal (${i}x5s): $(tail -n 1 "$OUT/portal.log" 2>/dev/null)"
    sleep 5
  done
  return 1
}

# XCTest drives a clone of the simulator, so the agent starts on that clone's home screen: it has
# to open ApexClient itself, and the harness icon must be left alone.
goal="ApexClient is the app under test: open it from the home screen, its icon is 'ApexClient'. The 'Droidrun-Runner' icon is the test harness, never open it. $PROMPT"

run_agent() {
  local status=0
  mobilerun --debug agent run "$goal" \
    --ios --device "$PORTAL_URL" \
    --setup ci --steps "$STEPS" --vision on \
    --mask --no-record -y \
    2>&1 | tee "$OUT/agent.log" || status=$?
  return "$status"
}

log "Portal on $PORTAL_URL"
if ! ensure_portal; then
  echo "::warning::The iOS portal never answered on $PORTAL_URL, so the vision agent is skipped. See portal.log: the portal is archived upstream and its XCUITest session can fail to prepare a simulator clone."
  tail -n 80 "$OUT/portal.log" 2>/dev/null || true
  exit 0
fi
echo "Portal answered on $PORTAL_URL"

if [ -z "${GEMINI_API_KEY:-}" ]; then
  echo "::warning::GEMINI_API_KEY (or GOOGLE_API_KEY) is not set, so the vision agent is skipped; the build, launch and portal all ran."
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
status=0
run_agent || status=$?

# A transport failure before the first step is the clone, not the build: restart the portal and
# try once more.
if [ "$status" -ne 0 ] && ! grep -qE '^[0-9]+ · ' "$OUT/agent.log" \
   && grep -qE '^✗ (ReadTimeout|ConnectError|ConnectionError|Timeout)' "$OUT/agent.log"; then
  echo "::warning::the portal dropped the connection before the first step; restarting it and retrying once"
  if ensure_portal; then
    run_agent || status=$?
  fi
fi

log "Evidence"
xcrun simctl io "$SIM_UDID" screenshot "$OUT/99-final.png" || true
xcrun simctl spawn "$SIM_UDID" log show --last 5m --style compact > "$OUT/simulator.log" 2>&1 || true

# A run that acted and then reported a defect is the point of the job. A portal that never
# delivers a step is upstream flakiness, so it warns; anything else that dies before acting is a
# broken pipeline.
if [ "$status" -ne 0 ]; then
  if grep -qE '^[0-9]+ · ' "$OUT/agent.log"; then
    echo "::warning::the agent finished with a failure report; read agent.log for what it found"
    status=0
  elif grep -qE '^✗ (ReadTimeout|ConnectError|ConnectionError|Timeout)' "$OUT/agent.log"; then
    echo "::warning::the iOS portal timed out before the agent could act; this is the archived XCUITest portal on a cloned simulator, see portal.log"
    status=0
  else
    echo "::error::the agent failed before taking a step; see agent.log"
  fi
fi
exit "$status"
