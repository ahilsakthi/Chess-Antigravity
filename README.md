# Grandmaster Forge

A private chess-training app that runs **entirely on one player's Android phone**: no server, no running
costs. He plays the computer under tournament rules (clock always on, no take-backs, no hints); every bad move is
explained with engine facts and fixed templates (no AI-written text) and comes back later as a practice puzzle.
Also: opening drills, middlegame and visualisation training, puzzles and Woodpecker sets, endgames, stamina labs,
free Lichess features (game import, opening statistics, cloud eval, tablebase, studies, bot sparring) and backup/restore.

- Spec (single source of truth): [`docs/BRD.md`](docs/BRD.md) (v4.2) · build instructions and open work: [`docs/CLAUDE_CODE_BUILD_GUIDE.md`](docs/CLAUDE_CODE_BUILD_GUIDE.md) · contributor rules: [`AGENTS.md`](AGENTS.md)

## Install on a phone (sideload)

The app is not in the Play Store. Download the `-arm64-v8a.apk` from the
[Releases page](https://github.com/ahilsakthi/grandmaster-forge/releases) and follow
[`docs/SIDELOAD.md`](docs/SIDELOAD.md). Android 10 or newer, 64-bit (arm64), about 4 GB RAM.

## Before you trust a release: the 15-minute phone test

Run [`docs/SMOKE_TEST.md`](docs/SMOKE_TEST.md) on a real phone. Any "No" blocks the release.

## Build from source

Needs Node 22; the Android build additionally needs JDK 21, the Android SDK (platform 36) and NDK 27.3.13750724
(CI does all of this for you in `.github/workflows/`).

```bash
npm ci
npm run lint:forbidden   # invariant guard (must print OK)
npm run typecheck
npx vitest run           # unit + integration tests
npx vite build           # web bundle -> dist/

# Android (APKs are built and tested on GitHub Actions; see docs/VERSIONS.md for every pinned version)
npx cap sync android
bash android/scripts/fetch_stockfish.sh      # native Stockfish (hashes pinned in docs/VERSIONS.md)
(cd android && ./gradlew assembleDebug)
```

Releases: tag `vMAJOR.MINOR.PATCH` (for example `v1.0.0`); `.github/workflows/release.yml` builds the signed APK.
The Android `versionCode` is derived from the tag (`MAJOR*1000000 + MINOR*1000 + PATCH`). Signing secrets and the
pinned Stockfish hashes are described in [`docs/VERSIONS.md`](docs/VERSIONS.md).

## Licence

GPL-3.0-or-later (see [`LICENSE`](LICENSE)); it includes Stockfish, chessground and chessops, which are GPLv3.
Third-party notices: [`docs/NOTICES.md`](docs/NOTICES.md) and [`LICENSES/`](LICENSES/).
