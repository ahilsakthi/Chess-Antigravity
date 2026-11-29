# Grandmaster Forge — Complete Build Instructions for Claude Code

**Purpose:** Everything Claude Code needs to finish, verify and release the Grandmaster Forge Android chess-training app. It covers what has been built, the rules that cannot be broken, how to run everything, the prioritised list of remaining work (from the independent audits), and the exact multi-agent build and audit process used so far.

**Repository:** https://github.com/ahilsakthi/grandmaster-forge (public; GitHub displays it as "Grandmaster-forge"). Default branch `main`.
**Spec (single source of truth):** `docs/BRD.md` (v4.2). If this guide and the BRD disagree, the BRD wins, except where Section 3 below records a later sponsor decision.
**Sponsor:** Ahil (non-developer; explain things in plain language, ask questions one at a time).
**Prepared:** 29 Nov 2026, at the end of the first build + audit round.

---

## 0. How to use this file (start here, Claude Code)

1. Clone the repo and read, in this order: this file → `AGENTS.md` → `docs/BRD.md` Section 0 (invariants) and Decision Log → the file(s) relevant to your task.
2. Run the baseline checks in Section 5. Everything except the content-verification CI step should be green before you change anything.
3. Work through **Section 7 (Remaining work)** in priority order. Use the multi-agent process in Section 9 for large batches; keep agents in separate folders.
4. After every batch: run all checks, commit, push, and watch CI.
5. **A fresh, independent audit is mandatory after development** (Section 10). Fix what it finds, then re-audit until it is clean.
6. Before release, complete Section 8 (release checklist) and give Ahil the 15-minute phone smoke test (`docs/SMOKE_TEST.md`).

---

## 1. What the product is (plain English)

A private chess training app that runs **entirely on one player's Android phone**. There is no server and no monthly cost. The player is an adult rated about **1608 Lichess Rapid** who is preparing for national-level tournaments. His weak areas are **openings** and the **middlegame**.

He plays the computer under tournament rules: clock always on, no take-backs, no hints. Every bad move is explained in plain language using **engine analysis plus fixed templates only (no AI-written text)**, and comes back later as a practice puzzle until he solves it cleanly 3 times in a row.

The app includes:
- opponent levels from human-like up to unbeatable, plus special modes (trap-setter, slow squeeze, start-from-a-bad-position)
- opening drills across several opening sets
- middlegame and visualisation training
- puzzles, including Woodpecker sets
- endgames
- tournament stamina labs
- free Lichess features: game import, opening statistics, cloud eval, tablebase, studies and bot sparring
- backup and restore

---

## 2. Current state (as of 29 Nov 2026)

| Area | Status |
| --- | --- |
| Code | ~160 source files across engine, data, coach, training, Lichess, UI, Android, tools, content |
| Unit/integration tests | **839 passing** (79 files, vitest), 0 skipped |
| Typecheck / guard / web build | Clean / `check_forbidden` OK / `vite build` OK |
| GitHub CI — emulator job | **Green**: APK builds; 11 instrumented tests pass on Android 10 (API 29) and Android 16 (API 36) emulators. The x86_64 Stockfish 19 build is compiled from source with the NDK. |
| GitHub CI — build job | Red only on the depth-24 content-verification step. Results flip-flop for borderline items; the last failure (`structure-iqp`) was fixed in commit `91fe5f0`. The step needs to be made deterministic (see C-2). |
| Content | 119 verified starter items: 12 pawn-structure playbooks, 12 opening briefings, 31 endgame lessons, 64 middlegame exercises. All 31 endgames were confirmed against the Lichess tablebase in CI, but those results are **not yet packaged into the app** (see H-4). |
| Independent audit | 3 of 4 auditors completed (invariants/security, coverage/tests, Android/CI). **The chess-logic correctness audit was stopped before it reported. It must be re-run** (Section 10). |
| Release | Not yet released. Signing secrets not yet added; `docs/VERSIONS.md` hashes not yet filled. |

---

## 3. Non-negotiable rules

### 3.1 BRD invariants (Section 0 of docs/BRD.md)
1. **Zero cost, on device.** Android app only. No backend server, no paid service/SDK/API key with billing. Storage is SQLite on the phone, and the engines run on the phone. The only network calls allowed are:
   - documented free Lichess endpoints
   - the project's own GitHub Releases (optional puzzle packs)
   - the user-chosen backup location
2. **Zero takeback.** No undo/takeback/move reversal in any live game (coaching, tournament modes, endgame practice, rated drills) at any layer: UI, service, DB, backup/restore, import, delete-all.
   - Every move is committed to SQLite **before** the engine reply is requested.
   - Clocks **freeze** when the app leaves the foreground (D-17), and each pause is logged.
   - Post-game review allows free navigation.
3. **No LLM / generative AI anywhere.** Coaching text = engine facts + deterministic templates + a SAN legality whitelist.
4. **Lichess hosts and token.** Explorer goes to `explorer.lichess.org` **with an OAuth token** (required since March 2026); core API to `lichess.org`; tablebase to `tablebase.lichess.ovh`. The token lives only in Android Keystore-backed storage, never in SQLite, logs, backups, URLs or WebView storage. Use native HTTP.
5. **Live-game separation (fair play).** No engine output for any position from a live game against a human, and no free-FEN analysis box. The bot bridge may only play Lichess BOT accounts, and must never upgrade the player's account to BOT.
   - Implementation (audit round 3): before any engine output (`analysePosition`, tablebase, Novelty Lab, benchmark, review autopsies) `realServices.assertNoLiveGame` checks (a) the in-app active game, (b) the Lichess bot game and the **persisted bot-game audit row** (`LICHESS_BOT_GAME` written *before* the challenge request, lock held until a `LICHESS_BOT_GAME_ENDED` row exists, even if the stream cannot be reopened), and (c) when signed in and online, `GET /api/account/playing` through the Lichess queue: any game in progress on the account locks analysis (fail closed if Lichess cannot be asked while online; a clear answer is reused for 10 s).
   - **Residual risk (accepted, documented):** offline, or signed out, the app cannot know whether a game is running elsewhere on the account (Lichess app, website). Fair play then rests on the player. A stuck lock is lifted only when `/api/account/playing` says no game is running, or when the player confirms "my game is over" in Settings (never while Lichess reports a game).
6. **Offline first.** Play, drills, review, SRS, Woodpecker, journal, coaching, endgame curriculum and War Room must all work in airplane mode.
7. **Build incrementally against gates.** Follow the milestones and verification gates in BRD §10.
8. **Licensing.** Stockfish, Lc0, chessground and chessops are GPLv3, so the repo is GPLv3. Ship licence notices and a source link in the app.

