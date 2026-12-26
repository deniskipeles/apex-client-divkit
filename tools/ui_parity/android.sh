#!/usr/bin/env bash
# Android half of the UI parity capture.
#
# Runs inside `reactivecircus/android-emulator-runner`, which executes each line of `script:` in
# its own shell: everything this needs has to happen in this one file. `APK_PATH` comes from the
# build step; the frames land in `apps/android/build/ui-debug/parity/<scenario>/<label>.png`, the
# directory the workflow uploads and `tools/ui_parity/fetch.py` reads.
set -uo pipefail

cd "$(dirname "$0")/../.." || exit 1

APK="${APK_PATH:-}"
if [ -z "$APK" ] || [ ! -f "$APK" ]; then
  echo "::error::APK_PATH is not set to a built APK"
  exit 1
fi

ARTIFACTS=apps/android/build/ui-debug/parity
rm -rf "$ARTIFACTS"
mkdir -p "$ARTIFACTS"

adb wait-for-device
# Light theme on both sides: the comparison is only apples-to-apples when neither capture
# inherits the device's dark appearance.
adb shell cmd uimode night no || true
adb shell settings put global window_animation_scale 0 || true
adb shell settings put global transition_animation_scale 0 || true
adb shell settings put global animator_duration_scale 0 || true

status=0
for scenario in tools/ui_parity/scenarios/*.json; do
  echo "::group::parity $scenario"
  python3 -m tools.android_ui_debug run "$scenario" \
    --apk "$APK" \
    --artifacts "$ARTIFACTS" \
    || status=1
  echo "::endgroup::"
done

echo "frames:"
find "$ARTIFACTS" -name '*.png' | sort
exit "$status"
