#!/usr/bin/env bash
# Fetches/builds the native Stockfish executables and installs them as
#   android/app/src/main/jniLibs/arm64-v8a/libstockfish.so   (official release asset; player's phone)
#   android/app/src/main/jniLibs/x86_64/libstockfish.so      (built from the same source tag with the NDK; CI emulators only)
# Pins and SHA-256 values are read from docs/VERSIONS.md (BRD 2.2 "Version pinning"):
#   SF_TAG, SF_COMMIT, SF_ARM64_ASSET_NAME, SF_ARM64_ASSET_SHA256, SF_ARM64_SO_SHA256
# The arm64 asset is selected by EXACT NAME (SF_ARM64_ASSET_NAME, default stockfish-android-arm64-universal.tar.gz),
# never by a name pattern. If that asset does not exist in the release: STRICT=1 is an error that prints the
# real asset names; STRICT=0 falls back to an (unpinned) NDK source build so debug CI keeps working.
# A value of "TO FILL IN CI ON FIRST RUN" means "not pinned yet": with STRICT=0 (build/emulator workflows) the
# script prints the computed value as a warning so a maintainer can copy it into docs/VERSIONS.md; with
# STRICT=1 (release workflow) an unpinned value is an error. A pinned value that does not match is ALWAYS an error.
#
# Env: ABIS="arm64-v8a x86_64" (default both) · STRICT=0|1 · ANDROID_NDK_HOME (needed for source builds)
#      GH_TOKEN (for `gh release download`, provided by GitHub Actions)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
VERSIONS="$ROOT/docs/VERSIONS.md"
JNI="$ROOT/android/app/src/main/jniLibs"
WORK="${RUNNER_TEMP:-/tmp}/stockfish-work"
ABIS="${ABIS:-arm64-v8a x86_64}"
STRICT="${STRICT:-0}"
PLACEHOLDER="TO FILL IN CI ON FIRST RUN"
SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/null}"

pin() { # pin KEY -> value from a "| `KEY` | value | ..." row of docs/VERSIONS.md
  local v
  v="$(grep -E "^\| \`$1\` \|" "$VERSIONS" | head -n1 | awk -F'|' '{print $3}' | sed -e 's/^ *//' -e 's/ *$//' -e 's/`//g')"
  [ -n "$v" ] || { echo "::error::$1 missing from docs/VERSIONS.md"; exit 1; }
  printf '%s' "$v"
}

check() { # check LABEL EXPECTED ACTUAL
  local label="$1" expected="$2" actual="$3"
  if [ "$expected" = "$PLACEHOLDER" ]; then
    if [ "$STRICT" = "1" ]; then
      echo "::error::$label is not pinned in docs/VERSIONS.md (computed: $actual). Pin it before releasing."  >&2; exit 1
    fi
    echo "::warning::$label not pinned yet. Computed value: $actual  -> copy into docs/VERSIONS.md" >&2
  elif [ "$expected" != "$actual" ]; then
    echo "::error::$label mismatch: expected $expected, got $actual" >&2; exit 1
  else
    echo "$label OK ($actual)" >&2
  fi
  echo "| $label | \`$actual\` |" >> "$SUMMARY"
}

sha() { sha256sum "$1" | awk '{print $1}'; }

SF_TAG="$(pin SF_TAG)"
SF_COMMIT="$(pin SF_COMMIT)"
SF_ARM64_ASSET_NAME="$(pin SF_ARM64_ASSET_NAME)"
SF_ARM64_ASSET_SHA256="$(pin SF_ARM64_ASSET_SHA256)"
SF_ARM64_SO_SHA256="$(pin SF_ARM64_SO_SHA256)"

rm -rf "$WORK"; mkdir -p "$WORK"
echo "### Stockfish $SF_TAG" >> "$SUMMARY"
echo "| item | sha256 / commit |" >> "$SUMMARY"
echo "| --- | --- |" >> "$SUMMARY"

SRC="$WORK/src-checkout"
checkout_source() {
  [ -d "$SRC/.git" ] && return 0
  git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$SF_TAG" \
    https://github.com/official-stockfish/Stockfish.git "$SRC"
  check "SF_COMMIT ($SF_TAG)" "$SF_COMMIT" "$(git -C "$SRC" rev-parse HEAD)"
}

ndk_bin() {
  local ndk="${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-}}"
  [ -n "$ndk" ] && [ -d "$ndk" ] || { echo "::error::ANDROID_NDK_HOME not set / missing" >&2; exit 1; }
  echo "$ndk/toolchains/llvm/prebuilt/linux-x86_64/bin"
}

