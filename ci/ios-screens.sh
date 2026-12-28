#!/usr/bin/env bash
# Boots an iPhone simulator, installs the app and captures each demo screen in dark and light.
#   bash ci/ios-screens.sh <Vindhu.app> <out-dir>
set -euo pipefail
APP="$1"; OUT="$2"
mkdir -p "$OUT"
UDID=$(xcrun simctl list devices available -j | python3 -c '
import json, sys
d = json.load(sys.stdin)["devices"]
runtimes = sorted((r for r in d if "iOS-26" in r or "iOS-27" in r), reverse=True)
for r in runtimes:
    for dev in d[r]:
        if dev["name"].startswith("iPhone") and "Pro" in dev["name"] and "Max" not in dev["name"]:
            print(dev["udid"]); sys.exit()
for r in runtimes:
    for dev in d[r]:
        if dev["name"].startswith("iPhone"):
            print(dev["udid"]); sys.exit()
')
echo "Simulator: $UDID"
xcrun simctl boot "$UDID" || true
xcrun simctl bootstatus "$UDID" -b
xcrun simctl status_bar "$UDID" override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3 || true
xcrun simctl install "$UDID" "$APP"
for theme in dark light; do
  xcrun simctl ui "$UDID" appearance "$theme"
  for screen in welcome terms discover detail interests chats chat photo verify me idcheck getverified badge feedback; do
    xcrun simctl terminate "$UDID" org.vindhu.app 2>/dev/null || true
    xcrun simctl launch "$UDID" org.vindhu.app -demo "$screen" -theme "$theme"
    sleep 8
    xcrun simctl io "$UDID" screenshot "$OUT/${theme}-${screen}.png"
    echo "captured ${theme}-${screen}"
  done
done
