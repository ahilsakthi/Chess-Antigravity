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
# Is the emulator itself starved? One sample every 10 s: pegged at 100% means CPU-bound, idle means a real deadlock.
(timeout 3600 bash -c 'while true; do date +%H:%M:%S >> qa-out/top.txt; timeout 15 adb shell top -n 1 -b -o PID,USER,%CPU,ARGS 2>/dev/null | head -12 >> qa-out/top.txt; sleep 10; done' &)
QA_OUT=qa-out node tools/qa/qa.mjs 2>&1 | tee qa-out.log
qa_status=${PIPESTATUS[0]}

# The tap crawl runs as its own process with its own budget: every control on every screen tapped like a thumb.
QA_OUT=qa-out node tools/qa/crawl.mjs 2>&1 | tee qa-out/crawl.log
crawl_status=${PIPESTATUS[0]}

# Bounded: an unbounded dump on a stalled emulator can eat the rest of the step budget.
timeout 60 adb logcat -d -t 3000 > qa-out/logcat.txt 2>&1 || echo "logcat dump timed out or failed" >> qa-out/logcat.txt

# The job must fail when the run did not: a crashed script or any FAIL check is a failed build, not a green one.
if [ -f qa-out/watchdog.txt ]; then
  echo "::error::QA run was cut short by the 22-minute watchdog; the result is incomplete"; exit 4
fi
if [ "$qa_status" -ne 0 ]; then
  echo "::error::QA script exited $qa_status (crash or failed check)"; exit "$qa_status"
fi
if grep -q '^FAIL' qa-out.log; then
  echo "::error::QA checks failed:"; grep '^FAIL' qa-out.log; exit 1
fi
if [ ! -f qa-out/crawl.json ]; then
  echo "::error::the tap crawl produced no report; a crawl that did not run is not a pass"; exit 4
fi
if [ -f qa-out/crawl-watchdog.txt ]; then
  echo "::error::tap crawl was cut short by its own budget; the crawl is incomplete"; exit 4
fi
if [ "$crawl_status" -ne 0 ] || grep -q '^FAIL' qa-out/crawl.log; then
  echo "::error::tap crawl found dead or broken controls:"; grep '^FAIL' qa-out/crawl.log; exit 1
fi
echo "QA: every check passed and every crawled control answered a tap." 

sudo dmesg 2>/dev/null | grep -i -E 'oom|killed process|qemu|segfault' | tail -20 > qa-out/dmesg.txt || true
ps aux | grep -c qemu-system > qa-out/qemu-alive.txt || true