build_from_source() { # build_from_source ABI -> path of built binary on stdout (last line)
  local abi="$1" archs
  checkout_source
  case "$abi" in
    arm64-v8a) archs="armv8" ;;
    x86_64)    archs="x86-64-sse41-popcnt x86-64" ;;   # emulator CPU exposes SSE4.1/POPCNT on GitHub runners
    *) echo "::error::unsupported ABI $abi" >&2; exit 1 ;;
  esac
  local bin; bin="$(ndk_bin)"
  for a in $archs; do
    echo "Building Stockfish $SF_TAG for $abi (ARCH=$a, COMP=ndk)" >&2
    if (cd "$SRC/src" && make clean >/dev/null 2>&1 || true
        cd "$SRC/src" && PATH="$bin:$PATH" make -j"$(nproc)" build ARCH="$a" COMP=ndk >&2); then
      echo "$SRC/src/stockfish"; return 0
    fi
    echo "::warning::ARCH=$a failed for $abi, trying next" >&2
  done
  echo "::error::could not build Stockfish for $abi" >&2; exit 1
}

install_so() { # install_so ABI SOURCE_BINARY
  mkdir -p "$JNI/$1"
  cp "$2" "$JNI/$1/libstockfish.so"
  chmod 0755 "$JNI/$1/libstockfish.so"
  file "$JNI/$1/libstockfish.so" || true
}

fetch_arm64() {
  local list asset digest
  list="$(gh release view "$SF_TAG" -R official-stockfish/Stockfish --json assets \
          -q '.assets[] | [.name, (.digest // "")] | @tsv')"
  echo "Release assets for $SF_TAG:"; echo "$list"
  # Exact-name selection (build guide H-6): the old armv8/dotprod name patterns never matched.
  asset="$(echo "$list" | awk -F'\t' -v a="$SF_ARM64_ASSET_NAME" '$1==a {print $1; exit}')"
  if [ -z "$asset" ]; then
    if [ "$STRICT" = "1" ]; then
      echo "::error::Release $SF_TAG has no asset named '$SF_ARM64_ASSET_NAME' (SF_ARM64_ASSET_NAME in docs/VERSIONS.md). Assets found: $(echo "$list" | cut -f1 | tr '\n' ' ')" >&2
      exit 1
    fi
    echo "::warning::asset '$SF_ARM64_ASSET_NAME' not found in $SF_TAG; building arm64-v8a from source with the NDK instead (unpinned binary; fix SF_ARM64_ASSET_NAME)"
    local built; built="$(build_from_source arm64-v8a | tail -n1)"
    check "libstockfish.so arm64-v8a (source build)" "$SF_ARM64_SO_SHA256" "$(sha "$built")"
    install_so arm64-v8a "$built"; return
  fi
  digest="$(echo "$list" | awk -F'\t' -v a="$asset" '$1==a {print $2}')"
  mkdir -p "$WORK/asset" "$WORK/extract"
  gh release download "$SF_TAG" -R official-stockfish/Stockfish -p "$asset" -D "$WORK/asset"
  local f="$WORK/asset/$asset" actual; actual="$(sha "$f")"
  if [ -n "$digest" ] && [ "${digest#sha256:}" != "$actual" ]; then
    echo "::error::$asset does not match GitHub's published digest ($digest)"; exit 1
  fi
  check "release asset $asset" "$SF_ARM64_ASSET_SHA256" "$actual"
  case "$asset" in
    *.tar)            tar -xf "$f" -C "$WORK/extract" ;;
    *.tar.gz|*.tgz)   tar -xzf "$f" -C "$WORK/extract" ;;
    *.zip)            unzip -q "$f" -d "$WORK/extract" ;;
    *)                cp "$f" "$WORK/extract/stockfish" ;;
  esac
  # The executable is the largest ELF file in the archive.
  local exe; exe="$(find "$WORK/extract" -type f -exec sh -c 'head -c4 "$1" | grep -q "ELF" && echo "$(stat -c %s "$1") $1"' _ {} \; \
                    | sort -nr | head -n1 | cut -d' ' -f2-)"
  [ -n "$exe" ] || { echo "::error::no ELF executable found in $asset"; exit 1; }
  check "libstockfish.so arm64-v8a" "$SF_ARM64_SO_SHA256" "$(sha "$exe")"
  install_so arm64-v8a "$exe"
}

for abi in $ABIS; do
  case "$abi" in
    arm64-v8a) fetch_arm64 ;;
    x86_64)
      built="$(build_from_source x86_64 | tail -n1)"
      # Source build: the pinned input is SF_COMMIT (checked above); the binary hash is recorded, not enforced.
      echo "| libstockfish.so x86_64 (built, emulator only) | \`$(sha "$built")\` |" >> "$SUMMARY"
      install_so x86_64 "$built" ;;
    *) echo "::error::unknown ABI $abi"; exit 1 ;;
  esac
done

echo "Installed:"; find "$JNI" -name 'libstockfish.so' -exec ls -l {} \;
