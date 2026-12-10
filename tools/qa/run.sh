#!/usr/bin/env bash
set -uo pipefail
APK="${QA_APK:-$(ls android/app/build/outputs/apk/debug/*x86_64*.apk | head -n1)}"
echo "installing $APK"; adb install -r -g "$APK"
unzip -l "$APK" | grep -E "packs/|assets/public/index" | head; adb shell pm list packages | grep grandmaster
adb shell dumpsys package org.grandmasterforge.app | grep -E "versionName|signatures|Signing" | head -5 || true
adb shell cmd package resolve-activity --brief org.grandmasterforge.app | tail -1
mkdir -p qa-out
(adb logcat -v time > qa-out/logcat-live.txt 2>&1 &) 
(while true; do free -m | sed -n 2p; sleep 20; done > qa-out/hostmem.txt 2>&1 &)
QA_OUT=qa-out node tools/qa/qa.mjs 2>&1 | tee qa-out.log
qa_status=${PIPESTATUS[0]}

adb logcat -d -t 3000 > qa-out/logcat.txt 2>&1 || true

# The job must fail when the run did not: a crashed script or any FAIL check is a failed build, not a green one.
if [ "$qa_status" -ne 0 ]; then
  echo "::error::QA script exited $qa_status (crash or failed check)"; exit "$qa_status"
fi
if grep -q '^FAIL' qa-out.log; then
  echo "::error::QA checks failed:"; grep '^FAIL' qa-out.log; exit 1
fi
echo "QA: every check passed." 

sudo dmesg 2>/dev/null | grep -i -E 'oom|killed process|qemu|segfault' | tail -20 > qa-out/dmesg.txt || true
ps aux | grep -c qemu-system > qa-out/qemu-alive.txt || true
