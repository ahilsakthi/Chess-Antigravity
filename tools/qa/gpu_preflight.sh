#!/usr/bin/env bash
# Can this runner boot an emulator with hardware rendering at all?
#
# Some hosted runners have no usable GPU. The emulator then dies in the renderer before Android boots:
#   ERROR | Your GPU cannot be used for hardware rendering.
#   ERROR | Failed to create Vulkan instance. Error VK_ERROR_INCOMPATIBLE_DRIVER
#   ERROR | Failed to get EGL display.
#   ERROR | Could not start renderer! (Error: -2)
# The emulator action waits its 600s boot timeout for a device that will never appear, and the job then sits until the
# 80-minute step cap. That cost 80 minutes per image and produced no artifact, which reads like an app failure when it is
# a runner failure. This script decides in about two minutes instead, and says which of the two it is.
#
# Exit 0: the runner started the renderer (or said nothing either way in time) - let the real step run.
# Exit 1: this runner cannot do hardware rendering. The message is the result; it is not an app result.
set -u

API="${1:?usage: gpu_preflight.sh <api-level>}"
SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-/usr/local/lib/android/sdk}}"
EMU="$SDK/emulator/emulator"
ADB="$SDK/platform-tools/adb"
PORT=5556
AVD=qa-preflight
LOG="${RUNNER_TEMP:-/tmp}/gpu-preflight-emulator.log"
WAIT_SECONDS="${GPU_PREFLIGHT_SECONDS:-120}"

mkdir -p qa-out
MARK="qa-out/gpu-preflight.txt"

fail() {
  local why="$1"
  printf '%s\n' "$why" | tee "$MARK"
  printf '%s\n' "api=${API} host=${RUNNER_NAME:-unknown} emulator log: ${LOG}"
  # Keep the decisive lines with the artifact so the verdict is checkable, not just asserted.
  grep -E "GPU|Vulkan|EGL|renderer|framebuffer|RenderLib" "$LOG" 2>/dev/null | tail -20 >>"$MARK" || true
  cleanup
  exit 1
}

cleanup() {
  "$ADB" -s "emulator-$PORT" emu kill >/dev/null 2>&1 || true
  pkill -f "qemu-system-x86_64.*-avd $AVD" >/dev/null 2>&1 || true
  sleep 2
  pkill -9 -f "qemu-system-x86_64.*-avd $AVD" >/dev/null 2>&1 || true
  rm -rf "$HOME/.android/avd/$AVD.avd" "$HOME/.android/avd/$AVD.ini" 2>/dev/null || true
}

trap cleanup EXIT

# A throwaway AVD of the same shape as the one the real step builds, so the renderer path is the same one.
AVDMANAGER="$(command -v avdmanager || echo "$SDK/cmdline-tools/latest/bin/avdmanager")"
echo no | "$AVDMANAGER" create avd --force -n "$AVD" --abi 'google_apis/x86_64' \
  --package "system-images;android-${API};google_apis;x86_64" >/dev/null 2>&1 || {
  printf 'preflight could not create an AVD for API %s - skipping the check, the real step will decide\n' "$API"
  rm -f "$MARK"
  exit 0
}
printf 'hw.cpu.ncore=4\nhw.ramSize=6144M\ndisk.dataPartition.size=4096M\n' >>"$HOME/.android/avd/$AVD.avd/config.ini"

: >"$LOG"
"$EMU" -port "$PORT" -avd "$AVD" -no-window -gpu host -cores 4 -noaudio -no-boot-anim -no-snapshot-save >>"$LOG" 2>&1 &
EMU_PID=$!

GPU_ERRORS='Your GPU cannot be used for hardware rendering|VK_ERROR_INCOMPATIBLE_DRIVER|Failed to get EGL display|Could not start renderer'

for _ in $(seq 1 "$WAIT_SECONDS"); do
  if grep -Eq "$GPU_ERRORS" "$LOG" 2>/dev/null; then
    fail "no GPU on this runner - not an app result"
  fi
  if [ "$("$ADB" -s "emulator-$PORT" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; then
    echo "preflight ok: hardware rendering booted on this runner (api=${API})"
    exit 0
  fi
  if ! kill -0 "$EMU_PID" 2>/dev/null; then
    fail "the emulator died before boot on this runner - not an app result"
  fi
  sleep 1
done

# No renderer error and no boot inside the window: not a miss, just slower than the preflight. Let the real step decide.
echo "preflight inconclusive after ${WAIT_SECONDS}s (no renderer error, no boot yet) - continuing (api=${API})"
rm -f "$MARK"
exit 0
