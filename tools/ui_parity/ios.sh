#!/usr/bin/env bash
# iOS half of the UI parity capture.
#
# Same scenario files the Android job runs, executed through the `ApexClientUITests` XCUITest
# runner. Each labelled `screenshot` step is exported as `<label>.png` next to the runner's
# `step_NN.png` frames, so `tools/ui_parity/fetch.py` can pair iOS and Android by name.
set -uo pipefail

cd "$(dirname "$0")/../.." || exit 1

DEVICE="${SIMULATOR_NAME:-}"
if [ -z "$DEVICE" ]; then
  echo "::error::SIMULATOR_NAME is not set"
  exit 1
fi

APP="apps/ios/build/DerivedData/Build/Products/Debug-iphonesimulator/ApexClient.app"
if [ ! -d "$APP" ]; then
  echo "::error::the simulator build is missing at $APP"
  exit 1
fi

ARTIFACTS=apps/ios/build/ui-debug/parity
rm -rf "$ARTIFACTS"
mkdir -p "$ARTIFACTS"

export PYTHONPATH="${PYTHONPATH:-$PWD}"

run_scenario() {
  python3 -m tools.ios_ui_debug run "$1" \
    --app "$APP" \
    --device "$DEVICE" \
    --derived-data apps/ios/build/DerivedData \
    --artifacts "$ARTIFACTS" \
    --build-setting "APEX_CHANNEL=${APEX_CHANNEL:-dev}" \
    --build-setting "APEX_APP_KEY=${APEX_APP_KEY:-}"
}

status=0
for scenario in tools/ui_parity/scenarios/*.json; do
  echo "::group::parity $scenario"
  if ! run_scenario "$scenario"; then
    # The first launch after an install sometimes fails to attach the test bundle, which costs
    # the whole capture; the second attempt on the warm simulator is the one that runs.
    echo "::warning::retrying $scenario after a failed launch"
    run_scenario "$scenario" || status=1
  fi
  echo "::endgroup::"
done

echo "frames:"
find "$ARTIFACTS" -name '*.png' | sort
exit "$status"
