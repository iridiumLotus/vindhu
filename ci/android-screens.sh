#!/usr/bin/env bash
# Installs the debug APK on a running emulator and captures each demo screen in dark and light.
#   bash ci/android-screens.sh <apk> <out-dir>
# Uses a long warm-up for the first launch (dex verification of the Matrix SDK on a
# software-rendered emulator) and a fixed pause per screen after that. A screen is retried
# when the app isn't in front at capture time (it once captured the launcher instead).
set -euo pipefail
APK="$1"; OUT="$2"
mkdir -p "$OUT"
adb wait-for-device
adb install -r "$APK"
# The software-rendered CI emulator often stalls System UI; keep its ANR dialogs off our screenshots.
adb shell settings put global hide_error_dialogs 1 || true

adb shell am start -W -n org.vindhu.app/.MainActivity -e demo welcome >/dev/null
sleep 90

python3 ci/android-photo-check.py "$OUT" || echo "::error::The received photo check failed"

in_front() { adb shell dumpsys activity activities | grep -E "mResumedActivity|topResumedActivity" | grep -q org.vindhu.app; }

for theme in dark light; do
  for screen in welcome terms discover detail interests chats chat photo verify me; do
    for attempt in 1 2 3; do
      adb shell am force-stop org.vindhu.app
      adb shell am start -W -n org.vindhu.app/.MainActivity -e demo "$screen" -e theme "$theme" >/dev/null
      sleep 30
      adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null 2>&1 || true
      sleep 1
      if in_front; then break; fi
      echo "app not in front for ${theme}-${screen} (attempt $attempt)"
    done
    adb exec-out screencap -p > "$OUT/${theme}-${screen}.png"
    echo "captured ${theme}-${screen}"
  done
done