### 3.2 Sponsor decisions (Decision Log D-01…D-20, summarised)
| ID | Decision |
| --- | --- |
| D-01 | Player: Lichess Rapid 1608 (self-reported), adult |
| D-02 | Coaching = deterministic templates only, no LLM anywhere |
| D-03 | Mistake drill retires after **3 consecutive clean solves** |
| D-04 | Woodpecker sets **300–800 puzzles**, immutable after Cycle 1 starts |
| D-05 | Engines: 4-step ladder (Sparring human-like → Club+ → Master → Hard/Apex) + specialist modes (Boa, Practical Nightmare, Asymmetric Torture) |
| D-06 | KPIs are baseline-first: 30-day baseline, then recalibrated targets |
| D-07 | **No** viewer/sponsor/coach feature |
| D-08 | All 4 opening arsenal types per colour from day one |
| D-09 | Everything in scope, 8 milestones |
| D-10 | Markdown spec for coding agents + plain-English summary |
| D-11 | Lichess Explorer requires an OAuth token |
| D-12 | **Zero cost spend** |
| D-13 | **On-device Android app**, no server |
| D-14 | Free APK sideload, no Play Store, no iPhone |
| D-15 | Inaccuracies, Mistakes and Blunders (ΔW ≥ 7%) all go into the Mistake Journal |
| D-16 | No lessons/courses (practice only) |
| D-17 | Clock **freezes** on interruptions; game resumes exactly |
| D-18 | **Claude builds the app and writes all content**; build-time engine verification replaces human sign-off; in-app "Report this explanation" button |
| D-19 | Any recent Android: Android 10+/API 29, arm64, ≥4 GB RAM, ≥1.5 GB free (proposed definition). Human-like Sparring and Lc0 Boa are switched on per phone by the benchmark |
| D-20 | Build host = public GitHub repo + free GitHub Actions; Claude Code (the sponsor's existing subscription) writes the code |

### 3.3 Working rules with Ahil (his standing preferences)
- **Zero Assumption:** never guess when something is ambiguous. Stop and ask Ahil, **one question at a time**, in plain language.
- **Audit transparency:** when reporting an audit, show the checklist given to the auditor alongside its verdict.
- **Honesty about limits:** say clearly what was and wasn't verified (e.g., "compiled only in CI", "not tested on a real phone").
- **Hard sign-off:** don't release without Ahil's explicit yes after the smoke test.
- Commit or push only when asked or as part of an agreed build round. End commit messages with the attribution lines your environment requires.

---

## 4. Architecture

```text
Android phone (everything runs here)
  WebView UI (React 19 + @lichess-org/chessground)
    → AppServices (app/src/ui/services.ts)
       native mode: app/src/integration/realServices.ts + realTraining.ts + nativeBootstrap.ts
       browser/dev mode: app/src/ui/demoServices.ts
  Domain/services (TypeScript): gameService, coachService, trainingServices, analysisPipeline,
       orchestrator, engineBridge, complexityIndex, drawRules, srsScheduler, woodpecker, journal,
       calibration, planGenerator, readinessEngine, dossier, middlegame, endgames, openingsLab
  SQLite (@capacitor-community/sqlite) — schema app/src/data/migrations/001_initial.sql + 002-005 guards (user_version 5; 005 forbids deleting a locked Woodpecker set row by row)
  Kotlin plugins: StockfishPlugin (libstockfish.so via ProcessBuilder), Lc0Plugin (unavailable until bundled),
       SecureStorePlugin (Keystore AES-GCM), AnalysisService (foreground), LichessSyncWorker (WorkManager),
       KeepAwakePlugin, BackupFilePlugin
  Lichess client: single global queue (one request at a time, 429 → 60 s pause), OAuth PKCE, explorer,
       cloud eval, tablebase, games sync, studies, bot bridge, PGN export
```

**Stack (pinned in package.json):** Node 22, TypeScript 5.9.3, Vite 6.4.6, Vitest 3.2.7, React 19.3.1, Capacitor 8.6.2 (+ app 8.1.2, network 8.0.1, local-notifications 8.3.1), @capacitor-community/sqlite 8.1.1, @lichess-org/chessground 10.5.0, chessops 0.15.1, ts-fsrs 6.0.0, zustand 5.1.0, sql.js 1.17.0, stockfish (npm) 19.0.1 for tests/tools only. Android: minSdk 29, target 36, ABI splits arm64-v8a + x86_64, `useLegacyPackaging` so the engine binary is extracted and executable.

**Key shared contracts (do not redefine):** `app/src/shared/types.ts`, `app/src/shared/platform.ts` (Db, HttpClient, SecretStore, TimeSource, NdjsonStreamClient…), `app/src/shared/ports.ts` (EvaluateDrawState, EngineMoveProvider, AnalysisProvider, CoachPort, ExplorerPort, TablebasePort, Lc0Port).

**Eval convention:** `game_moves.eval_before_cp/eval_after_cp` = centipawns from the **mover's** perspective. `games.eval_at_move_15` = pawns from the **player's** perspective (null if the game ended earlier). PGN `[%eval]` = White's perspective.

**Folder ownership** (for parallel agents) is in `AGENTS.md`. Shared root files are owned by the integrator.

---

## 5. Setup and commands

```bash
git clone https://github.com/ahilsakthi/grandmaster-forge && cd grandmaster-forge
npm ci
node tools/check_forbidden.mjs          # invariant guard (must print OK)
npx tsc -p tsconfig.json --noEmit       # typecheck
npx vitest run                          # all tests (~60 s)
npx vite build                          # web bundle → dist/
# Content tools (Node 22 strip-types):
node --experimental-strip-types tools/verify_content.ts --depth 18 --jobs 2 --offline   # local quick check
node --experimental-strip-types tools/verify_content.ts --depth 24 --require-tablebase   # CI-strength
node --experimental-strip-types tools/verify_endgames.ts --require-tablebase            # needs internet
node --experimental-strip-types tools/build_content.ts --strict                         # → app/src/generated/content.json
node --experimental-strip-types tools/build_puzzle_pack.ts --input <lichess_db_puzzle.csv.zst> --min-rating 1000 --max-rating 2400
node --experimental-strip-types tools/build_openings.ts --input <chess-openings checkout>
# Android (needs Android SDK/NDK; runs in CI):
npx cap sync android && (cd android && ./gradlew assembleDebug)
```

**CI workflows** (`.github/workflows/`):
- `build.yml` (every push / PR): invariant guard, typecheck, vitest, vite build, cap sync, Stockfish fetch/build, `assembleDebug`, an **unsigned `assembleRelease`** (R8 + lint-vital checks; no secrets needed because the signing config only applies when `GMF_KEYSTORE_PATH` is set), upload of the debug APKs.
- `content-verify.yml` (only when `content/**`, `tools/**` or the engine/shared code change, or by hand): tool unit tests, depth-24 curated-content verification with the tablebase required (Threads=1, `ucinewgame` per search, cached by content hash, `GF_ENGINE_TIMEOUT_MS=900000`), endgame tablebase probe, `build_content --strict` dry run, report upload. Read-only token; workflow inputs reach the shell only through environment variables.
- `emulator.yml`: API 29 + 36 instrumented tests.
- `puzzle-pin.yml` (by hand, read-only): downloads the pinned Lichess puzzle dump and prints its SHA-256 and row count so the sponsor can fill `tools/puzzle_pack.pin.json`.
- `release.yml` (on a `vMAJOR.MINOR.PATCH` tag): fails fast, in this order, if the tagged commit is not on `main`, the versionCode cannot be derived, any Stockfish pin (`docs/VERSIONS.md`) or the puzzle-dump pin is missing or not well-formed hex, or a signing secret is absent. Then invariant guard, typecheck + tests, depth-24 content verification, tablebase probe, `build_content --strict`, the pinned puzzle pack (bundled) and the larger optional pack, web build, Stockfish fetch/verify with strict SHA-256 pins, signed `assembleRelease`, signature/fingerprint check, and a separate `contents: write` publish job. **Sponsor action still open:** create a protected `release` environment with required reviewers in the repository settings (then add `environment: release` to the build job); it is deliberately not referenced yet. Actions are pinned by version tag, not by commit SHA (no network access to resolve SHAs when this was written).

**Required GitHub secrets for release:** `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`. The keytool command is in `docs/VERSIONS.md`. Ahil must keep a backup copy of the keystore (losing it means updates require uninstall, which wipes data unless backed up).

**Sandbox note:** some cloud sandboxes cannot reach Google Maven, Gradle, the Android SDK, lichess.org or database.lichess.org. In that case, write code locally and let GitHub Actions compile and run Android, tablebase, puzzle-pack and opening builds.

---

## 6. Open decision for Ahil (ask before changing)

**Position Complexity Index gate (BRD M1).** The BRD requires PCI > 70 on sharp tactical positions. With the BRD's exact formula and weights, the sharpest test positions reach about **60–61**; quiet positions score about **4**. The test currently asserts quiet < 25, sharp > quiet + 30 and sharp ≥ 45, which is a weaker gate than the BRD.

Ask Ahil one question, in plain words. Options:
- (a) accept ~60 as the "sharp" threshold, and record the change in the BRD;
- (b) re-tune the formula, and record it in the BRD.

Do not change silently.

---

## 7. Remaining work — prioritised (from the independent audits of 22–23 Nov 2026)

Each item has an ID, the problem, where it is, and the fix. Do CRITICAL → HIGH → MEDIUM → LOW. Add or extend tests for every fix.

### CRITICAL
- **C-1 Backup / self-report / report-sharing exports do nothing on the phone.**
  - Where: `app/src/ui/hooks.ts:98-107` (`saveFile` uses a blob download link, which Android WebView ignores); callers in `SettingsScreen.tsx:63,76` and `WarRoomScreen.tsx:19`. The UI still says "Backup ready".
  - Fix: route all three through the native `app/src/platform/backupShare.ts:exportFile` (BackupFilePlugin), show success only from its result, and keep restore via `pickFile`.
- **C-2 Content verification in CI is non-deterministic and slow** (~15 min; borderline items flip near the 3% near-equal threshold).
  - Fix:
    - Threads=1, fixed Hash, `ucinewgame` per item.
    - A small tolerance band: re-verify at higher depth when ΔW is within ±0.5% of 3%.
    - Cache results keyed by content hash + Stockfish commit.
    - Move the check to a path-filtered workflow (runs only when `content/**` or `tools/**` change).
    - The only-move item `om-guard-g2` has a self-contradiction ("rank 1" yet "not PV1"); fix the item or the check.
- **C-3 No puzzles on the phone** (FR-TAC-01). The pack is built in `release.yml` but only attached to the release. Nothing imports it into the app, which breaks the puzzle ladder, warm-up, Woodpecker and the calibration puzzle test.
  - Fix: bundle a rating-sliced pack (pinned Lichess dump + SHA-256) as an app asset and import it on first run.
  - Optional extra: in-app download of larger packs from GitHub Releases.
- **C-4 Bot sparring cannot run on the device** (FR-LICH-09): no native NDJSON streaming client.
  - Fix: a `LichessStreamPlugin` in Kotlin:
    - `open({gameId})` returns a stream id; host fixed to lichess.org; only `/api/board/game/stream/{id}` and `/api/stream/event` allowed.
    - Token read natively from SecureStore, so it never crosses the bridge.
    - `HttpURLConnection` with a 30 s read timeout and one thread per stream.
    - Events `line` and `end`; `close(id)`; reconnect with backoff and resync from `gameFull`; close all streams on destroy.
  - TS adapter implements `NdjsonStreamClient`; inject it in `nativeBootstrap.ts`.
  - Persist the bot game in SQLite, and keep analysis locked until `/api/account/playing` confirms it ended. Size: ~250 lines Kotlin + 60 lines TS.

### HIGH
- **H-1 Zero-takeback DB gaps** (`app/src/data/migrations/001_initial.sql:130,172-177`). An active game can currently be:
  - rewritten via `UPDATE game_moves SET game_id`
  - changed by editing `games.current_fen` or the clock columns directly (and `commitMove` trusts `current_fen`)
  - reopened COMPLETED→ACTIVE
  - aborted ACTIVE→ABORTED_SYSTEM and then deleted

  Fix (new migration `002_*.sql` with user_version 2):
  - guard every `game_moves` column
  - require `current_fen` = last move's `fen_after`
  - change clocks only through the move/pause flow
  - allow only ACTIVE→COMPLETED
- **H-2 Restore can act as a takeback.** `backup.ts:207` and `realServices.ts:661` restore without checking the manifest checksum.
  - Fix: reject backups containing ACTIVE games, verify the checksum, and re-check FEN/move consistency on restore.
- **H-3 Lichess token can appear in logcat on debug builds** (Capacitor default logging). Fix: `loggingBehavior: 'none'` in `capacitor.config.ts`.
- **H-4 Tablebase results not shipped.** `release.yml:79` runs `verify_endgames` but never re-runs `build_content`, so 0 tablebase rows ship.
  - Fix: run `build_content --strict` after it and fail on any PENDING.
  - Also commit `content/endgames/tablebase_results.json` from a CI run, so offline Syzygy Torture has real data.
- **H-5 Notification permission never requested.** `ensureNotificationPermission` (`app/src/platform/analysisService.ts:53`) has no caller. The cancel and timeout listeners aren't wired (`realServices.ts:172-176`).
  - Fix: request before `notifier.start`, and wire cancel/timeout to abort the job.
- **H-6 Release workflow will fail.** `docs/VERSIONS.md:14-16` hashes are still "TO FILL IN" while release uses STRICT=1.
  - Values seen in CI: `SF_COMMIT edb0d9db6731…`, arm64 asset sha `ebb24051aa4a…`, other sha `ffd8fc2004d3…`. Copy the full values from the CI log.
  - Pin the arm64 asset name explicitly (`stockfish-android-arm64-universal.tar.gz`); the pattern at `android/scripts/fetch_stockfish.sh:105` never matches.
- **H-7 Release token exposure.** `release.yml:135` grants `contents: write` to the whole job.
  - Fix: `persist-credentials: false`; split into a read-only build job and a write-only publish job; pin actions by commit SHA.
- **H-8 GM Solitaire has no content** (FR-MID-02: 0 `GM_SOLITAIRE` exercises).
  - Fix: author annotated model games. Use public-domain games only if every move is verifiable against a source (set `needs_source_check: true` and cross-check in CI); otherwise use engine/self-play games, not attributed to real players. Gate the release on count > 0.
- **H-9 Fatigue / Swindle / Conversion are plain games** (`PlayScreen.tsx:73,89-91`).
  - Fix: eval-banded start positions (Swindle −3.0 to −5.5, Conversion +1.3 to +2.2), and launch the 20-minute Only-Move sprint right after the Fatigue game.
  - Replace the hard-coded Torture "demo default" start position (`PlayScreen.tsx:20`) with generated or curated positions.
- **H-10 Reminders not implemented** (FR-PLAN-03 tournament reminders, FR-DATA-02 weekly backup reminder). `@capacitor/local-notifications` is installed but never imported.
  - Fix: schedule both. Remove `SCHEDULE_EXACT_ALARM` if exact alarms aren't needed.
- **H-11 Monthly re-calibration and Day-30 KPI recalibration never run** (`trainingServices.ts:98,113`).
  - Fix: trigger them on app start when due, and show proposals in War Room for acceptance.

### MEDIUM
- **M-1 Coaching whitelist bypass** (`app/src/domain/coachTemplates.ts:80`; build-time template validation uses the same regex). These pass today: `g1f3`, `e7e8q`, `nf3`, `qxh7`, `o-o-o`, `♘xf3`, `N×f7`, `e8=n`.
  - Fix: reject any token chessops can parse as SAN or UCI (after normalising case and figurines) unless whitelisted.
- **M-2 Free FEN analysis box in Review** (`ReviewLayer.tsx:95`, `realServices.ts:475`) violates Invariant 5.
  - Fix: only analyse positions derived from the reviewed game.
  - Also refuse OTB/PGN imports with `Result "*"` (`gamesSync.ts:275`).
- **M-3 Bot-game lock lifts early.** A stream drop or app restart unlocks analysis (`botBridge.ts:154,194`). Fixed together with C-4 (persist the game; confirm it ended).
- **M-4 Licensing missing:** no `LICENSE` and `LICENSES/` is empty.
  - Fix: add GPLv3 `LICENSE`; add notices for Stockfish (+ NNUE net), chessground, chessops, ts-fsrs, sql.js, Capacitor, SQLCipher, AndroidX/WorkManager and Cordova parts; show them in About with the source link.
- **M-5 Guard is easy to defeat** (`tools/check_forbidden.mjs` missed 10 of 13 planted cases).
  - Fix:
    - an AST-based check (TypeScript compiler API)
    - a broader takeback denylist across all `app/src` (retract, popLastMove, rewind, computed names)
    - a dynamic-import check
    - exact URL-prefix allowlist, including concatenated, template and protocol-relative URLs
    - scan `.github`, `*.gradle`, `generated/` and the lockfile
    - add `@xenova/transformers` and similar to the AI denylist
- **M-6 Delete-all is an escape hatch from a live game** (`backup.ts:232`). Fix: require resigning first (records the loss).
- **M-7 Novelty Lab limits** (`openingsLab.ts:196,233`).
  - It is capped at 40 lookups, so depth 14 is never reached; it blocks the UI; its ±0.20 check is one-sided.
  - Fix: paginate, run it in the background service, and check both sides of the band.
- **M-8 Missing app paths:**
  - OTB PGN import (FR-LICH-05): no AppServices method, no UI, no share-to-app intent.
  - PGN/study export (FR-LICH-10) isn't exposed.
  - Trap alerts (FR-OPEN-07) are missing entirely.
  - Fix: add the methods, screens and an Android SEND intent-filter.
- **M-9 Partial requirements:**
  - Opening-to-Middlegame Bridge has no 15-move cap (FR-OPEN-10).
  - Structure playbooks are sorted by title, not by frequency in his repertoire (FR-MID-01).
  - No line→model-game links (FR-OPEN-03); depends on H-8.
- **M-10 Android robustness:**
  - SecureStore: catch IOException/ProviderException, and delete the token only on `AEADBadTag`, `KeyPermanentlyInvalidated` or `UnrecoverableKey` (`SecureStore.kt:76-93`).
  - Engine lifecycle:
    - one engine owned by the process, not killed on Activity destroy while analysis runs (`StockfishPlugin.kt:81`)
    - restart off the main thread (`EngineController.kt:259-261`)
    - shut the executor down (`UciProcessHost.kt:40`)
    - `@Volatile` host (`EngineController.kt:176`)
  - Sync worker:
    - re-check foreground state during the download (`LichessSyncWorker.kt:44`)
    - monotonic cursor (`:123`)
    - clean up `.part` files
    - page `readStaged` instead of one 25 MB string (`LichessSyncPlugin.kt:330`)
  - Consider the `specialUse` foreground-service type instead of `dataSync` for CPU analysis.
- **M-11 Test quality:**
  - UI tests run on demo services; add UI tests on `createRealServices` with sql.js + the Node engine.
  - `fullFlow.test.ts:159` asserts a constant (`NOT_IMPLEMENTED_METHODS=[]`), and around line 168 asserts the FR-END-01 failure as expected. Remove both, and assert tablebase rows > 0 in release builds.
  - The coach pipeline test runs at depth 12 (BRD ≥ 20).
  - The M1 instrumented tests check bestmove format, not legality, and check `UCI_Elo` is accepted, not honoured; the WASM fallback isn't instrumented.

### LOW
- **L-1** Killing the app refunds up to one 5 s heartbeat (`gameService.ts:496-505`). Charge the interval on recovery, or checkpoint more often.
- **L-2** `LiveGame.tsx:40` ignores the keep-awake setting and the native KeepAwake plugin.
- **L-3** `main.tsx:15` lets an injected `__GF_SERVICES__` override the real services in native builds. Ignore it when `Capacitor.isNativePlatform()` is true.
- **L-4** Delete-all doesn't clear the `localStorage` key `gf.seenTerms` (`ui/stores.ts:22`).
- **L-5** Committed `android/app/src/main/assets/capacitor.plugins.json` is stale (CI's `cap sync` regenerates it). Commit the regenerated file.
- **L-6** Docs:
  - Button labels in `SIDELOAD.md` don't match the app ("Export backup…" / "Restore from file").
  - Add a README with build, sideload and smoke-test links.
  - The smoke test should cover uninstall → reinstall → restore, and "delete all removes the Lichess sign-in".
  - `versionCode` = `run_number` resets if the workflow is renamed; derive it from the tag.
  - Check the signing-certificate fingerprint in release.
- **L-7** CI hygiene: Node 20 deprecation warnings (cache, upload-artifact and emulator-runner actions); Gradle 9 deprecations; pin action SHAs.
- **L-8** `tablebase_results.json` notes reuse the first position's error URL.
- **L-9** APK size: the arm64 engine is about 100 MB (stripped, NNUE embedded); install size is about 200 MB, within D-19. Keep it unless Ahil asks; a small-net build saves about 95 MB but costs strength.

### Lichess endpoints to verify against https://lichess.org/api (written from memory)
- **Studies:**
  - `GET /api/study/{id}.pgn`
  - `POST /api/study/{id}/import-pgn` (form fields; response `{chapters:[{id,name}]}`)
  - `DELETE /api/study/{id}/{chapterId}`
- **Board API:**
  - `POST /api/challenge/{user}` (`clock.limit`/`clock.increment`; response `{id}` vs `{challenge:{id}}`)
  - stream event shapes (`gameFull` with `white.title`, `gameState`)
  - `/move/{uci}`, `/resign`, `/abort`
- **Cloud eval:** `cp`/`mate` are White's perspective; the code negates them when Black is to move.
- **Tablebase:** category names (`syzygy-*`, `maybe-*`).
- **Explorer `player` DB:** assumed to stream NDJSON, with the last line as the final result.
- **Games export:** `clocks[]` in centiseconds; games still in progress are skipped.

---

## 8. Release checklist (M8)

1. All of Section 7 CRITICAL and HIGH done; MEDIUM done or explicitly accepted by Ahil.
2. CI fully green (build + emulator), with content verification at depth 24 + tablebase required, and `build_content --strict` passing with 0 PENDING.
3. `docs/VERSIONS.md` has real SHA-256 values for every pinned binary/asset.
4. Ahil creates the keystore (the command is in `docs/VERSIONS.md`), adds the 4 GitHub secrets, and stores a backup copy of the keystore (e.g., in his Google Drive).
5. Tag a release → `release.yml` builds the signed release APK + puzzle pack and attaches them to a GitHub Release.
6. Ahil installs the release APK (`docs/SIDELOAD.md`) and completes `docs/SMOKE_TEST.md` on his own phone: install, calibration, a game with force-stop and resume, an SRS session, a puzzle, an airplane-mode check, backup → uninstall → reinstall → restore. Any failure blocks the release.
7. Ahil's explicit "yes" before announcing the release as done.

---

## 9. Multi-agent build process used (reuse it)

1. **Integrator first.** Create the scaffold, shared contracts (`types.ts`, `platform.ts`, `ports.ts`), schema, test helpers (`app/tests/shared/testDb.ts` → `freshDb()`; `app/src/engine/nodeEngine.ts` → real Stockfish WASM child process), the invariant guard, and `AGENTS.md` with folder ownership. Commit before launching agents.
2. **Parallel workstream agents**, one per area, each writing only in its own paths: ENGINE, DATA, COACH, TRAINING, LICHESS, UI, ANDROID, CONTENT. Each gets a self-contained brief (Appendix A): setup, BRD sections, contracts, owned paths, deliverables, tests, and a ≤400-word hand-off report.
3. **Integration agent** wires real services, consolidates contracts, adds the analysis pipeline and integration tests (Appendix A.9).
4. **Completion agent** closes the functional gaps found during integration (Appendix A.10).
5. **Independent audit (mandatory)** with fresh, read-only auditors who did not build anything (Section 10, Appendix B).
6. **Fix round** split by area (no overlapping files), then **re-audit** until clean.
7. If an agent stops on a usage limit, resume it with a short message; its work is saved.

---

## 10. Mandatory independent audit

Run all four auditors after each development round. They are **read-only** (scratch files only under /tmp). Each reports a checklist table with verdict + evidence (file:line), then findings ranked CRITICAL/HIGH/MEDIUM/LOW with concrete fixes, and the commands it ran. Show Ahil each auditor's checklist next to its verdict.

| Auditor | Scope | Status after round 1 |
| --- | --- | --- |
| AUDIT-1 | Invariants, security/privacy, zero cost | Completed. Findings folded into Section 7. |
| AUDIT-2 | BRD requirement coverage + test quality | Completed. Findings folded into Section 7. |
| AUDIT-3 | Chess-logic correctness | **Stopped before reporting. Must be run.** |
| AUDIT-4 | Android, CI, release | Completed. Findings folded into Section 7. |

The full auditor briefs are in Appendix B.

---

## Appendix A — Agent briefs used (verbatim, reusable)

All briefs assume the repo at `<REPO>` (originally `/home/claude/grandmaster-forge`). Replace the path if needed.

### A.1 ENGINE — core maths & engines
```text
You are the ENGINE workstream agent building part of "Grandmaster Forge", a zero-cost, on-device Android chess training app (Capacitor + React + TypeScript; native Stockfish on phones, WASM fallback).

SETUP (read first): Repo at <REPO> (git, Node 22, deps installed; `npx vitest run <path>` runs tests; `npx tsc -p tsconfig.json --noEmit` typechecks). Read AGENTS.md (hard rules + directory ownership) and docs/BRD.md sections: §1.4 Pillar 1, §3.1, §3.2, §3.3, §3.8 (benchmark), §3.9, §2.2 engine rows, FR-PLAY-01..05, FR-END-05, FR-TOUR-01. Shared contracts you MUST use and MUST NOT edit: app/src/shared/types.ts, app/src/shared/platform.ts, app/src/shared/ports.ts. Test helpers: app/src/engine/nodeEngine.ts (createNodeEngine(): real Stockfish 19 lite WASM as a child process — always `await e.quit()` in tests), app/src/engine/uciParse.ts. Libraries available: chessops 0.15.1 (use for move gen/FEN/SAN), stockfish npm. No network except npm; do NOT add dependencies (report if essential). Do NOT git commit. Other agents work in parallel in other folders — write ONLY in your owned paths: app/src/engine/** (you may refine nodeEngine.ts/uciParse.ts but keep their exported signatures), app/src/domain/complexityIndex.ts, app/src/domain/drawRules.ts, app/tests/engine/**.

BUILD:
1. app/src/domain/complexityIndex.ts: winProb(cp) per §3.1 (clamp ±1000, mate→±1000); deltaW; classifyMove matching `ClassifyMove` port (ΔW alone decides tier; Blunder also if mateLost or tablebaseWinToLoss); isNearEqual(cp1,cp2) (<3% W); mateToCp; computePci(fen, analysis with multipv≥5 at two depths or a provided shallow/deep pair) implementing §3.2 components exactly (narrowness, tension using chessops: legal checks, captures with SEE ≥0, hanging/pinned high-value pieces; king danger 0-100 normalisation — document your normalisation; volatility) and composite weights; timeFlag(pci, timeSpentMs, kind:'CLASSICAL'|'RAPID'|'OTHER') per §3.2.
2. app/src/domain/drawRules.ts: export `evaluateDrawState: EvaluateDrawState` (port). Repetition by position key (board+side+castling+ep). 50-move claimable (halfmove≥100), 75 automatic (≥150), threefold claimable, fivefold automatic, stalemate, checkmate, insufficient material (FIDE dead-position basics: K v K, K+minor v K, K+B v K+B same colour bishops). Also export helpers positionKey(fen).
3. app/src/engine/engineBridge.ts: class EngineBridge implements AnalysisProvider; constructor({ native?: () => Promise<UciEngine>, wasm: () => Promise<UciEngine> }); prefers native, falls back to WASM on init failure or crash mid-search, re-running the same FEN/limits (never resets game state); serialises searches (one at a time); exposes currentImpl.
4. app/src/engine/wasmEngine.ts: UciEngine over a browser Web Worker (worker factory injected, e.g. `() => new Worker(url)`), UCI via postMessage; reuse parseInfoLine. Unit-test with a fake worker.
5. app/src/engine/orchestrator.ts: class Orchestrator implements EngineMoveProvider. Profiles: LADDER_SPARRING_HUMANLIKE (Lc0Port if provided & enabled else Stockfish UCI_LimitStrength+UCI_Elo≈strengthCap, report impl STOCKFISH_LIMITED), LADDER_CLUB_PLUS (limited, cap well above player: cap param), LADDER_MASTER (unlimited, modest budget), LADDER_HARD_APEX (full budget), BOA (Lc0Port if enabled else Stockfish with positional settings — document what settings exist in SF19; do not invent options), PRACTICAL_NIGHTMARE (§3.3 exactly, with Explorer human-blunder term via optional ExplorerPort from ports.ts, 0 if absent; strength cap support). Draw avoidance per §3.9 (no Contempt option): if a move repeats a position into threefold/claimable draw while engine eval ≥ minEvalCp and an alternative within maxSacrificeCp exists, play the alternative. Non-blocking tablebase: optional TablebasePort with interactive timeout 1.5s via Promise.race — never wait longer. Budgets from DeviceBudgets.perMode (defaults if absent). Note: Stockfish 19 minimum UCI_Elo is 1320 — clamp and document.
6. app/src/engine/benchmark.ts: runBenchmark(engine, opts) → DeviceBudgets: timed fixed search, compute NPS, derive per-mode limits (label all numbers PROPOSED in comments), lc0 switch rule (Lc0 move ≤3000 ms at Sparring setting & memory OK → lc0Enabled) via optional probe callback.
7. Tests in app/tests/engine/: winProb values & tier boundaries (6.9/7.0/12/22), near-equal; PCI on a sharp tactical FEN vs quiet symmetrical opening FEN using the real node engine (BRD expects >70 and <25 — if the spec formula cannot achieve this honestly, DO NOT tweak weights silently: keep spec weights, assert the ordering, and report the actual numbers); draw rules suite (each rule incl. ep/castling key nuances); Nightmare with a stub engine (picks higher-PCI sound move; plays m1 when only one sound move); draw avoidance with stub; bridge failover with stub engines; orchestrator legal moves for each profile with the real node engine at small depth; timeout behaviour of tablebase race.

FINISH: run `npx vitest run app/tests/engine` and `npx tsc -p tsconfig.json --noEmit` (fix errors in your files; report others'). Then reply with a hand-off report (≤400 words): files, public API signatures, test results (counts), FR IDs covered, honest gaps/TODOs, any requested changes to shared files.
```

### A.2 DATA — game service & storage
```text
You are the DATA workstream agent building part of "Grandmaster Forge", a zero-cost, on-device Android chess training app (Capacitor + React + TypeScript, SQLite on the phone).

SETUP (read first): Repo at <REPO> (git, Node 22, deps installed; `npx vitest run <path>`; `npx tsc -p tsconfig.json --noEmit`). Read AGENTS.md (hard rules + ownership) and docs/BRD.md: Section 0 invariants 2 & 4, §4 (schema; the SQL file app/src/data/migrations/001_initial.sql is FIXED — do not change it; report needed changes), §5.1 (gameService, backup), FR-RULE-01..05, D-17 (clock freezes while app is backgrounded, interruptions logged), NFR-INTEGRITY, FR-DATA-01..03, §6.1. Shared contracts you MUST use and MUST NOT edit: app/src/shared/{types,platform,ports}.ts. Existing: app/src/data/sqljsDb.ts (sql.js Db adapter), app/src/data/migrate.ts, app/tests/shared/testDb.ts (freshDb()). chessops 0.15.1 available for legality/SAN/FEN. No network except npm; no new deps (report if essential). Do NOT git commit. Write ONLY in: app/src/data/** (not the migration SQL), app/src/services/gameService.ts, app/src/services/backup.ts, app/tests/data/**. Other agents build drawRules (app/src/domain/drawRules.ts, signature `EvaluateDrawState` in ports.ts), the engine orchestrator (`EngineMoveProvider`), and the coach (`CoachPort`) in parallel — inject them via constructor using the port types; in tests use simple fakes. Do not import their files.

BUILD:
1. app/src/data/capacitorDb.ts: Db adapter over @capacitor-community/sqlite (open connection, `PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL` on open, transactions with nesting, exportBytes via the plugin's export/copy API — check the package's TypeScript types in node_modules for real method names; do not invent). Test with a mocked plugin object.
2. app/src/data/repositories/: thin typed repos for tables you need (games, game_moves, game_interruptions, player_profile, audit_log, kpi etc. as needed). JSON columns parsed/stringified.
3. app/src/services/gameService.ts: class GameService({ db, time: TimeSource, ids: IdSource, drawRules: EvaluateDrawState, engine: EngineMoveProvider, coach?: CoachPort, onGameCompleted?: GameCompletedHook }). Methods per §5.1: createGame (fails if an ACTIVE game exists — DB enforces too), getActiveGame (restore exact FEN & clocks), onAppPause(reason)/onAppResume (freeze/unfreeze side-to-move clock, write game_interruptions; clocks never run while paused), commitMove({gameId, uci, clientMoveId, clientTimeSpentMs}) — validate legality with chessops, deduct clock (from runningSince, not client time; client time only telemetry), add increment, flag-fall → loss on time (unless opponent has insufficient mating material → draw), write the move in a transaction BEFORE requesting the engine reply, idempotent on clientMoveId (return previous result), then get engine reply via EngineMoveProvider and commit it the same way; apply automatic ends via drawRules; COACHING mode with ΔW≥7% (use analysis returned by engine decision or a CoachPort-provided autopsy) returns autopsy; TOURNAMENT_MODES return only reply+clocks (no eval fields at all); ENDGAME immediate feedback. claimDraw (only if claimable), resign, getReview (only COMPLETED, else throw). On completion call onGameCompleted. No undo/takeback/setPosition/delete for active games anywhere (a CI guard greps for them).
4. app/src/services/backup.ts: exportBackup() → { bytes, manifest{schemaVersion, createdAt, tableCounts, sha256} } (the token lives in SecretStore and must never be included — assert no table contains it), restoreBackup(bytes) validating PRAGMA user_version and writing audit_log, deleteAllData(secretStore) wiping tables and removing the Lichess token key ('lichess_token').
5. Tests in app/tests/data/: zero-takeback triggers (delete/rewrite moves, delete active game), one active game, idempotent clientMoveId, illegal move rejected with no state change, clock deduction & increment with fake TimeSource, pause/resume freezes clock and logs interruption, force-"kill" simulation (new GameService on same DB restores exact state), flag fall, tournament mode response has no eval keys, coaching autopsy path with fake coach, draw claim validation, backup round-trip (row counts + sha256 equal), restore rejects wrong schema version, deleteAllData removes token.

FINISH: run `npx vitest run app/tests/data` and typecheck (fix your files; report others'). Reply with hand-off report (≤400 words): files, public API, test counts, FR IDs covered, honest gaps, requested shared-file changes.
```

### A.3 COACH — coaching engine & templates
```text
You are the COACH workstream agent building part of "Grandmaster Forge", a zero-cost, on-device Android chess training app (TypeScript). The coach explains bad moves in plain language for a ~1600-rated adult, using ONLY engine analysis + deterministic templates. NO LLM, no generative AI, no AI libraries — ever.

SETUP (read first): Repo <REPO> (Node 22; `npx vitest run <path>`; `npx tsc -p tsconfig.json --noEmit`). Read AGENTS.md and docs/BRD.md: Section 0 invariant 3, §1.4 Pillar 2 (FR-COACH-01..09), §3.1, §3.4, §3.5, §3.10, schema tables coaching_autopsies & template_events in §4. Shared contracts (use, never edit): app/src/shared/{types,platform,ports}.ts — implement `CoachPort` from ports.ts. Helpers: app/src/engine/nodeEngine.ts (createNodeEngine(), real Stockfish WASM; always quit in tests), app/tests/shared/testDb.ts (freshDb()). chessops 0.15.1 for board logic/SAN. No new deps (write your own tiny {{placeholder}} renderer). No network. Do NOT git commit. Write ONLY in: app/src/domain/featureExtractor.ts, app/src/domain/coachTemplates.ts, app/src/domain/rootCause.ts, app/src/services/coachService.ts, content/templates/**, app/tests/coach/**. The ENGINE agent is writing app/src/domain/complexityIndex.ts in parallel; do NOT import it — implement a local private winProb helper per §3.1 (W(c)=50+50*(2/(1+e^(-0.00368208c))-1), clamp ±1000) and note it for later consolidation.

BUILD:
1. featureExtractor.ts: deterministic detectors with chessops — tactical motifs: HANGING_PIECE, FORK, PIN, SKEWER, DISCOVERED_ATTACK, BACK_RANK_WEAKNESS, OVERLOADED_DEFENDER, MATE_THREAT; positional laws: OUTPOST_GIVEN, ISOLATED_PAWN_CREATED, BACKWARD_PAWN_CREATED, KING_SHELTER_WEAKENED, OPEN_FILE_SURRENDERED, BAD_BISHOP, CASTLING_RIGHTS_LOST, PIECE_UNDEVELOPED. Pure functions on FENs and lines. Document each detector's exact rule.
2. coachService.ts: class CoachService implements CoachPort({ analysis: AnalysisProvider, db?: Db, ids?: IdSource, depth?: number }). Builds CoachingFactSheet per §3.4 step 1-2 (best/second/refutation PVs, near-equal rule, opponent threat via null-move-style check: what would the opponent play if it were their move — implement legally by analysing the position with side to move flipped only when not in check; document), converts UCI lines to SAN with chessops, arrows (red refutation first move, green best move), highlighted squares.
3. coachTemplates.ts: render(factSheet) → RenderedAutopsy. One template per layer keyed by (tier, motif|law, phase) with fallback chain → generic per-layer fallback (logs TEMPLATE_GAP to template_events when db given). Judgment-call variant mandatory when is_near_equal. Post-render legality guardrail: regex-extract SAN tokens and verify each is in the fact sheet whitelist; violation → generic fallback + TEMPLATE_VIOLATION event. Export verifySan(text, whitelist).
4. content/templates/*.json: templates for EVERY motif and law × 4 layers (layer1 tactical refutation, layer2 positional cause, layer3 missed prophylaxis, layer4 superior plan), + judgment-call variants + generic fallbacks. Plain language: short sentences, explain each chess term on first use (e.g. "a fork — one piece attacking two at once"). Placeholders only from fact-sheet fields (e.g. {{played_move_san}}, {{best_move_san}}, {{refutation_line}}). NO concrete chess moves written in templates. Include id, version, source:"Claude original", license:"GPL-3.0-or-later".
5. rootCause.ts: §3.5 backtracker over a game's per-move records (ΔW, PCI, structural flags from featureExtractor) → root-cause links.
6. Tests in app/tests/coach/: verifySan catches an injected illegal/unlisted move; render never outputs a non-whitelisted SAN across all templates with synthetic fact sheets; template coverage test (every motif/law has all 4 layers); 10 hand-chosen blunder positions (construct legal FENs where you are confident of the tactic, e.g. hanging queen, knight fork, back-rank mate) → correct motif detected and full pipeline with real node engine (depth ~12 for speed) yields whitelisted output; near-equal → judgment-call template; root cause synthetic sequence tags the earlier move; TEMPLATE_GAP/VIOLATION written to template_events with freshDb.

FINISH: run `npx vitest run app/tests/coach` + typecheck (fix your files; report others'). Reply with hand-off report (≤400 words): files, public API, tests, FR IDs, honest gaps (e.g., detector limitations), requested shared changes.
```

### A.4 TRAINING — SRS, Woodpecker, journal, calibration, plans, KPIs, dossier
```text
You are the TRAINING workstream agent building part of "Grandmaster Forge", a zero-cost, on-device Android chess training app (TypeScript, SQLite on device).

SETUP (read first): Repo <REPO> (Node 22; `npx vitest run <path>`; `npx tsc -p tsconfig.json --noEmit`). Read AGENTS.md and docs/BRD.md: §1.3 KPIs, Pillar 3 (FR-OPEN-01,04,06,09,10), Pillar 5 FR-TOUR-04, Pillar 6 (FR-TAC-01..06), Pillar 7 (FR-PLAN-*, FR-STAT-*), D-03, D-04, D-06, D-15, §3.6, §3.7, §3.8, §4 schema (tables repertoires, repertoire_nodes, srs_review_log, shock_drills, mistake_journal, journal_attempts, woodpecker_*, puzzles, puzzle_attempts, failed_puzzles, training_plans, training_sessions, kpi_targets, rating_history, calibration_runs, opponent_dossiers). The SQL schema app/src/data/migrations/001_initial.sql is FIXED (DB triggers enforce Woodpecker lock/size and mastery ≥3 solves — rely on them, test them). Shared contracts (use, never edit): app/src/shared/{types,platform,ports}.ts (ExplorerPort for shocks). Helpers: app/tests/shared/testDb.ts (freshDb()), app/src/data/sqljsDb.ts. Libraries: ts-fsrs 6.0.0 (FSRS), chessops 0.15.1 (PGN parsing: chessops/pgn). No new deps, no network. Do NOT git commit. Write ONLY in: app/src/domain/{srsScheduler,woodpecker,calibration,planGenerator,readinessEngine,dossier,journal}.ts, app/src/services/trainingServices.ts, app/tests/training/**. Other agents work in parallel elsewhere; don't import their non-shared files.

BUILD (all functions take Db + TimeSource + IdSource where they persist; pure logic separated for unit tests):
1. srsScheduler.ts: repertoire CRUD helpers needed for sessions; importRepertoirePgn(db, repertoireId, pgn, playerColor) building repertoire_nodes tree (player vs opponent moves; root uniqueness via DB); buildSession: due player-move cards across ALL active arsenals interleaved by weights (default CLASSICAL_PRIMARY .40, BULLETPROOF_SOLID .25, SHARP_MUST_WIN .20, SURPRISE_SIDELINE .15 — PROPOSED, from settings); review(nodeId, playedUci) — no undo, wrong → lapses+1, interval 1, requeue same session; log srs_review_log; FSRS via ts-fsrs (check its real API in node_modules). Shock injection per §3.6 (p=settings.shock_injection_rate, moves 6-14, ExplorerPort lookup → frequent non-repertoire move ≥3% popularity; eval filter via optional AnalysisProvider ±80cp; if ExplorerPort returns null use cached explorer_cache row if any else skip) logging shock_drills with source LIVE_EXPLORER/CACHED_EXPLORER. Opening debrief: firstDeviation(gamePlies, repertoire) → {ply, by:'PLAYER'|'OPPONENT'|'NONE', bookMove}. Per-line retention from srs_review_log.
2. journal.ts: createFromMove (tiers INACCURACY/MISTAKE/BLUNDER only; fixed threshold D-15), due(), submit(journalId, moves) → journal_attempts; clean solve increments consecutive, wrong resets to 0; mastered at 3; growing intervals.
3. woodpecker.ts: createSet (rating band = calibrated puzzle rating ±150 PROPOSED, motif weighting by top missed themes, size 300–800), lock/start (DB enforces), cycles with halving 28→14→7→4→2→1 (D_n = max(1, ceil(D_{n-1}/2))), cooldown 48–72h (settings), player override logged to audit_log, blind submission for rating ≥ threshold (full line required), failed puzzles to failed_puzzles; puzzle ladder rating update (simple Glicko-lite or Elo — document) + puzzle_attempts; motif drilling weights; daily warm-up capped 15 min.
4. calibration.ts: protocol per §3.8 (counts configurable, PROPOSED): seed from reported Lichess 1608; estimate rating from assessment game results vs known engine Elo caps (document formula), puzzle test adaptive; write calibration_runs, profile fields, start baseline; monthly re-calibration from trailing 30 days.
5. planGenerator.ts: weekly plan weighted to opening & middlegame until their assessments stabilise (define "stable" explicitly, PROPOSED); daily session order warm-up → focused module → sparring → review; Tournament Countdown (taper volume, opening-prep emphasis, rest days) when tournament date set.
6. readinessEngine.ts: compute BO-01..BO-10 from tables; baseline days 1–30; Day-30 recalibration proposals → kpi_targets with set_by DAY30_RECALIBRATION and audit; Readiness Index 0–100 (document formula, PROPOSED).
7. dossier.ts: from PGN text (and/or game list) → opponent opening tree by colour, weakest lines (lowest score), clock profile if %clk present, 30-minute Kill-Prep drill set (list of positions/lines).
8. trainingServices.ts: one facade class wiring the above for the UI.
9. Tests in app/tests/training/: weighted interleave; wrong move cannot be undone & requeues; FSRS intervals grow; shock live/cached/skip paths with fake ExplorerPort; debrief on 5 synthetic games; journal 3-solve graduation & reset; Woodpecker DB lock (299 rejected, change after lock rejected), halving schedule, cooldown block + logged override, blind submission; calibration math; plan weights & countdown; Day-30 recalibration writes kpi_targets; dossier from a small sample PGN (write your own legal PGN).

FINISH: run `npx vitest run app/tests/training` + typecheck (fix your files; report others'). Reply with hand-off report (≤400 words): files, public API, tests, FR IDs, PROPOSED defaults you chose, honest gaps, requested shared changes.
```

### A.5 LICHESS — API client & sync
```text
You are the LICHESS workstream agent building part of "Grandmaster Forge", a zero-cost, on-device Android chess training app (TypeScript). The phone calls free Lichess APIs directly (no server).

SETUP (read first): Repo <REPO> (Node 22; `npx vitest run <path>`; `npx tsc -p tsconfig.json --noEmit`). Read AGENTS.md and docs/BRD.md: Section 0 invariants 1, 4, 5, 6; §5.2 (endpoints, queue rules); Pillar 7 FR-LICH-01..10; §3.9 non-blocking tablebase; D-11 (Explorer requires OAuth token at explorer.lichess.org); schema tables lichess_link, games, game_moves, rating_history, explorer_cache, fen_eval_cache, tablebase_verified, study_sync_records in §4 (SQL file fixed). Shared contracts (use, never edit): app/src/shared/{types,platform,ports}.ts — implement ExplorerPort and TablebasePort; use HttpClient, SecretStore, TimeSource, Db. Helpers: app/tests/shared/testDb.ts (freshDb()). chessops 0.15.1 (PGN/SAN). This sandbox CANNOT reach lichess.org — use mocked HttpClient in all tests; where you rely on endpoint shapes from memory, list them in your report as "verify against https://lichess.org/api docs in CI". No new deps. Do NOT git commit. Write ONLY in app/src/lichess/** and app/tests/lichess/**.

BUILD:
1. queue.ts: LichessQueue — exactly one in-flight request globally; priorities (INTERACTIVE ahead of BACKGROUND); HTTP 429 → pause whole queue 60s then exponential backoff; offline (Connectivity) → paused, requests reject with OfflineError for background or resolve null-able for interactive; per-request timeout; all timing via injected TimeSource + scheduler for deterministic tests.
2. oauth.ts: PKCE public client — code_verifier/challenge (S256 via WebCrypto/node crypto.subtle), authorize URL (https://lichess.org/oauth) with minimal scopes (study:read, study:write; board:play + challenge:write only when botBridge enabled), state param check, token exchange POST https://lichess.org/api/token, store ONLY in SecretStore key 'lichess_token', never log; revoke/sign-out (DELETE https://lichess.org/api/token) + remove secret; lichess_link row (username via GET /api/account) without token.
3. explorer.ts: ExplorerPort — GET https://explorer.lichess.org/{masters|lichess|player}?fen=… with Bearer token (no token → return cached or null); cache in explorer_cache with TTL 24h masters / 6h others; interactive priority option.
4. cloudEval.ts: GET https://lichess.org/api/cloud-eval?fen=…&multiPv=5 → AnalysisResult-compatible lines; 404 → null; cache in fen_eval_cache (source LICHESS_CLOUD).
5. tablebase.ts: TablebasePort — GET https://tablebase.lichess.ovh/standard?fen=… (≤7 pieces & no castling rights else null without request); cache tablebase_verified; interactive=true → 1500ms max (Promise.race), never blocks; goes to queue front.
6. gamesSync.ts: GET https://lichess.org/api/games/user/{username}?since={ms}&clocks=true&evals=true&opening=true&pgnInJson=true with Accept application/x-ndjson; parse NDJSON; insert games (source LICHESS_IMPORT, external_id = lichess id, dedupe), game_moves with SAN→UCI/FEN via chessops and %clk clock times, eco/opening; update lichess_link.last_game_sync_ms; ratings via GET https://lichess.org/api/user/{username} → rating_history (rapid/classical/blitz/puzzle); return list of new game ids for the analysis pipeline. Also importPgn(text) for OTB games (source OTB_PGN_UPLOAD, multiple games, optional %clk).
7. studies.ts: push repertoire PGN to a study / pull study PGN; compute sync_state incl. CONFLICT (never auto-overwrite); record study_sync_records. Endpoints from memory → flag for CI verification.
8. botBridge.ts: challenge a BOT account (POST /api/challenge/{username}) and play via Board API (stream /api/board/game/stream/{id}, POST /api/board/game/{id}/move/{uci}); guard: target must have title BOT (check via /api/user/{username}) else refuse; NEVER call /api/bot/account/upgrade (add a test asserting no source file contains that path); expose isLiveHumanGame=false only for bot games; export `assertNoAnalysisForLiveHumanGames` helper used by UI.
9. pgnExport.ts: annotated PGN with [%eval], [%clk], [%cal] arrows, root-cause comments.
10. Tests in app/tests/lichess/ (mock HttpClient + fake time): single-flight serialisation of 2 concurrent requests; interactive jumps ahead of background; 429 pauses ≥60s; offline behaviour; PKCE challenge correctness (known vector) & state mismatch rejection; token never written to any DB table (scan all tables after a full flow) nor console; explorer requires token & caches with TTL; cloud-eval 404 → null; tablebase skips >7 pieces and times out at 1.5s interactive; NDJSON parse with %clk; OTB PGN import; study conflict detection; bot guard + no-upgrade assertion; PGN export tags.

FINISH: run `npx vitest run app/tests/lichess` + typecheck (fix your files; report others'). Reply with hand-off report (≤400 words): files, public API, tests, FR IDs, endpoints to verify in CI, honest gaps, requested shared changes.
```

### A.6 UI — screens & chessboard
```text
You are the UI workstream agent building part of "Grandmaster Forge", a zero-cost, on-device Android chess training app (React 19 + TypeScript + Vite inside Capacitor; portrait phone UI).

SETUP (read first): Repo <REPO> (Node 22; `npx vitest run <path>` — UI tests run in happy-dom via vitest.config.ts for app/tests/ui/**; `npx tsc -p tsconfig.json --noEmit`; `npx vite build` builds app/ to dist/). Read AGENTS.md and docs/BRD.md: plain-English summary, Section 0 invariants 2, 5, 6; §1.4 all pillars (to know screens/features); §2.3 screen list; §5.1 service contracts; §6 (IronChessboard contract, phone & plain-language UX rules, War Room); D-17 (pause overlay). Shared contracts (use, never edit): app/src/shared/{types,ports,platform}.ts. Board library: @lichess-org/chessground 10.5.0 (check its real API/CSS paths in node_modules). chessops 0.15.1 for legal dests/SAN. zustand available. No chart library — draw simple SVG charts. No new deps. No network. Do NOT git commit. Write ONLY in: app/index.html, app/src/main.tsx, app/src/App.tsx, app/src/styles.css, app/src/screens/**, app/src/components/**, app/src/ui/** (services context, stores), app/tests/ui/**. Services are being built in parallel by other agents: define a `AppServices` interface in app/src/ui/services.ts that mirrors BRD §5.1 (gameService, coach, training, lichess, plans, analytics, backup, settings) using shared types, plus an in-memory demo implementation (app/src/ui/demoServices.ts) so the app runs standalone; the integrator will wire real services later. Never import other agents' non-shared files.

BUILD:
1. App shell: bottom navigation (Play, Openings, Middlegame, Tactics, Endgames, War Room, More/Settings), routes without a router lib (simple state), light/dark via CSS vars, large tap targets, portrait-first, keep-awake hook placeholder.
2. components/board/IronChessboard.tsx wrapping chessground with modes: LIVE (no undo/hint/eval/lines; optional touch-move lock; draw-claim button only when claimable), COACHING (shows autopsy bottom sheet with red/green arrows; "Step through refutation" → READ-ONLY SANDBOX badge; "Resume live game" returns to committed FEN), REVIEW (only after game completed: free navigation, side variations on a local copy, engine lines), BLIND (no dragging; algebraic keypad entry; fading board hides pieces after 60s when enabled). Never render undo/takeback controls in LIVE/COACHING. Clocks component (frozen indicator). "Paused — tap to resume" overlay (D-17). Engine fallback banner.
3. Screens: Calibration (benchmark → assessment → puzzle test flow), Plan (today's session, week, countdown), Play (ladder level picker incl. labels when Stockfish fallback, specialist modes, time-control presets incl. 90+30 and 90/40+30+30, start game, live game, result), Openings (arsenals ×4 per colour with coverage, SRS session, debrief, line-test, novelty lab, scouting), Middlegame (pillars, blind gym, GM solitaire, only-move, chaos), Tactics (ladder, Woodpecker cycles & cooldown, Mistake Journal, warm-up, failed set), Endgames (curriculum, Syzygy torture with "needs internet" state, decomposition), Review (game list, autopsy cards with "Report this explanation" button, root-cause chain), War Room (SVG charts per §6.3 + Readiness + export self-report), Settings (Lichess sign-in/out, backup export/restore, share explanation reports, delete all data with confirmation, licences/About with GPL source link placeholder, engine/lc0 status).
4. Plain-language rules: explain chess terms on first use (tooltip component); offline banner for Lichess features.
5. Tests (app/tests/ui/, @testing-library/react): LIVE board has no undo/takeback/hint/eval controls; REVIEW controls absent while game active and present after completion; draw-claim button visibility; pause overlay appears on pause and resumes; BLIND mode disables dragging and fading hides pieces after 60s (fake timers); report-explanation button calls service; delete-all requires confirmation. If chessground cannot run in happy-dom, isolate it behind a thin adapter and test mode logic around it — say so.

FINISH: run `npx vitest run app/tests/ui`, typecheck, and `npx vite build` (must succeed). Fix your files; report others'. Reply with hand-off report (≤400 words): files, AppServices interface summary, tests, FR IDs covered, honest gaps, requested shared changes / deps.
```

### A.7 ANDROID — native project & CI
```text
You are the ANDROID workstream agent building part of "Grandmaster Forge", a zero-cost, on-device Android chess training app (Capacitor 8.6.2 + React/TS; native Stockfish on the phone; WASM fallback). IMPORTANT LIMIT: if your sandbox cannot reach Google Maven, Gradle distributions, the Android SDK, or lichess.org, and has no KVM — you CANNOT compile or run Android locally. The code will be compiled and tested by GitHub Actions on the public repo (ahilsakthi/grandmaster-forge). Write carefully; validate what you can locally (YAML parse with python3, XML well-formedness, TypeScript typecheck, `npx cap` commands that work offline).

SETUP (read first): Repo <REPO> (Node 22, deps installed incl. @capacitor/core, @capacitor/android, @capacitor/cli, @capacitor-community/sqlite, @capacitor/preferences). Read AGENTS.md and docs/BRD.md: Section 0 (all invariants), §2.1, §2.2 (incl. build host, version pinning, release signing), §2.3 android/ & .github/ layout, §3.9, FR-LICH-02, FR-COACH-09, FR-DATA-01..03, D-14, D-17, D-19, D-20, NFR-LIC, §10 M1 & M8 gates. Shared contracts (use, never edit): app/src/shared/{types,platform,ports}.ts. Do NOT git commit. No new npm deps unless essential — propose official free Capacitor plugins in your report instead of editing package.json. Write ONLY in: android/**, capacitor.config.ts, .github/**, docs/VERSIONS.md, docs/SIDELOAD.md, docs/SMOKE_TEST.md, app/src/platform/**.

BUILD:
1. capacitor.config.ts (appId e.g. org.grandmasterforge.app, webDir dist, androidScheme https, CapacitorHttp enabled). Try `npx cap add android` to generate the native project offline; if it needs network, hand-write the minimal Capacitor 8 Android project (settings.gradle, build.gradle, app/build.gradle with minSdk 29, target/compile pinned, extractNativeLibs/useLegacyPackaging, ABI splits arm64-v8a + x86_64, signing from env vars, R8 rules), AndroidManifest with only needed permissions (INTERNET, ACCESS_NETWORK_STATE, FOREGROUND_SERVICE + FOREGROUND_SERVICE_DATA_SYNC, POST_NOTIFICATIONS, WAKE_LOCK).
2. Kotlin plugins (android/app/src/main/java/.../): StockfishPlugin (start libstockfish.so from applicationInfo.nativeLibraryDir via ProcessBuilder; UCI over stdin/stdout on background threads; emits lines to JS via notifyListeners; send/stop/quit; restart on crash), Lc0Plugin (same pattern, only loaded when binary present; returns unavailable otherwise), SecureStorePlugin (Android Keystore AES-GCM key + SharedPreferences ciphertext; get/set/remove; excluded from Android auto-backup via data extraction rules), AnalysisService (foreground service with progress notification; JS starts/stops/updates it), LichessSyncWorker (WorkManager periodic ~24h, inexact, unmetered preferred: reads token from SecureStore, fetches NDJSON games since last sync into a staging file in app storage; JS ingests on next open — document this design), MainActivity registering plugins. Disable android:allowBackup or provide dataExtractionRules excluding secrets.
3. app/src/platform/ TypeScript adapters: capacitorHttp.ts (HttpClient via CapacitorHttp), secureStore.ts (SecretStore via SecureStorePlugin), nativeEngine.ts (UciEngine over StockfishPlugin events; reuse app/src/engine/uciParse.ts parseInfoLine), lifecycle.ts (App pause/resume → callbacks for gameService.onAppPause/onAppResume), analysisService.ts, syncStaging.ts (read staged NDJSON), backupShare.ts (export via share sheet / restore via file picker), keepAwake.ts. Typecheck these.
4. .github/workflows: build.yml (on push/PR: setup Node, npm ci, node tools/check_forbidden.mjs, typecheck, vitest, `npm run verify:content`, vite build, npx cap sync android, fetch Stockfish binaries (official Stockfish GitHub release asset for android armv8, and build x86_64 from the matching source tag with the NDK) with SHA-256 verification from docs/VERSIONS.md, gradle assembleDebug, upload APK artifact); emulator.yml (reactivecircus/android-emulator-runner on ubuntu-latest with KVM enablement step, matrix API 29 (4GB RAM profile) + latest stable, run instrumented tests incl. a smoke test that the Stockfish plugin returns bestmove and SQLite json_valid works); release.yml (on tag: decode keystore from secrets, assembleRelease, build puzzle pack via `node tools/build_puzzle_pack.ts` from database.lichess.org, run endgame verification tool, attach APK + pack to GitHub Release). Pin all action versions; validate YAML with python3.
5. android instrumented test(s) under android/app/src/androidTest (plugin smoke tests).
6. docs/VERSIONS.md (table of every pinned version; mark SHA-256 values "TO FILL IN CI ON FIRST RUN" honestly — do not invent hashes), docs/SIDELOAD.md (plain-English install steps for the player), docs/SMOKE_TEST.md (15-minute player checklist from BRD M8 gate).

FINISH: validate YAML/XML, typecheck app/src/platform (fix your files; report others'). Reply with hand-off report (≤400 words): files, what was validated locally vs needs CI, proposed npm plugins to add (exact names+versions found via npm view), required GitHub secrets, honest gaps.
```

### A.8 CONTENT — tools & training content
```text
You are the CONTENT workstream agent building part of "Grandmaster Forge", a zero-cost, on-device Android chess training app. You build the build-time tools AND author starter training content. Every chess move you write must be machine-verified — never trust memory for moves.

SETUP (read first): Repo <REPO> (Node 22 — supports `node --experimental-strip-types file.ts`; `npx vitest run <path>`; `npx tsc -p tsconfig.json --noEmit`). Read AGENTS.md and docs/BRD.md: §3.10 (content authoring & verify_content rules), FR-MID-01..08, FR-END-01..05, FR-OPEN-02/03, FR-TAC-01, §4 tables content_items, puzzles/puzzle_themes/puzzle_openings, middlegame_exercises, tablebase_verified; §10 M5–M7 tool tasks. Shared contracts (use, never edit): app/src/shared/{types,platform,ports}.ts. Helpers: app/src/engine/nodeEngine.ts (createNodeEngine(): Stockfish 19 lite WASM; quit when done), app/src/data/sqljsDb.ts, app/tests/shared/testDb.ts. chessops 0.15.1 for legality/SAN/PGN. If the sandbox CANNOT reach lichess.org, database.lichess.org or raw GitHub — tools must accept local file paths/URLs and be tested with small fixture files you create; tablebase checks use an injectable HttpClient (mocked locally; real in CI). No new deps. Do NOT git commit. Write ONLY in tools/** (do not modify tools/check_forbidden.mjs except to report issues), content/** EXCEPT content/templates/** (owned by COACH), app/src/generated/** (build outputs), app/tests/tools/**.

BUILD TOOLS:
1. tools/build_puzzle_pack.ts: stream the Lichess puzzle CSV (PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags) → SQLite pack via sql.js with puzzles, puzzle_themes, puzzle_openings (schema identical to app/src/data/migrations/001_initial.sql), rating slice args (default 1000–2400), size report. Fixture test.
2. tools/build_openings.ts: parse lichess-org/chess-openings TSV files (eco, name, pgn) → app/src/generated/openings.json with FEN/UCI; fixture test.
3. tools/verify_content.ts: implements §3.10 checks 1–6: legality of every move; engine agreement (recommended move = engine top or within near-equal ΔW<3%) at --depth (default 24; allow lower for local runs, record depth used); evaluation wording table (content/eval_wording.json, PROPOSED bands) vs engine eval; tablebase check for ≤7-piece claims via injectable HttpClient (SKIPPED_OFFLINE locally, mandatory in CI via --require-tablebase); template coverage hook; licence fields. Exit non-zero on any failure. Writes a JSON report.
4. tools/verify_endgames.ts: probe tablebase for curriculum positions → content/endgames/tablebase_results.json (CI); offline mode lists what's pending.
5. tools/build_content.ts: packs only items that passed verify_content into app/src/generated/content.json with quality_signed_off_by "CLAUDE+ENGINE_VERIFIED", source, license.

AUTHOR STARTER CONTENT (original prose, plain language for a ~1600 adult; positions you construct and verify; ONLY public-domain games if you are certain of every move — otherwise do not attribute to a real game; set "needs_source_check": true on any historical attribution so CI can cross-check): 12 pawn-structure playbooks; middlegame starter exercises for each of the 5 pillars + only-move gauntlet + blind visualisation + chaos imbalance (≥8 per category; only-move positions must have ≥250cp gap verified by engine); ≥30 endgame curriculum positions (≤7 pieces); opening briefing cards for ~12 mainstream openings. Run verify_content on everything; fix or drop any failing item; never weaken checks to pass.

TESTS (app/tests/tools/): fixture puzzle CSV → pack; openings TSV parse; verify_content rejects an illegal move, a wrong "best move", mismatched eval wording, marks tablebase SKIPPED_OFFLINE without network, fails with --require-tablebase and mocked failure; build_content excludes failing items.

FINISH: run tests + typecheck; run verify_content + build_content. Reply with hand-off report (≤400 words): tools & CLI usage, content counts per category (passed/dropped), depth used, what CI must still run, honest gaps.
```

### A.9 INTEGRATION — wire real services
```text
You are the INTEGRATION agent for "Grandmaster Forge", a zero-cost, on-device Android chess training app (Capacitor + React + TypeScript). Parallel workstreams have finished their modules; your job is to wire them into one working app and close the cross-module gaps below. Repo: <REPO> (Node 22; `npx vitest run`; `npx tsc -p tsconfig.json --noEmit`; `node tools/check_forbidden.mjs`; `npx vite build`). Keep all checks green.

READ FIRST: AGENTS.md; docs/BRD.md Section 0 invariants and §5.1; app/src/shared/{types,platform,ports}.ts; app/src/ui/services.ts (AppServices) and app/src/ui/demoServices.ts; app/src/main.tsx; app/src/platform/index.ts; and the public APIs of gameService, backup, engineBridge, orchestrator, benchmark, wasmEngine, complexityIndex, drawRules, rootCause, coachService, trainingServices, lichess/index.

CONSTRAINTS: Do NOT touch content/** or tools/** if another agent is working there. You MAY edit shared files (you are the integrator) but keep all tests passing. No paid services, no LLM libs. No undo/takeback paths. Do NOT git commit or push.

TASKS: (1) shared contract updates (AnalysisResult bestMove/nodes; EngineImpl 'LICHESS_CLOUD'; TimeControl.stages for 90/40+30+30 implemented in gameService; Lc0Port → ports.ts; NdjsonStreamClient → platform.ts; single winProb/tier source in complexityIndex). (2) deps: @capacitor/app, @capacitor/network, @capacitor/local-notifications; sql.js to dependencies. (3) backup export refuses while a game is ACTIVE. (4) eval-perspective convention documented and consistent. (5) app/src/services/analysisPipeline.ts (post-game + imported games: evals, ΔW, tiers, PCI, time flags, phase ACPLs, eval_at_move_15, autopsies ≥7%, journal, root cause, opening debrief, cloud-eval first). (6) app/src/integration/realServices.ts implementing AppServices from real modules + platform adapters; main.tsx uses real services on native, demo in browser; NotImplementedError (listed) instead of fake data. (7) UI live-game flow on real response shapes; tournament modes expose no eval. (8) app/tests/integration/ full in-memory flow.

FINISH: all checks green. Hand-off report (≤500 words): what you wired, contract changes, NotImplemented list, tests, gaps.
```

### A.10 COMPLETION — close functional gaps
```text
You are the COMPLETION agent for "Grandmaster Forge". Close the known functional gaps so every BRD requirement in scope is wired end-to-end. Repo: <REPO>.

READ FIRST: AGENTS.md; docs/BRD.md (Section 0, §1.4, §3.10, §5.1, Appendix C); app/src/ui/services.ts; app/src/integration/realServices.ts and realTraining.ts (NotImplementedError); app/src/services/trainingServices.ts; app/src/generated/content.json; app/src/lichess/{botBridge,studies,gamesSync}.ts; app/tests/integration/fullFlow.test.ts.

CONSTRAINTS: no paid services, no LLM libs, no undo paths, token only via SecretStore; keep tests passing; don't change android/** or .github/** unless strictly needed; no commits.

IMPLEMENT (with tests): (1) content seeding into content_items/middlegame_exercises/endgame records (PENDING tablebase items labelled engine/literature-verified), on first launch and after deleteAllData; (2) middlegame list/submit/pillars + weekly assessment → plan; (3) endgame curriculum, decomposition, Syzygy Torture (online live / offline pre-verified only), practical metrics; (4) openings line-test + Novelty Lab (background, online-only, ±0.20, >60%, band player..player+400); (5) full multi-move puzzle grading incl. blind submission; (6) scouting by Lichess username; (7) wire bot bridge + study sync into AppServices + UI entry points with live-game lock; (8) PDF self-report without new deps; (9) NotImplemented list honest (ideally empty).

FINISH: all checks green. Hand-off report (≤400 words).
```

---

## Appendix B — Independent auditor briefs (verbatim, reusable; run after every development round)

### B.1 AUDIT-1 — invariants, security, cost
```text
You are an INDEPENDENT AUDITOR (Red team). You did not write this code and must not trust any author's claims. READ-ONLY: do not modify, create, or delete any file in the repo, do not commit (you may create scratch files only under /tmp and run read-only commands/tests).

Project: "Grandmaster Forge", a zero-cost on-device Android chess trainer. Repo: <REPO>. Spec: docs/BRD.md (v4.2) — Section 0 invariants and the Decision Log are authoritative.

YOUR SCOPE: BRD Section 0 invariants, security & privacy, zero-cost.
CHECKLIST (report each item as PASS / FAIL / PARTIAL with evidence: file:line):
1. Zero-cost (Invariant 1, D-12): any dependency (package.json, android Gradle files), service, or code path requiring payment, API keys with billing, servers, or non-allowlisted network hosts? Grep all source (app/src, android, tools, .github) for http(s) URLs and fetch/XHR/CapacitorHttp uses; list hosts.
2. Zero takeback (Invariant 2, FR-RULE-01..05): any path to undo/retract/rewrite a committed move in an ACTIVE game — service methods, UI controls, DB writes, backup/restore, Lichess import overwrites, seeding, deleteAllData mid-game, coaching sandbox leaking into live state? Check DB triggers in app/src/data/migrations/*.sql and whether every code path respects them. Is the clock frozen on pause (D-17) with no way to gain time illegitimately (e.g., repeated pause/resume, heartbeat)?
3. No LLM/AI (Invariant 3, D-02): any AI/LLM libraries, model downloads, generative text? Are coaching texts only from templates + verified fact sheets? Can any template output a move not in the whitelist (inspect app/src/domain/coachTemplates.ts verifySan logic for bypasses, e.g. castling notation, promotions, lowercase, figurine SAN)?
4. Lichess token (Invariant 4): trace every read/write of the OAuth token; confirm never in SQLite, logs/console, backups, URLs, WebView localStorage, error messages; check Android SecureStorePlugin (Keystore, AES-GCM, excluded from backup), allowBackup/dataExtractionRules, Capacitor logging.
5. Live-game separation (Invariant 5, FR-LICH-07/09): can engine output reach any live HUMAN game? Is the bot bridge restricted to BOT-titled accounts; any call to /api/bot/account/upgrade; are analysis features blocked during bot games (incl. after restart)?
6. Offline-first (Invariant 6): does core training work without network?
7. Licensing (Invariant 8, NFR-LIC): GPLv3 LICENSE, About screen source link, third-party notices, NNUE network licence.
8. Data minimisation & deletion (NFR-PRIVACY, FR-DATA-03): delete-all wipes DB + token; backup content.
9. Run `node tools/check_forbidden.mjs` and try to defeat it — list concrete bypasses.
10. Any secrets committed in git history.

OUTPUT (≤700 words): table of the 10 items with verdict + evidence, then numbered findings ranked CRITICAL/HIGH/MEDIUM/LOW with file:line, problem, concrete fix. Include the exact commands you ran. No praise.
```

### B.2 AUDIT-2 — BRD coverage & test quality
```text
You are an INDEPENDENT AUDITOR (Red team). You did not write this code and must not trust any author's claims, comments, or test names. READ-ONLY: do not modify/create/delete repo files, do not commit (scratch files only under /tmp; you may run tests).

Project: "Grandmaster Forge", zero-cost on-device Android chess trainer. Repo: <REPO>. Spec: docs/BRD.md v4.2 (Decision Log D-01..D-20, §1.4 FR-*, §10 gates, §11 AC-1..18, Appendix C).

CHECKLIST:
1. For EVERY FR-* ID in BRD §1.4: IMPLEMENTED (cite code file:function), PARTIAL (what's missing), or MISSING — verify by reading code, not test names; check wiring on the native path (app/src/integration/realServices.ts, nativeBootstrap.ts), not just library code.
2. For each AC-1..AC-18: is there an automated test that genuinely verifies it (cite test file + name), or only claimed?
3. Test quality: sample ≥15 tests; would they fail if the feature broke? Look for tautologies, over-mocking, demo-service UI tests, loosened thresholds vs BRD (e.g. PCI gate), skipped tests, `.only`. Run `npx vitest run` and report counts/duration.
4. NotImplementedError, TODO, FIXME, stub, demo data in native services.
5. UI ↔ services wiring on native for every AppServices method.
6. Hard-coded thresholds vs BRD (§3.1 tiers 7/12/22, near-equal 3%, Woodpecker 300–800, halving 28→1, cooldown 48–72h, journal threshold INACCURACY, 3 clean solves, shock 28% moves 6–14, ±150 band).

OUTPUT (≤900 words): FR table, AC table, numbered findings ranked CRITICAL/HIGH/MEDIUM/LOW with file:line and fixes. Include commands run. No praise.
```

### B.3 AUDIT-3 — chess-logic correctness (NOT YET COMPLETED — run it)
```text
You are an INDEPENDENT AUDITOR (Red team) with strong chess-programming knowledge. You did not write this code; trust nothing. READ-ONLY on the repo (scratch scripts only under /tmp; you may import repo modules from /tmp scripts and run tests; do not commit).

Project: "Grandmaster Forge", on-device Android chess trainer. Repo: <REPO> (TypeScript; chessops for rules; app/src/engine/nodeEngine.ts gives a real Stockfish engine for experiments — always quit it). Spec: docs/BRD.md v4.2 (§3.1–§3.9, FR-RULE-*, FR-END-05, D-17).

For each item write targeted adversarial checks (scripts in /tmp) — don't just read.
1. complexityIndex.ts: winProb formula & clamping, mate handling (sign/perspective), deltaW never negative, tier boundaries exactly 7/12/22, near-equal 3%, mateLost & tablebase win→loss; PCI components match §3.2; timeFlag thresholds.
2. Perspective bugs across uciParse, orchestrator, gameService, analysisPipeline, gamesSync (cloud eval White-perspective conversion), pgnExport [%eval]. Construct Black-to-move positions and verify signs end-to-end.
3. drawRules.ts: threefold with ep nuance (ep counts only if a legal ep capture exists), castling-rights differences, 50/75 counters, fivefold, stalemate, insufficient material incl. K+B vs K+B same colour, K+N+N vs K (not automatic), checkmate on the 75th move precedence.
4. gameService.ts clocks: increments, flag fall vs insufficient material (FIDE: draw if opponent cannot mate by any legal sequence), 90/40+30+30 stage logic (after THAT side's 40th move), pause/resume (D-17), heartbeat refund bound, engine reply clock deduction, clientMoveId idempotency under concurrent calls, promotion handling.
5. Orchestrator: UCI_Elo clamp 1320–3190, draw-avoidance (doesn't throw away wins, handles mate scores), Practical Nightmare soundness filter (never worse than 25cp/2.5%; plays m1 when only one sound move), tablebase race ≤1.5s, Boa rule.
6. Coach: verifySan whitelist bypasses (castling 0-0 vs O-O, promotions, check/mate suffixes, case, figurines), refutation/best line SAN legality, near-equal judgment-call rule, motif detector false positives on 3 positions of your choice.
7. SRS/journal/woodpecker: FSRS usage; journal mastery exactly at 3 consecutive clean solves, reset on failure; Woodpecker halving, cooldown, immutability; multi-move puzzle grading incl. alternative mates on the final move.
8. Lichess import: SAN→UCI replay incl. castling, %clk parsing (h:mm:ss), ply numbering, dedupe.
9. Run the full suite `npx vitest run` and report.

OUTPUT (≤800 words): numbered findings ranked CRITICAL/HIGH/MEDIUM/LOW with file:line, minimal reproduction (FEN/moves or script; observed vs expected) and concrete fix; then a short list of items checked and found correct. No praise.
```

### B.4 AUDIT-4 — Android, CI, release
```text
You are an INDEPENDENT AUDITOR (Red team) with Android/Kotlin/Gradle/GitHub Actions expertise. You did not write this code; trust nothing. READ-ONLY: do not modify/create/delete repo files, do not commit (scratch only under /tmp). Use `gh` read-only commands against repo ahilsakthi/grandmaster-forge to inspect real CI results.

Project: "Grandmaster Forge", zero-cost on-device Android chess trainer (Capacitor 8.6.2). Repo: <REPO>. Spec: docs/BRD.md v4.2 (§2.2 incl. build host/version pinning/release signing, D-13/14/19/20, NFR-PERF/BATTERY/STORAGE/LIC/PLATFORM, §10 M1 & M8 gates).

CHECKLIST (verdict + evidence file:line or CI log excerpt):
1. Manifest: permissions minimal & justified; exported components; foreground service type for Android 14+; POST_NOTIFICATIONS runtime request; allowBackup / dataExtractionRules; network security config.
2. StockfishPlugin / Lc0Plugin: spawn from nativeLibraryDir, legacy packaging, thread safety, stdout reader lifecycle, restart on crash, kill on destroy, no main-thread blocking, 'stop'.
3. SecureStorePlugin: Keystore params, IV handling, failure modes, no value logging.
4. AnalysisService / LichessSyncWorker: Android 14 FGS rules, WorkManager constraints, token handling, staging file, concurrency with the app's queue.
5. APK size and reductions with trade-offs.
6. Gradle: version pinning, R8 rules, signing from env only, no keystore in repo, release not debuggable.
7. CI workflows: action pinning (SHA vs tag), Node deprecation warnings, least-privilege permissions, secrets, caching, content-verification time/determinism, release regenerates tablebase results & content, VERSIONS.md SHA status, arm64 asset fetch.
8. Latest CI runs: status of build and emulator jobs for recent commits; warnings that predict breakage.
9. docs/SIDELOAD.md and docs/SMOKE_TEST.md accuracy vs the app and BRD M8 checklist.
10. Bot sparring native streaming implementation status (and design if missing).

OUTPUT (≤800 words): checklist table with verdicts + evidence, then numbered findings ranked CRITICAL/HIGH/MEDIUM/LOW with file:line, problem, concrete fix. Include commands run. No praise.
```

---

## Appendix C — Ahil's requests in this project (chronological summary)

1. Merge two BRDs (Grandmaster Forge spec + Championship Chess Trainer PDF) into one final BRD, asking questions where in doubt, one at a time and in plain language.
2. Decisions given: D-01…D-20 (Section 3.2). Key points:
   - zero cost; Android phone only; no viewer feature; templates only
   - several opening sets from day one; small slips count as practice
   - clock freezes on interruptions; no lessons
   - Claude builds the app and writes the content
   - any recent Android phone; public GitHub repo with free builds
3. "Do the complete dev. Split into multiple agents and do the dev. After dev, independent audit is mandate."
4. "Need everything for a Claude Code to build a mobile app" → this document.
