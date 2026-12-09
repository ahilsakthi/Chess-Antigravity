#!/usr/bin/env bash
set -uo pipefail
APK="$(ls android/app/build/outputs/apk/debug/*x86_64*.apk | head -n1)"
echo "installing $APK"; adb install -r -g "$APK"
unzip -l "$APK" | grep -E "packs/|assets/public/index" | head; adb shell pm list packages | grep grandmaster
adb shell dumpsys package org.grandmasterforge.app | grep -E "versionName|signatures|Signing" | head -5 || true
adb shell cmd package resolve-activity --brief org.grandmasterforge.app | tail -1
mkdir -p qa-out
QA_OUT=qa-out node tools/qa/qa.mjs 2>&1 | tee qa-out.log

adb logcat -d -t 3000 > qa-out/logcat.txt 2>&1 || true
