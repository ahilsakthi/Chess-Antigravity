# GRANDMASTER FORGE — FINAL MERGED BRD, ARCHITECTURE & CLI AGENT BUILD SPECIFICATION

**Document Version:** 4.2 (Final merged BRD: Grandmaster Forge v2.0 + Championship Chess Trainer BRD v1.1 — zero-cost, on-phone Android edition)
**Date:** 21 Nov 2026
**Target Standard:** National (AICF) competitive chess, with international (FIDE) ambition
**Intended Consumers:** Autonomous CLI coding agents (Claude Code, OpenCode, Cline, Codex, Antigravity), software engineers, and the project sponsor (plain-English summary below)

---

## PLAIN-ENGLISH SUMMARY (READ THIS IF YOU ARE NOT A DEVELOPER)

**What this is:** A private chess training app that runs entirely on one player's **Android phone**. He plays against the computer under real tournament rules: a clock, no taking moves back, no hints. After the game (or straight away in Coaching Mode), the app explains every bad move in simple words: what went wrong and what he should have played. Each bad move then comes back later as a practice puzzle until he gets it right 3 times in a row.

**Who it is for:** A player rated about **1608 on Lichess (Rapid)**, aged 18 or over, preparing for national-level tournaments. His weakest areas are the **opening** (the first 10–15 moves) and the **middlegame** (the planning phase after that), so those two get the biggest training sections.

**Who builds it:** Claude builds the app and writes the training content. Every chess move in that content is checked by the engine before it ships.

**Which phones:** any recent Android phone (Android 10 or newer). The app measures each phone's speed on first launch and adjusts itself.

**What it costs: ₹0.** There is no server and no monthly bill. The chess engine, puzzles and drills all live inside the app and work offline. Free Lichess services are used when he has internet: importing his games, opening statistics (needs him to sign in with his free Lichess account), extra analysis, and perfect endgame answers. The ₹0 covers running costs; building and content writing are done by Claude using the Claude subscription the sponsor already has, and the code lives in a free public GitHub project whose free build machines make and test the app. The app is installed straight from a file, with no Play Store fee.

**What it includes:**
1. **Computer opponents at different strengths.** These run from an opponent near his level up to an unbeatable maximum-strength engine. There are also special practice modes: one that sets practical traps, one that slowly squeezes, and one where he starts from a bad position and must fight back.
2. **A mistake coach.** The explanations come only from checked computer analysis put into fixed sentence templates, never from AI-written text, so nothing in an explanation can be made up.
3. **An opening trainer.** He keeps several opening sets from day one (main, aggressive, safe, surprise). The app drills them using spaced repetition, which means bringing a line back just before he is likely to forget it.
4. **A middlegame trainer.** It covers planning, pawn structures, and calculating several moves ahead without moving pieces on the board.
5. **Puzzles, endgames and tournament stamina practice.** This includes "Woodpecker" sets: 300–800 fixed puzzles solved again and again, faster each round.
6. **A Lichess connection.** His online games are pulled in automatically and analysed. The app never helps during a live game against a human, which would break Lichess's fair-play rules.
7. **Backup.** He can save all his training data to one file (for example to Google Drive) and restore it on a new phone.

**What it does not include:** lessons or courses (practice only), a progress view for anyone else, an iPhone version, and any AI-written text.

**How success is measured:** For the first month the app only measures where he stands today. After that it sets realistic targets, such as fewer big mistakes per game, opening lines remembered, and time used well on the clock. **No app can promise tournament wins, and this one does not claim to.**

**If he gets a phone call mid-game:** the game and clock freeze and resume exactly where he left off.

**How it gets built:** 8 build steps, each checked by automatic tests before the next starts, plus a short hands-on check by the player on his own phone at the end.

---

## DECISION LOG (CONFIRMED BY SPONSOR, 21 NOV 2026)

| # | Decision | Chosen option | Source of option |
| :--- | :--- | :--- | :--- |
| D-01 | Player strength | Lichess Rapid **1608** (player-reported), adult | Sponsor input |
| D-02 | Coaching text generation | **Deterministic templates only — no LLM anywhere** | Championship BRD (FR-COACH-03) |
| D-03 | Mistake drill graduation | Retire after **3 consecutive clean solves** | Grandmaster Forge |
| D-04 | Woodpecker set size | **300–800 puzzles, immutable once Cycle 1 starts** | Grandmaster Forge |
| D-05 | Engine opponents | **Merged:** 4-step ladder (Sparring → Club+ → Master → Hard) + specialist modes (Boa, Practical Nightmare, Asymmetric Torture). Forge's fixed 1800–2500 bots dropped. | Both |
| D-06 | Success targets | **Baseline-first:** proposed starting targets for ~1600 Rapid, recalibrated after a 30-day baseline | Championship BRD |
| D-07 | Progress viewers (sponsor/coach) | **Dropped.** No viewer feature. | Sponsor input (supersedes earlier choice) |
| D-08 | Opening repertoire breadth | **Several sets from day one** (4 arsenal types per colour) | Grandmaster Forge |
| D-09 | Build scope & order | **Everything in this document is in scope; 8 sequential milestones (M1–M8)** | Grandmaster Forge |
| D-10 | Deliverable format | Markdown spec for CLI coding agents + plain-English summary | Sponsor input |
| D-11 | Lichess Opening Explorer access | Requires the player's Lichess OAuth token (since early March 2026) at `explorer.lichess.org` | Verified fact (corrects both sources) |
| D-12 | Budget | **Zero cost spend.** Free APIs and free access only; no paid hosting, GPU, AI, app-store, or domain fees | Sponsor input |
| D-13 | Platform | **On-device Android app.** Everything runs on the phone; no backend server | Sponsor input |
| D-14 | Distribution | **Free APK sideload** (no Play Store); iPhone out of scope | Follows D-12, D-13; player uses Android |
| D-15 | Mistake Journal threshold | **Inaccuracies, Mistakes and Blunders** ($\Delta W \ge 7\%$) all become review puzzles | Sponsor input |
| D-16 | Lessons / authored courses | **Not included** (practice only) | Sponsor input |
| D-17 | Interruptions (phone call, leaving the app, crash) | **Clock freezes** while the app is not in the foreground; the game resumes exactly where it stopped; every pause is logged and counted in his stats | Sponsor input (Championship BRD behaviour; overrides Forge's wall-clock deduction) |
| D-18 | Builder & content author | **Claude** (via Claude Code) builds the app and writes all training content (structure guides, annotations, coaching templates, briefing cards). Every move, line and evaluation in that content is verified by the engine at build time (Section 3.10). | Sponsor input |
| D-19 | Supported phones | **Any recent Android phone** — defined as Android 10 (API 29) or newer, 64-bit (arm64-v8a), ≥ 4 GB RAM, ≥ 1.5 GB free storage *(proposed definition; adjust if needed)*. Engine strength and optional features adapt per phone via the first-run benchmark. | Sponsor input |
| D-20 | Build host | **Public GitHub repository `ahilsakthi/grandmaster-forge`**; builds and emulator tests run on GitHub Actions standard Linux runners (free and unlimited for public repos). Claude Code (an existing subscription the sponsor already has, outside D-12) writes the code. | Sponsor input |
| D-21 | PCI gate | The M1 gate for sharp tactical positions is **PCI ≥ 60** (was > 70). The PCI formula and weights are unchanged; the quiet-opening bound stays < 25. | Sponsor decision, 29 Nov 2026 |
| D-22 | Force-kill clock | A force-killed live game resumes with up to **5 s** charged to the side to move (heartbeat interval), so a kill cannot refund thinking time. This is a deliberate, sponsor-approved departure from "exact clocks on resume". | Sponsor decision, 29 Nov 2026 |
| D-23 | Live-game lock | Engine analysis is locked while **any** game is in progress on the player's Lichess account (including correspondence), and while a persisted bot game has no confirmed end. A stuck lock lifts only when Lichess confirms no game is running, or when the player confirms "my game is over" in Settings; there is no timeout. Offline or signed out, the app cannot know (documented residual risk). | Sponsor decision, 29 Nov 2026 |
| D-24 | BO-03 window | BO-03 counts Blunders in the middlegame phase **and** within Moves 13–35 (fullmove number of the position before the move). | Sponsor decision, 29 Nov 2026 |
| D-25 | Simple 4-tab UI, adaptive opponent, no in-app guide | The app has four bottom tabs: **Today, Play, Train, Progress**. Today is one button that picks the session (the day's plan, then due reviews, then puzzles; the first-run calibration step was replaced by D-29). Play is one button; the opponent adapts automatically (starts above the player's rating; a win raises it by 100 Elo points, a draw by 20, a loss lowers it by 40; recomputed from the last 20 finished standard games, no stored state) and there is no difficulty menu; time control, colour and touch-move sit in a collapsed *Options* row. Specialist modes live under Train > Special games. Settings sit behind a gear icon on Progress, About & licences under Settings. There is **no in-app guide, tutorial, tooltip or glossary pop-up** (the glossary / Term component was removed). Game rules are unchanged (Section 0 invariants). | Sponsor decision, 6 Dec 2026 |
| D-26 | Updates | **In-app mandatory update via the project's own GitHub Releases.** New versions install from inside the app (download the signed arm64 APK, verify SHA-256, hand to Android's installer; the user taps Install once). When a newer version exists, the phone is online and no game or bot-game lock is active, the app shows a full-screen "Update now" until updated; offline or during a game it keeps working and asks afterwards. Only the project's own GitHub Releases are contacted (zero cost; see docs/VERSIONS.md). | Sponsor input |
| D-28 | Automatic releases | **Every green build of main becomes the next signed release** (`.github/workflows/auto-release.yml`: v1.0.0, then patch +1), which `release.yml` builds and signs and installed apps offer as the in-app update (D-26). Sponsor decision, 9 Dec 2026: automatic on every green build, and approval to publish to production. Does nothing until the four `ANDROID_*` signing secrets exist; releases only ever come from main. |
| D-27 | Game difficulty is high from game 1 | The sponsor asked for a harder opponent. The adaptive opponent (D-25) now starts **500 Elo points above** the player's rating (was 300) and never drops below **+300** (was +100). A win raises it by **150** points (was 100), a draw by 20, a loss lowers it by only **25** (was 40). So a player around 1600-2000 meets a strong opponent from the first game and reaches Master after two wins in a row and Hard-Apex after four. The opponent also thinks longer (up to 2 s per move, Master 1.5 s; the clock still caps it at 1/30 of the time left). Master and Apex are not Elo-limited, so no fake cap is stored for them. Post-game analysis always runs at full engine strength. No schema change; the Section 0 invariants (no takeback, no hints, no engine output in live games) are unchanged. | Sponsor decision, 9 Dec 2026 |
| D-29 | Lighter start instead of the heavy Level check | The old Level check (4 games of 15+10, about 2 hours, before any plan) is replaced. **(1) Day one:** the player's self-reported Lichess Rapid rating (the seed, default 1608) is the working rating and the plan is available at once; the rating is marked **provisional** (a `±` and the word "provisional" on Today and Progress). **(2) Short, optional Level check** (about 15 minutes): the existing ~10 s speed test + about **18** adaptive puzzles (was 30), giving a puzzle rating. It is skippable (Today shows one quiet line, *Start* / *Hide*; Progress always lists it). The rating blends seed and puzzle result through the **existing estimator and prior**: the seed counts as `PRIOR_GAMES` (2) virtual draws and the puzzle result as **one** virtual draw against the puzzle rating, so the seed outweighs the puzzle result 2:1 (a puzzle rating is not a game rating); no new formula. **(3) Refined by the first normal Sparring games:** the first **4-6** finished standard Sparring games (same rule as D-25/D-27: standard start, ladder engine, derived from the games table, no stored state) are the assessment games; each adds one real result against the opponent's strength to the same estimator. The rating stays provisional until 4 such games exist; the first 6 refine it, later games leave it to the monthly re-calibration. **Minimum length:** a game counts only if the player made at least **10 moves**, unless it ended by checkmate or on the clock (the same 10-move idea as the plan-step rule of PM-08; the constant `MIN_PLAYER_MOVES` is shared). Games against the uncapped Master / Apex steps count as games but, having no fake cap (D-27), add no strength evidence. **(4) Today never forces a Level check:** the big button goes to the plan from day one. **The 30-day baseline clock starts at the first plan day** (first time today's plan is opened), not after a Level check; an optional Level check later does not move it. The old assessment-games screen and the per-game engine cap it passed (`nextAssessmentCap`) are gone from the screen (the opponent now always comes from the adaptive opponent, D-25/D-27; the domain helper stays, unused by the UI). **Monthly re-calibration** runs 30 days after the last completed run, or, for a player who skipped the Level check, 30 days after the first plan day, once at least 4 real Sparring games exist; so skipping the Level check never freezes the rating. Once a monthly run is completed (or 30 days have passed since the first plan day) the first-games refinement stops, so it can never discard a monthly result. A repeated Level check blends its puzzle result into the current rating (it never resets it to the self-reported seed) and does not count the games twice. No schema change; the Section 0 invariants (no takeback, no engine output in live games, no LLM, network allowlist) are unchanged. | Sponsor decision, 9 Dec 2026 |

---

## 0. CLI AGENT EXECUTION DIRECTIVES (READ FIRST)

If you are an autonomous CLI coding agent reading this file, treat this document as the **single source of truth**. It supersedes Grandmaster Forge v2.0, Championship Chess Trainer BRD v1.1, and v3.0 of this document. Follow these non-negotiable invariants across every commit:

1. **Zero-Cost, On-Device Invariant:** The product is a single **Android app** with **no backend server, no paid service, and no paid SDK**. All storage is on-device (SQLite). All engines run on-device. The only network calls allowed are to free, documented Lichess endpoints (Section 5.2), to the project's own free GitHub Releases page for optional larger puzzle packs (FR-TAC-01), and to the user-chosen location for backup files (Android share sheet / Storage Access Framework). Never add a dependency that needs a paid account, API key with billing, or hosted infrastructure.
2. **Zero Takeback Invariant (Hard Lock):** NEVER implement an undo, takeback, or move-reversal control or code path in Coaching Mode, any tournament mode (full list in Section 5.1: Sparring, Torture, Fatigue, Bridge, Calibration, Chaos, Line-Test, Swindle, Conversion, bot bridge), Endgame practice, or any rated drill. Each committed move is written to SQLite in a transaction **before** the engine reply is requested. Killing the app, rebooting, or crashing MUST resume the exact active FEN and clocks, with no lost or duplicated moves. Clocks freeze whenever the app leaves the foreground and resume on return (D-17); each pause is logged. Deleting an active game is impossible (DB trigger) — the only exits are finishing, resigning, or a draw. **Scope:** play only — post-game review allows full free navigation, variations and position setup (FR-RULE-05).
3. **Hallucination-Proof Coaching Invariant (Templates Only):** There is **no LLM client, LLM API call, or on-device language model anywhere in the codebase**. Every move, line and claim shown by the 4-Layer Coach originates from deterministic engine analysis plus deterministic feature extraction, rendered through curated templates, and passes the post-render legality verifier.
4. **Lichess Hostname & Auth Separation:** Opening Explorer calls go to `https://explorer.lichess.org` **with the player's OAuth bearer token**; core API / OAuth / Cloud Eval to `https://lichess.org`; tablebase to `https://tablebase.lichess.ovh`. The OAuth token is stored only in Android encrypted storage (Keystore-backed); never in plain SQLite, logs, backups, or the WebView's localStorage. Use native HTTP (not WebView `fetch`) for Lichess calls.
5. **Live-Game Separation Invariant (Fair Play):** The app exposes NO engine output for any position from a game against a human in progress, and contains no feature that could feed analysis into live human play (no overlay, no board-scanning, no clipboard FEN analysis of live games). The bot-sparring bridge (FR-LICH-09) may only connect to Lichess **bot** accounts.
6. **Offline-First Invariant:** Play, drills, review, SRS, Woodpecker and coaching must work with the phone in airplane mode. Lichess features degrade gracefully with a clear message; nothing in the training core blocks on network.
7. **Build Incrementally Against Gates:** Execute **Section 10** strictly in order (`M1` → `M8`). Do not advance until all checks for the current milestone pass.
8. **Licensing Invariant:** Stockfish and Lc0 are GPLv3. Because the APK bundles engine binaries, the app's source must be made available to anyone who receives the APK (simplest: keep the whole app open-source under GPLv3 and include an About screen with licences and a source link). Check the licence of any neural-network weights before bundling. Before the APK is shared with anyone other than the player, do a licence check using free resources (GPL FAQ, project licence files); no paid legal review (D-12).

---

## 1. EXECUTIVE VISION & BUSINESS REQUIREMENTS

### 1.1 Strategic Objective
Build a tournament-grade, adversarial chess training app ("Digital GM Second & Combat Lab") that runs on the player's Android phone at zero running cost, for a competitive player currently rated **~1608 Lichess Rapid**, preparing for national-level events with international ambition. It enforces over-the-board (OTB) discipline, provides a ladder of sparring engines up to unbeatable, delivers plain-language mistake autopsies without takebacks, integrates with free Lichess services, and deploys intensive remediation for his two primary weaknesses: **Opening Theory/Discipline** and **Middlegame Strategic Execution**.

This is a **training system, not a playing site**: human games stay on Lichess and OTB; the app turns his games and drills into structured, measurable improvement.

### 1.2 Users
| Role | Who | Access |
| :--- | :--- | :--- |
| **PLAYER** | The competitive player (adult, Android phone) | The only user. Full use of every module; owns all data on his device. |

There is no multi-user access, no viewer role, and no account system beyond optional Lichess sign-in (D-07, D-13).

### 1.3 Success Measures — Baseline-First (Proposed Targets)

**Rule:** Days 1–30 are a **Baseline Period**. The app measures every KPI below without judging it. At day 30 the Readiness Engine proposes recalibrated targets from the measured baseline; accepted values are stored in `kpi_targets` with an audit trail. The numbers below are **proposed starting targets sized for a ~1600 Rapid player**, drawn from training heuristics — not validated norms.

| KPI ID | Focus Area | Proposed Starting Target (recalibrated at Day 30) | Telemetry Source |
| :--- | :--- | :--- | :--- |
| **BO-01** | Opening Retention | $\ge 90\%$ first-try recall of the active repertoire in weekly SRS drills within 3 months of calibration. | `srs_review_log` |
| **BO-02** | Opening Outcome | Eval at Move 15 no worse than $-0.50$ (from his side) in $\ge 70\%$ of Rapid/Classical games, with $\ge 60\%$ clock remaining. | `games` |
| **BO-03** | Middlegame Precision | $\ge 40\%$ fewer middlegame (Moves 13–35) Blunders per game and a falling middlegame ACPL trend vs. baseline. | Post-game autopsy |
| **BO-04** | Recurring Mistakes | Top-3 recurring mistake themes each fall by $\ge 50\%$ in frequency within 120 days. | `coaching_autopsies`, `mistake_journal` |
| **BO-05** | Calculation | $\ge 70\%$ first-attempt accuracy on 3-to-5-ply blind calculation trees at his level; auto-steps toward 5–7 ply after 2 sustained weeks. | `middlegame_attempts` |
| **BO-06** | Time Discipline | $0$ Impulsive-Blitz flags per Rapid/Classical game on critical positions (Section 3.2). | `game_moves.time_flag` |
| **BO-07** | Defence & Conversion | Convert $\ge 80\%$ of $+2.0$ positions vs. Club+; hold $\ge 25\%$ of Asymmetric Torture starts past Move 40 vs. Club+ (step opponent up as targets are met). | `games` (source `IN_APP_TORTURE` / `IN_APP_CONVERSION`) |
| **BO-08** | OTB Discipline | $0\%$ takeback rate; $100\%$ hidden-eval compliance in tournament-mode games. | Hardcoded lock |
| **BO-09** | Consistency | Daily plan completion $\ge 5$ days/week. | `training_sessions` |
| **BO-10** | Rating Trend | Positive Lichess Rapid/Classical rating trend over each rolling 90 days (reported, not promised). | `rating_history` |

**Honest limit:** No training app can guarantee national or international wins; this one commits to what it can control — retention, accuracy, mistake recurrence, time discipline, consistency — reported honestly. Lichess ratings do not map 1:1 to AICF/FIDE; calibration (FR-PLAY-03) establishes his working level.

### 1.4 Core Functional Scope (7 Combat Pillars)

#### Pillar 1 — Multi-Engine Adversarial Gauntlet

**1a. The Difficulty Ladder (4 steps).** Hard is the benchmark; lower steps exist because improvement research favours sparring near the player's level.

| | Sparring (1) | Club+ (2) | Master (3) | Hard (4) |
| :--- | :--- | :--- | :--- | :--- |
| **Engine** | Human-like: Maia-style human-move network run on-device **on phones that pass the first-run benchmark** (Section 3.9); otherwise Stockfish with `UCI_LimitStrength` / `UCI_Elo` near his calibrated level. Adapts monthly. | Stockfish, strength-limited well above his calibrated rating | Stockfish at titled-player strength, no handicap | **Apex:** full-strength on-device Stockfish NNUE (max threads/hash the phone allows); **refuses passive draws via the orchestrator's draw-avoidance rule** (Section 3.9 — modern Stockfish no longer has a Contempt option); Syzygy probing via Lichess tablebase when online, **non-blocking** (Section 3.9) |
| **Purpose** | Realistic games he can win and lose | Stretch games that punish sloppy play | Serious test games | Benchmark where winning is not the expectation |
| **Hints / undo** | None in tournament-mode games | None | None | None, ever |
| **Progress measure** | Score & accuracy trend | Accuracy under pressure | Score trend vs. fixed bar | Resistance quality: accuracy, defensive resources found, resistance length |

**1b. Specialist Modes:**
- **Positional Boa:** long-term squeezing and prophylaxis. Runs Lc0 on-device **on phones that pass the first-run benchmark**; otherwise uses Stockfish with positional settings and is labelled "Boa (Stockfish)". No GPU servers (D-12).
- **Practical Nightmare:** Multi-PV orchestrator choosing objectively sound moves ($\Delta \le 0.25$ pawns) that maximise human-error probability (Section 3.3). Strength-cappable to any ladder step.
- **Asymmetric Torture:** start down material, with crippled structures, or must-win scenarios; opponent from the ladder (default Club+).

**1c. Iron-Discipline Lock:** zero undo; optional Touch-Move; clocks always on with presets (`90+30`, `90/40+30+30`, `25+10`, `15+10`, custom), Classical emphasised.

**Tournament-rule requirements:**
- **FR-RULE-01:** No takeback, undo, or reverse-move control exists once a training game starts (play only).
- **FR-RULE-02:** Optional touch-move mode: a touched piece must be moved when it has a legal move.
- **FR-RULE-03:** Clocks always on, with presets for his target events, Classical emphasised.
- **FR-RULE-04:** Two feedback contexts kept distinct — tournament-mode games lock all feedback until the end; Coaching Mode and teaching drills give immediate feedback after each committed answer (Pillar 2).
- **FR-RULE-05:** After the game ends, review gives full replay: free navigation, takebacks inside analysis, position setup, engine lines. The no-takeback rule never limits post-game review.

**Engine requirements:**
- **FR-PLAY-01:** Play at four ladder levels; levels below Hard calibrate to his assessed rating and re-calibrate monthly.
- **FR-PLAY-02:** Hard mode: maximum on-device strength, no hints/lines/undo; reports resistance metrics so losing still produces a signal. Hard is a benchmark, not the default.
- **FR-PLAY-03:** Lighter start (D-29): a provisional rating from the self-reported 1608 from day one; an optional ~15-minute Level check (device benchmark + about 18 adaptive puzzles); refinement over the first 4-6 real Sparring games (at least 10 player moves unless checkmate or clock). The device benchmark sets starting levels and engine time budgets.
- **FR-PLAY-04:** All engines run on-device; every mode works offline.
- **FR-PLAY-05:** Specialist modes are available from the Arena and can be paired with any ladder strength cap.

#### Pillar 2 — Real-Time 4-Layer "GM Second" Coaching & Root-Cause Backtracker

**Two feedback contexts (FR-RULE-04):**
- **Tournament-mode games** (Sparring, Torture, Fatigue, Bridge, Calibration, Chaos, Line-Test, Swindle, Conversion, Lichess bot bridge): no eval, hints or lines until the game ends.
- **Coaching Mode and teaching drills** (incl. endgame curriculum practice, SRS, puzzles, middlegame exercises): feedback immediately after each committed move/answer; Coaching Mode pauses on every Inaccuracy, Mistake or Blunder (never allowing takeback).

**Outputs (4 layers, plain language for a ~1600 player, from templates):** (1) Tactical Refutation + red arrows, (2) Positional/Strategic Law Violated, (3) Missed Prophylaxis, (4) Superior Plan + green arrows.

- **FR-COACH-01:** Every move in a training game is graded against the engine; Inaccuracies, Mistakes and Blunders flagged by win-probability thresholds (Section 3.1).
- **FR-COACH-02:** Each flagged move gets a plain-language explanation — what it allows or abandons, the motif, the correct plan — with a short engine-verified variation (DecodeChess as the reference depth).
- **FR-COACH-03:** Explanations come **only** from engine-verified analysis and curated deterministic templates. No LLM or generative text of any kind.
- **FR-COACH-04:** Every **Inaccuracy, Mistake and Blunder** ($\Delta W \ge 7\%$, D-15) — from in-app games, imported Lichess games and imported OTB games — becomes a review puzzle in his **Mistake Journal**, tagged by theme and phase.
- **FR-COACH-05:** The journal feeds spaced repetition; each item resurfaces at growing intervals until solved cleanly **3 times in a row** (D-03).
- **FR-COACH-06:** Shown variations are checked at the agreed depth (default $d \ge 20$, or the device budget for that mode); near-equal top moves ($\Delta W < 3.0\%$) are presented as a judgment call; automated sampling audits accuracy before release.
- **FR-COACH-07:** Read-Only Consequence Sandbox: step through the punishment line, then continue from the committed (blundered) FEN.
- **FR-COACH-08:** Post-game Root-Cause Backtracker traces back 3–6 moves from terminal blunders (Section 3.5).
- **FR-COACH-09:** Deep post-game analysis runs in the background on the phone (Android foreground service with progress notification) and uses Lichess Cloud Eval when online to save battery/time.

#### Pillar 3 — Dedicated Opening Warfare Lab (Weakness #1)
- **FR-OPEN-01: Multi-Arsenal Repertoire Manager, all active from day one (D-08):** Classical Primary, Sharp Must-Win, Bulletproof Solid, Surprise Sideline — per colour. White arsenals cover all first moves; each Black arsenal covers **Black vs 1.e4** and **Black vs 1.d4 / 1.c4 / 1.Nf3**. Versioned in one place; drilled in parallel with the Primary arsenal weighted highest (Section 3.6).
- **FR-OPEN-02: Concept-First Briefing Cards** (pawn breaks, ideal piece squares, good/bad trades, king safety, opponent threats, target endgames) shown before a new line is drilled.
- **FR-OPEN-03:** Every line links to typical middlegame plans, pawn breaks, and model games.
- **FR-OPEN-04: SRS trainer** (FSRS/SM-2) with opponent deviations and **Out-of-Book Shock Injection** (default 28%, 0–50%, Moves 6–14). No undo on wrong moves.
- **FR-OPEN-05:** Opening Explorer statistics (masters, Lichess, player DBs; authenticated; cached on-device) when online.
- **FR-OPEN-06: Post-game opening debrief** (first deviation, who deviated, book move and idea) and a **blitz line-testing mode**.
- **FR-OPEN-07: Trap & Anti-Theory Alerts** for lines in his repertoire.
- **FR-OPEN-08: Human-Killer Novelty Lab:** scans an ECO subtree to depth 14 for sound lines ($\pm 0.20$) scoring $> 60\%$ in human play in a rating band relative to his level (default his level to +400 — proposed). Runs as a rate-limited background job (online only).
- **FR-OPEN-09: Opponent Scouting & Kill-Dossier:** from an opponent's Lichess username (online) or pasted/imported PGN (offline) → a targeted 30-minute pre-round Kill-Prep drill set.
- **FR-OPEN-10: Opening-to-Middlegame Bridge:** 15-move no-takeback sparring from where theory ends.
- **FR-OPEN-11: Repertoire sync via Lichess Studies** (two-way, online, conflicts shown to the player).

#### Pillar 4 — Dedicated Middlegame Crucible (Weakness #2)
- **FR-MID-01:** 12 Core Pawn Structure Playbooks, prioritising structures his repertoire produces.
- **FR-MID-02:** GM Solitaire / Guess-the-Move on annotated model games (Moves 12–38) from his ECO set, scored on move and stated plan.
- **FR-MID-03:** Deep-Tree Blind Visualisation Gym (dragging disabled; 3-to-6-move trees stepping up; optional 60 s Fading Board). Answer committed before feedback.
- **FR-MID-04:** 5 Elite Pillars positional sets: Prophylaxis prompt, Pawn Structures & Breaks, Dynamic Imbalances & Sacrifices, Piece Improvement / Weak Squares / Bad-Trade Avoidance, Advantage Conversion & Attack vs. Defence.
- **FR-MID-05:** Only-Move Sudden-Death Gauntlet ($\Delta \ge 250$ cp to 2nd best), banded to his level.
- **FR-MID-06:** Chaos & Material-Imbalance Arena (non-standard ratios: Q vs R+B+P, 2R vs Q, opposite-side castling storms).
- **FR-MID-07:** Weekly middlegame assessment feeds the diagnosis and next week's plan.
- **FR-MID-08: Curated content dependency:** model games, structure guides, annotations and coaching templates are curated content written by Claude (D-18), with recorded source/licence, and must pass build-time engine verification (Section 3.10) before they ship in the app (`content_items`); the player can report any explanation from inside the app. Prefer public-domain/CC0 sources (old master games, the Lichess databases) to keep cost at zero.

#### Pillar 5 — Tournament Warfare, Clock & Cognitive Stamina
- **FR-TOUR-01:** Move-time vs. Position Complexity Index telemetry (Impulsive Blitzing, Time Sink-Holes).
- **FR-TOUR-02:** Round-7 Fatigue Gauntlet: full classical game then a 20-minute Only-Move sprint.
- **FR-TOUR-03:** Swindle / Anti-Tilt Lab ($-3.0$ to $-5.5$) and Clutch Conversion Lab ($+1.3$ to $+2.2$).
- **FR-TOUR-04:** Tournament Countdown Mode adjusts training volume and focus in the weeks before a target event (taper, opening-prep emphasis, rest days).

#### Pillar 6 — Tactics & Endgame Suite
- **FR-TAC-01: Rated puzzle ladder** from the CC0 Lichess puzzle database (6,193,530 puzzles as of 11 Nov 2026). The app ships a **rating-sliced on-device SQLite puzzle pack** built at build time (default slice: ratings 1000–2400, size configurable); optional larger slices are pre-built by the same tool and published on the project's free GitHub Releases page for in-app download (never built on the phone). No server needed.
- **FR-TAC-02:** Motif-targeted drilling weighted to themes his games show him missing.
- **FR-TAC-03: Woodpecker Cycle Engine (D-04):** immutable 300–800 sets near his level; $28 \to 14 \to 7 \to 4 \to 2 \to 1$ day cycles; 48–72 h cooldown; permanent failed-puzzle set.
- **FR-TAC-04:** Blind-Submission Multi-Branch Tactics at/above a configurable threshold (default 2200).
- **FR-TAC-05:** Daily 15-minute tactics warm-up.
- **FR-TAC-06: Mistake-to-SRS Pipeline:** the Mistake Journal (FR-COACH-04) drills until each item is solved 3 consecutive times.
- **FR-END-01:** Endgame curriculum with play-vs-engine. Curriculum positions with ≤ 7 pieces are verified against Syzygy **at build time** (via the free Lichess tablebase API) and the results ship inside the app, so they work offline; live practice positions are probed online when available; anything not tablebase-verified is labelled as engine/literature-verified.
- **FR-END-02: Syzygy Endgame Torture** with exact DTZ feedback (online; offline uses pre-verified curriculum positions only).
- **FR-END-03:** Decomposition drills from his own repertoire's endgames.
- **FR-END-04:** Practical endgame sparring scored on conversion speed, fortress recognition, 50-move awareness.
- **FR-END-05:** Exact draw rules: 50-move (claimable), 75-move (automatic), threefold (claimable), fivefold (automatic); DTZ-aware advice flags 50-move-rule draws.

#### Pillar 7 — Lichess Integration, Plans, Analytics & Backup

**Free Lichess services used (all optional; app works without them):** OAuth2 PKCE sign-in; games export (`/api/games/user/{username}`); Cloud Eval (`/api/cloud-eval`); Opening Explorer (`explorer.lichess.org`, authenticated); Tablebase (`tablebase.lichess.ovh`); Studies import/export; Board API + Challenges (bot sparring).

- **FR-LICH-01:** Sign in with Lichess (OAuth2 PKCE public client, app-link/custom-scheme redirect), minimum scopes.
- **FR-LICH-02:** Import of his Lichess games each time the app opens and on a daily Android background job (WorkManager, unmetered network preferred), analysed and folded into diagnosis.
- **FR-LICH-03:** Position lookups use Lichess Cloud Eval first (online), then the on-device engine. (Lichess's External Engine API is **not used**: it needs an always-on engine provider, which conflicts with D-12/D-13.)
- **FR-LICH-04:** Opening Explorer (authenticated) and Tablebase lookups, cached in SQLite.
- **FR-LICH-05:** Manual PGN import for OTB games (file picker, paste, or share-to-app), optional clock times.
- **FR-LICH-06:** Respect Lichess limits: one request at a time globally; on HTTP 429 wait a full 60 s then back off exponentially; prefer bulk/cached data.
- **FR-LICH-07:** Live-game separation is absolute (Invariant 5).
- **FR-LICH-08:** Repertoire ↔ Lichess Studies sync (two-way, conflicts surfaced).
- **FR-LICH-09:** Bot sparring bridge from his normal Lichess account to Lichess **bot** accounts via the Board API (`board:play`) and challenges (`challenge:write`); never upgrade his account to BOT; all in-app analysis locked during the game.
- **FR-LICH-10:** Export any game as annotated PGN (`[%eval]`, `[%clk]`, `[%cal]`, Root-Cause notes), optionally pushed to a Lichess study.
- **FR-PLAN-01:** Weekly plan generator weighted to opening and middlegame until those assessments stabilise.
- **FR-PLAN-02:** Daily session: tactics warm-up → focused module → sparring game → review.
- **FR-PLAN-03:** Tournament Countdown Mode (= FR-TOUR-04), with optional Android reminder notifications.
- **FR-STAT-01:** Phase-level accuracy trends.
- **FR-STAT-02:** Recurring-mistake report (Root-Cause Pareto).
- **FR-STAT-03:** Repertoire retention (per arsenal and per line — a line = root-to-leaf path, computed from `srs_review_log`), puzzle rating, sparring accuracy, and Lichess rating trends.
- **FR-STAT-04:** War Room dashboard on the phone (Section 6.3) and a self-report export (PDF/Markdown) he can keep or share himself.
- **FR-DATA-01: Backup & Restore:** one-tap export of the full database (and repertoire PGNs) to a single backup file saved wherever he chooses (e.g., Google Drive via the Android share sheet / Storage Access Framework); one-tap restore on the same or a new phone. The Lichess token is never included in the backup.
- **FR-DATA-02:** Optional automatic weekly backup reminder.
- **FR-DATA-03:** One-tap "delete all data" (with confirmation), which also signs out of Lichess and erases the Keystore token.
- **Note on device switches:** Source B's "resume across device switches" is replaced by backup/restore, because there is no server (D-07, D-12).

### 1.5 Non-Goals
- Not a human-vs-human playing server.
- Not a replacement for a human coach.
- No lessons, video or authored courses (D-16) — structured practice only.
- No progress view or account for anyone other than the player (D-07).
- No iPhone/iOS version, no Play Store listing (D-14).
- No backend server, cloud database, or paid service of any kind (D-12, D-13).
- Not a social platform (no profiles, chat, leaderboards).
- Not a promise of titles or results.
- No LLM or generative AI anywhere (D-02).

### 1.6 The Training Loop
1. **Import & analyse** recent games (Lichess + OTB PGN).
2. **Diagnose** recurring mistakes by theme and phase, ranked by points lost.
3. **Assign** targeted drills, weighted to this week's diagnosis.
4. **Spar** under tournament rules.
5. **Review** every flagged move with a plain-language, engine-verified explanation.
6. **Resurface** past mistakes until each is solved cleanly 3 times in a row.

---

## 2. SYSTEM ARCHITECTURE & TECH STACK (ON-DEVICE, ZERO COST)

### 2.1 Architecture in One Picture
```text
┌──────────────────────── Android phone (everything runs here) ────────────────────────┐
│  WebView UI (React + chessground)                                                     │
│     │  typed calls                                                                    │
│  Domain services (TypeScript): orchestrator · coach templates · SRS · Woodpecker ·   │
│     complexity · root-cause · plans · readiness · dossier · draw rules               │
│     │                         │                              │                       │
│  SQLite (all data)      Engine plugins (Kotlin)        Lichess client (native HTTP,   │
│                         · Stockfish arm64 (UCI)        one-at-a-time queue, token in  │
│                         · Lc0/Maia (per-phone, auto)   Android Keystore)              │
│                         · stockfish.wasm fallback                                     │
│  Android WorkManager (daily Lichess import) · Foreground service (long analysis)      │
└───────────────────────────────────────────────┬──────────────────────────────────────┘
                                                │ optional, free, online only
                            lichess.org · explorer.lichess.org · tablebase.lichess.ovh
```

### 2.2 Pinned Technology Stack
| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **App shell** | Capacitor (Android only), min Android 10 / API 29, target latest stable API (D-19) | Reuses Forge's web UI stack inside a native Android app; free to build and sideload. |
| **UI** | React 19, TypeScript, Vite, Tailwind CSS, Zustand | Static bundle (no server rendering needed); strict types. |
| **Chess UI & rules** | `chessground` (Lichess board), `chessops` or `chess.js` | 60 FPS board, arrows/circles, legal-move generation, FEN/PGN, draw-rule state. |
| **Primary engine** | Native **Stockfish** (latest NNUE) arm64 binary in a Kotlin Capacitor plugin, UCI over stdin/stdout. Package the binary as `lib*.so` in `jniLibs` and enable `extractNativeLibs` / legacy packaging so Android extracts it to an executable location. | Full strength on-device; threads/hash set from the device benchmark. |
| **Fallback engine** | `stockfish.wasm` in a Web Worker (single-threaded build) | Used if the native plugin fails; same UCI contract. Multi-threaded WASM needs cross-origin isolation, which is awkward in a WebView, so the fallback is accepted as weaker. |
| **Human-like & positional engines** | Lc0 arm64 build or ONNX Runtime Mobile with Maia-style weights — integration path chosen by the M1 spike; **switched on per phone** by the first-run benchmark | On phones below the threshold: Sparring falls back to Stockfish `UCI_LimitStrength`/`UCI_Elo`; Boa falls back to Stockfish positional settings. |
| **Storage** | SQLite (`@capacitor-community/sqlite` or equivalent), schema in Section 4 | All data on-device; single file is easy to back up and restore. |
| **Secrets** | Android Keystore-backed encrypted storage for the Lichess OAuth token | Token never in SQLite, logs, backups, or WebView storage. |
| **Network** | Native HTTP (CapacitorHttp) with one global request queue | No CORS issues; enforces Lichess one-request-at-a-time rule. |
| **Background work** | Android WorkManager (daily import) + a foreground service with a progress notification (long analysis, Novelty Lab, dossiers) | Survives app backgrounding; respects battery. |
| **Coaching text** | Deterministic templates authored in `content/templates/`, verified and packed into the app | No LLM; works offline (D-02). |
| **Build host & CI** | GitHub Actions on standard `ubuntu-latest` runners in the public repo (D-20): Node + Android SDK/NDK + Gradle; emulator tests via KVM-accelerated **x86_64** system images. Arm64 engine binaries cannot run on these emulators, so arm64-specific checks (native Stockfish/Lc0 speed and correctness on real hardware) are done in the M8 player smoke test on his phone. | Free; reproducible; no local computer needed. |
| **Build-time tools** | Node/TypeScript scripts run in the same CI workflow | Build the puzzle pack, openings data, curated content, and tablebase-verified endgame curriculum before packaging. |
| **Distribution** | Signed release APK attached to a GitHub Release, sideloaded (free) | No Play Store fee (D-14). |
| **Version pinning** | Every tool and engine is pinned to an exact version in M1 and recorded in `docs/VERSIONS.md`: Node, package manager, Capacitor, JDK, Android Gradle Plugin, compile/target SDK, NDK; Stockfish (official release asset or source tag built with the NDK for arm64-v8a and x86_64) with SHA-256; `stockfish.wasm` package + version; Lc0 build and Maia weights source + licence + SHA-256. CI fails if a checksum does not match. | Same input → same APK. |
| **Release signing** | Release keystore generated once in M1; stored only as encrypted GitHub Actions secrets, never in the repo; one backup copy kept by the sponsor (e.g., in his Google Drive) | Losing the key means future updates require uninstall → data loss unless backed up. |

### 2.3 Repository Layout
```text
grandmaster-forge/
├── app/                                  # Vite + React + TypeScript UI and domain logic
│   ├── src/
│   │   ├── screens/
│   │   │   ├── WarRoom/                  # Dashboard, trends, readiness, self-report export
│   │   │   ├── Calibration/              # Device benchmark, assessment games, puzzle test
│   │   │   ├── Plan/                     # Daily session, weekly plan, Tournament Countdown
│   │   │   ├── Play/                     # Ladder Arena, Specialist Modes, Torture, Bot bridge
│   │   │   ├── Openings/                 # Arsenals, SRS, Debrief, Line-Test, Novelty Lab, Scouting
│   │   │   ├── Middlegame/               # Blind Gym, 5 Pillars, GM Solitaire, Only-Move, Chaos
│   │   │   ├── Tactics/                  # Puzzle ladder, Woodpecker, Mistake Journal, warm-up
│   │   │   ├── Endgames/                 # Curriculum, Syzygy Torture, Decomposition, Conversion
│   │   │   ├── Review/                   # Free post-game replay & autopsy
│   │   │   └── Settings/                 # Lichess sign-in, backup/restore, licences/About
│   │   ├── components/
│   │   │   ├── board/IronChessboard.tsx  # chessground wrapper: zero-undo, touch-move, fading, sandbox
│   │   │   ├── coaching/                 # AutopsyCard.tsx, ConsequenceSandbox.tsx
│   │   │   └── charts/                   # PhaseRadar, ComplexityClockPlot, StaminaCurve, Pareto
│   │   ├── engine/
│   │   │   ├── engineBridge.ts           # Native plugin ↔ WASM fallback, single UCI interface
│   │   │   ├── orchestrator.ts           # Ladder, Practical Nightmare, Boa, strength caps, budgets
│   │   │   └── benchmark.ts              # Device speed test → per-mode budgets
│   │   ├── domain/
│   │   │   ├── complexityIndex.ts        # Win%, mistake tiers, near-equal, PCI
│   │   │   ├── featureExtractor.ts       # Tactical & positional detectors
│   │   │   ├── coachTemplates.ts         # 4-layer renderer + SAN legality verifier
│   │   │   ├── rootCause.ts
│   │   │   ├── drawRules.ts
│   │   │   ├── srsScheduler.ts           # FSRS/SM-2 + Shock Injection
│   │   │   ├── woodpecker.ts
│   │   │   ├── calibration.ts
│   │   │   ├── dossier.ts
│   │   │   ├── planGenerator.ts
│   │   │   └── readinessEngine.ts
│   │   ├── data/
│   │   │   ├── db.ts                     # SQLite access, transactions, migrations runner
│   │   │   ├── migrations/001_initial.sql
│   │   │   ├── backup.ts                 # Export/restore single backup file (no token)
│   │   │   └── repositories/             # One module per table group
│   │   ├── lichess/
│   │   │   ├── oauth.ts                  # PKCE, Keystore token storage
│   │   │   ├── queue.ts                  # Global one-at-a-time queue + 429 backoff
│   │   │   ├── explorer.ts · cloudEval.ts · tablebase.ts · gamesSync.ts · studies.ts · botBridge.ts
│   │   └── generated/                    # Built from content/ by tools (never hand-edited)
│   └── tests/                            # vitest unit + Playwright (Vite build in desktop Chromium, WASM engine/mocks)
├── android/                              # Capacitor Android project
│   └── app/src/main/
│       ├── java/.../StockfishPlugin.kt   # Spawns lib stockfish, UCI pipes
│       ├── java/.../Lc0Plugin.kt         # Loaded only on phones that pass the benchmark
│       ├── java/.../AnalysisService.kt   # Foreground service for long jobs
│       ├── java/.../LichessSyncWorker.kt # WorkManager daily import
│       └── jniLibs/{arm64-v8a,x86_64}/   # libstockfish.so (+ liblc0.so); x86_64 for emulator testing
├── tools/                                # Build-time only (never shipped)
│   ├── build_puzzle_pack.ts              # CC0 puzzle CSV → rating-sliced SQLite pack
│   ├── build_openings.ts                 # lichess-org/chess-openings ECO data
│   ├── verify_endgames.ts                # Probes Lichess tablebase, stores verified results
│   ├── verify_content.ts                 # Legality, engine agreement, eval wording, tablebase, licence (Section 3.10)
│   └── build_content.ts                  # Packs content that passed verify_content.ts into app/src/generated
├── content/                              # Single source of truth for all curated content incl. coaching templates (content/templates/)
├── .github/workflows/                    # build.yml (lint, unit, verify_content, APK), emulator.yml (instrumented tests), release.yml
├── docs/VERSIONS.md                      # Pinned versions + SHA-256s
├── LICENSES/                             # GPLv3 + third-party notices
└── README.md                             # Build, sign, and sideload instructions
```

---

## 3. MATHEMATICAL MODELS & CORE ALGORITHMS (IMPLEMENTATION SPEC)

### 3.1 Win Probability & Mistake Classification
Use the Lichess-calibrated logistic win-probability model to prevent centipawn distortion in already winning ($+6.0$) or losing ($-6.0$) positions.

Given centipawn evaluation $c$ (from the moving player's perspective, clamped to $[-1000, 1000]$; forced mate in $n$ mapped to $\pm 1000$):
$$W(c) = 50 + 50 \cdot \left(\frac{2}{1 + e^{-0.00368208 \cdot c}} - 1\right)$$

Win-probability drop for move $m$ (best pre-move eval $c_{\text{best}}$ vs. post-move eval $c_{\text{played}}$):
$$\Delta W = \max\left(0,\; W(c_{\text{best}}) - W(c_{\text{played}})\right)$$

**Mistake Classification Thresholds:**
- **Best / Excellent:** $\Delta W < 3.0\%$
- **Good:** $3.0\% \le \Delta W < 7.0\%$
- **Inaccuracy:** $7.0\% \le \Delta W < 12.0\%$
- **Mistake:** $12.0\% \le \Delta W < 22.0\%$
**Rule:** $\Delta W$ alone decides the tier; CPL is stored and shown for information only. The same $\Delta W \ge 7\%$ trigger is used everywhere (coach, journal, analytics).
- **Blunder:** $\Delta W \ge 22.0\%$ OR turning a forced mate into a non-winning eval OR dropping a tablebase win into a loss. (A win dropped to a draw is graded by $\Delta W$ and is always flagged by DTZ feedback, FR-END-02.)

**Near-Equal Rule (FR-COACH-06):** If $W(c_{\text{PV1}}) - W(c_{\text{PV2}}) < 3.0\%$ and the played move is PV2 (or within that band), it is never flagged as a mistake, and coaching text for that position must present both moves as a judgment call.

### 3.2 Position Complexity Index (PCI: 0 to 100)
Computed for every move to drive the **Practical Nightmare Engine** and **Clock-vs-Complexity Telemetry**.

Run Multi-PV analysis ($k = 5$) from the side to move:
1. **Corridor Narrowness:** $S_{\text{narrow}} = \min\left(100,\; 2.8 \cdot \left(W(c_1) - W(c_2)\right)\right)$
2. **Tactical Tension:** $S_{\text{tension}} = \min\left(100,\; 12 \cdot N_{\text{checks}} + 10 \cdot N_{\text{captures}} + 15 \cdot N_{\text{hanging\_or\_pinned}}\right)$ (legal checks, legal captures with positive/neutral SEE, attacked high-value or pinned pieces).
3. **King Danger Asymmetry ($S_{\text{king}}$):** open files near either king, missing pawn-shield squares, attacker unit weight in the $3 \times 3$ king ring, normalised to $[0, 100]$.
4. **Evaluation Instability:** $S_{\text{vol}} = \min\left(100,\; 0.35 \cdot |c_{d=20} - c_{d=8}|\right)$

**Composite:**
$$\text{PCI} = \text{round}\left(0.35 \cdot S_{\text{narrow}} + 0.25 \cdot S_{\text{tension}} + 0.20 \cdot S_{\text{king}} + 0.20 \cdot S_{\text{vol}}\right)$$

**Time-Management Diagnostics:**
- **Impulsive Blitzing Flag:** $\text{PCI} \ge 75$ AND `time_spent_ms < 45000` (Classical) or `< 15000` (Rapid).
- **Time Sink-Hole Flag:** $\text{PCI} \le 25$ AND `time_spent_ms > 420000` (Classical) or `> 120000` (Rapid — proposed default, not in source specs).
- Thresholds are config values and may be recalibrated at Day 30 (Section 1.3).

### 3.3 Practical Nightmare (Anti-Human Complication Engine) Algorithm
When playing **Practical Nightmare**, do NOT blindly return Stockfish's PV #1:

1. Request Multi-PV ($k = 5$, depth $\ge 20$, or the device's time budget if reached first — see NFR-PERF) from Stockfish, yielding $M = \{m_1, \dots, m_5\}$ with evaluations $c(m_i)$.
2. Filter to **Objectively Sound Candidates:**
   $$M_{\text{sound}} = \{m_i \in M \mid c(m_1) - c(m_i) \le 25\text{ cp} \;\land\; W(c(m_1)) - W(c(m_i)) \le 2.5\%\}$$
   *(If $|M_{\text{sound}}| = 1$, play $m_1$ immediately — never sacrifice soundness for cheap tricks.)*
3. For each $m_i \in M_{\text{sound}}$, push $m_i$ to get the opponent's position $P_i$, and compute:
   - $\text{PCI}(P_i)$
   - **Trap Gap** (shallow/deep depths scale down proportionally on slower phones): shallow ($d=6$) vs. deep ($d=18$) search for the human's reply in $P_i$. If $r_{\text{shallow}} \ne r_{\text{deep}}$: $T_i = \max\left(0,\; W(c_{\text{deep}}(r_{\text{deep}})) - W(c_{\text{deep}}(r_{\text{shallow}}))\right)$
   - **Human Blunder Rate $H_i$:** if $P_i$ exists in the cached (authenticated) Lichess Explorer in the rating band nearest the player's calibrated level (proposed default per D-01; Forge v2.0 used 2200+) with $\ge 20$ samples, $H_i \in [0,100]$ = empirical non-best-move rate; else $H_i = 0$.
4. $\text{NightmareScore}(m_i) = 0.45 \cdot \text{PCI}(P_i) + 0.35 \cdot T_i + 0.20 \cdot H_i - 0.8 \cdot \left(c(m_1) - c(m_i)\right)$
5. Play $m^* = \arg\max_{m_i \in M_{\text{sound}}} \text{NightmareScore}(m_i)$.
6. **Strength cap:** when paired with a ladder level below Hard, cap search depth/nodes to that level's budget before step 1.

### 3.4 Hallucination-Proof 4-Layer Coaching Pipeline (Templates Only)
Executed whenever $\Delta W \ge 7.0\%$ — i.e., every Inaccuracy, Mistake, and Blunder — in Coaching Mode, teaching drills, or Post-Game Autopsy:

1. **Step 1 — Deterministic Engine Diff:** capture `fen_before`, `played_uci`, `best_uci`, `best_pv` (top 6 plies), `second_pv` (for the near-equal rule), and `refutation_pv` (top 6 plies after `played_uci`), all at depth $\ge 20$.
2. **Step 2 — Deterministic Feature Extraction (`featureExtractor.ts`, built on `chess.js` / `chessops`):** inspect `fen_before`, `fen_after_played`, and the terminal states of `refutation_pv` and `best_pv` to emit a verified `CoachingFactSheet`:
   ```json
   {
     "error_tier": "BLUNDER",
     "win_prob_drop": 28.4,
     "played_move_san": "Nxd5",
     "best_move_san": "Re1",
     "is_near_equal": false,
     "alternative_moves_san": [],
     "tactical_motifs_allowed": ["FORK", "UNDEFENDED_BACK_RANK", "OVERLOADED_QUEEN"],
     "positional_laws_broken": ["ABANDONED_DARK_SQUARES", "WEAKENED_KING_SHELTER", "BAD_MINOR_PIECE_TRADE"],
     "opponent_threat_before_move": {"uci": "e4e5", "san": "e5", "target_square": "f6"},
     "refutation_line_san": ["Bxd5", "Qxd5", "Qa4+", "Bd7", "Qxd7+"],
     "best_line_san": ["Re1", "Be7", "Bf1", "O-O", "d4"],
     "board_arrows": [
       {"orig": "g2", "dest": "d5", "brush": "red"},
       {"orig": "f1", "dest": "e1", "brush": "green"}
     ],
     "highlighted_squares": ["d5", "d7", "g8"]
   }
   ```
3. **Step 3 — Deterministic Template Rendering (`coachTemplates.ts`):** select one template (Nunjucks/Handlebars-style, bundled in the app) per layer keyed by `(error_tier, motif | law, phase)` and populate it only with values from the `CoachingFactSheet`. Templates are written in plain language for a ~1600 player (short sentences, every chess term explained in-line the first time it appears). Each motif/law in `featureExtractor.ts` MUST have at least one template per layer; a generic per-layer fallback template exists for unmapped combinations and logs a `template_gap` event for content authors. If `is_near_equal = true`, the "judgment call" template variant is mandatory.
4. **Step 4 — Post-Render Legality Guardrail:** regex-scan the rendered text for SAN tokens and verify each exists in the whitelisted SAN set of the `CoachingFactSheet` (`refutation_line_san`, `best_line_san`, `alternative_moves_san`, `played_move_san`, `best_move_san`, `opponent_threat_before_move.san`). Any violation is a **build-breaking template defect**: serve the generic fallback, log a P1 `template_violation` event, and fail CI if it occurs in the test corpus.
5. **Template content governance:** all templates are content items (`content_items`, Section 4) that must pass build-time engine verification (Section 3.10) before publication.

### 3.5 Root-Cause Backtracker Algorithm
During post-game analysis, for every move $t$ flagged as a **Blunder** ($\Delta W_t \ge 22\%$) or **Decisive Loss Transition** (crossing below $W = 25\%$):

1. Walk backward across player moves $k \in \{t-1, t-2, \dots, \max(1, t-6)\}$.
2. For each prior move $k$ compute: gradual eval slide $\Delta W_k \in [5\%, 21\%]$; opponent initiative spike $\text{PCI}_{k+1} - \text{PCI}_{k} \ge 20$; structural degradation flag from `featureExtractor.ts` (isolated/backward pawn created, open file surrendered, castling rights lost, king shelter weakened).
3. If any earlier move $k$ shows a structural degradation flag combined with $\Delta W_k \ge 6\%$ or a $\text{PCI}$ spike $\ge 20$, tag the earliest such move $k^*$ as `is_root_cause = TRUE` and link `linked_terminal_move_id = t`.
4. Display the causal chain in the Autopsy UI via template, e.g.: *"Move 27 was where the tactics went wrong, but the real problem started on Move 22 (`c5?`): it gave up the d5 square, and that led to the mating attack."*

### 3.6 Opening SRS + Adversarial Out-of-Book Shock Injection
- **FSRS-style / modified SM-2** scheduling per player-move `repertoire_node` (`ease`, `interval_days`, `stability`, `lapses`, `next_review_at`), across **all active arsenals** (D-08). Session builder interleaves arsenals with configurable weights (default Primary 40%, Solid 25%, Sharp 20%, Surprise 15% — proposed).
- **Wrong Move Penalty:** no undo. `lapses += 1`, `interval_days = 1`, show a template explanation comparing the played move against the node's `concept_briefing` and the Stockfish refutation, and re-queue the card in the same session.
- **Shock Injection Rule:** with probability $p_{\text{shock}} = 0.28$ (configurable 0–50%), at a branch node between Moves 6 and 14, query the authenticated `explorer.lichess.org/lichess` endpoint (rating band nearest his calibrated level and one band above — proposed default per D-01; Forge v2.0 used 2000/2200/2500) for a frequent non-repertoire sideline (popularity $\ge 3\%$, eval within $\pm 0.80$). If the Lichess token is missing or Lichess is unreachable, use a cached sideline for that node if one exists, otherwise skip the shock for that session (drills must never fail because of Lichess). Inject it without warning, grade his adaptation via $\Delta W$, log a `shock_drills` record, and offer 1-click addition to the repertoire tree afterwards.
- **Opening Debrief:** after each imported/in-app game, locate the first ply where the game left his repertoire tree; record whether he or the opponent deviated, show the book move and its concept briefing.

### 3.7 Woodpecker Method Cycle State Machine
- **Locking Rule:** once a `woodpecker_set` (300–800 puzzles, D-04) starts Cycle 1, `puzzle_ids[]` is **immutable** (enforced by DB trigger).
- **Puzzle selection:** default rating band = player's calibrated puzzle rating $\pm 150$ (proposed); motif mix weighted to his Root-Cause Pareto.
- **Schedule Halving:** $D_1 = 28$ days; $D_n = \max(1, \lceil D_{n-1} / 2 \rceil)$ → $28 \to 14 \to 7 \to 4 \to 2 \to 1$.
- **Mandatory Consolidation Cooldown:** on completing Cycle $n$, `cooldown_until = NOW() + 48h` (configurable 48–72 h). Block Cycle $n+1$ until it expires (player override toggle, logged in an on-device audit table).
- **Blind-Submission Validation:** for puzzles at or above the blind threshold (default rating 2200, configurable), buffer the full move sequence (forcing responses to branching engine replies) before grading.
- **Permanent Failed Set:** every failed puzzle (any mode) is added to a persistent `failed_puzzles` set reviewable at any time.

### 3.8 Calibration & Baseline Algorithm
- **Device benchmark (first run):** a ~10-second *(proposed)* engine benchmark measures the phone's speed and sets per-mode search budgets (depth/time/threads) so the UI never freezes.
- **Calibration (superseded by D-29 "lighter start"; the original protocol is kept below for reference):** the first-run protocol is now: provisional rating = seed (1608) from day one; optional Level check = benchmark + about 18 puzzles (seed = 2 virtual draws, puzzle result = 1 virtual draw vs the puzzle rating, same estimator); then the first 4-6 real Sparring games (≥ 10 player moves, or checkmate / clock) refine it. The 30-day baseline starts at the first plan day. *Original protocol:* 4 assessment games vs. the adaptive Sparring engine at Rapid `15+10` (seed strength from reported Lichess Rapid 1608) + a 30-puzzle adaptive test + a 20-position opening recall check per active arsenal (skipped for empty arsenals; runs automatically after the first repertoire import). Output: `calibrated_rating`, `puzzle_rating`, per-module starting difficulty.
- **Monthly re-calibration:** recompute ladder strengths from the trailing 30 days of in-app results and synced Lichess games.
- **Baseline (Days 1–30):** `readinessEngine` records every KPI in Section 1.3 without judging it. At Day 30 it proposes recalibrated targets (default rule: target = baseline improved by the proposed % in Section 1.3, bounded by the proposed absolute values), shows them to the player, and writes accepted values to `kpi_targets`.

---

### 3.9 Draw Avoidance, Non-Blocking Tablebase & Device Budgets
- **Draw avoidance (replaces Contempt):** in Hard/Master/Club+, before playing a move that allows or completes a threefold repetition or makes a draw claimable, the orchestrator checks the eval. If the engine is ahead by $\ge$ `drawAvoidance.minEvalCp` (proposed 50 cp) and another MultiPV move keeps the eval within `maxSacrificeCp` (proposed 20 cp) of the best, play that alternative instead. The engine never offers or claims a draw in such positions.
- **Non-blocking tablebase in live games:** a live-game tablebase probe goes to the front of the Lichess queue (interactive priority over background jobs) with a 1.5 s timeout *(proposed)*. If the queue is paused (429), offline, or the timeout passes, the engine plays from its own search; the game never waits on the network.
- **Per-phone feature switch:** the first-run benchmark (repeatable from Settings) times one Maia/Lc0 move at the Sparring setting. If it returns in ≤ 3 s *(proposed)* and the phone has enough free memory, human-like Sparring and Lc0 Boa are switched on for that phone; otherwise the Stockfish versions are used and labelled.
- **Device budgets:** all depth figures in this section are targets; on each phone every mode uses the per-mode time/depth budget from the benchmark (FR-PLAY-03), whichever comes first. Practical Nightmare (≈ 5 candidate searches per move) gets the largest per-move budget and may play slower at long time controls; this is disclosed in the mode description.

### 3.10 Content Authoring by Claude & Build-Time Verification (D-18)
Claude writes all curated content (structure playbooks, briefing cards, annotations, coaching templates, endgame curriculum text, middlegame exercise explanations) in `content/`, using public-domain or CC0 game sources (pre-1929 master games, the Lichess databases) and original prose. No third-party annotations are copied.

`tools/verify_content.ts` runs on every build and must pass before content is marked publishable:
1. **Legality:** every SAN/UCI move in every item is legal from its stated position (`chessops`).
2. **Engine agreement:** every "best move" or recommended line matches the engine's top choice, or is within the near-equal band ($\Delta W < 3\%$), at depth ≥ 24 on the build machine *(proposed)*; otherwise the item is rejected.
3. **Evaluation claims:** any stated assessment (e.g. "White is clearly better") must match the engine eval band defined in a fixed wording table (e.g. "clearly better" = +1.0 to +2.0) *(proposed)*.
4. **Tablebase:** every ≤ 7-piece endgame claim matches the Lichess tablebase result.
5. **Template coverage:** every motif/law has at least one template per coaching layer.
6. **Licence:** every item has `source` and `license` recorded; only CC0/public-domain/own-work allowed.

An item that passes is stored with `quality_signed_off_by = 'CLAUDE+ENGINE_VERIFIED'`. **Honest limit:** the engine checks every move and evaluation, but it cannot fully judge whether a plain-language strategic explanation is the *best* way to explain an idea. To catch those, the app has a **"Report this explanation"** button on every coaching card and content page; reports are stored in `template_events` (`PLAYER_REPORT`, with the template or content item id). Because there is no server, Settings has **"Share explanation reports"**, which exports unsent reports as a small file via the Android share sheet; the sponsor pastes or uploads it to Claude, which fixes the content in the next release.

## 4. ON-DEVICE SQLITE DATABASE SCHEMA (`app/src/data/migrations/001_initial.sql`)

**Engine requirement:** use a SQLite plugin that bundles its own modern SQLite (≥ 3.38, JSON functions enabled) instead of relying on the phone's built-in copy, which may be older. The M1 gate checks `SELECT json_valid('{}')` and the triggers below on the real device.

**Integrity rules enforced by the database itself (tested):** at most one active game; an active game cannot be deleted; committed moves can never be deleted or rewritten while a game is active; Woodpecker sets cannot be created pre-locked and cycles start only on locked sets; duplicate move submissions are rejected (`client_move_id`); Woodpecker sets lock only with 300–800 puzzles and can never change afterwards; a Mistake-Journal item cannot be marked mastered before 3 clean solves; unsigned curated content cannot ship; opening-repertoire colour/coverage must match; duplicate repertoire moves (including first moves) are rejected.

```sql
-- Grandmaster Forge on-device schema (SQLite 3.38+). Single player, single device.
-- Conventions: ids are TEXT UUIDs generated by the app; timestamps are ISO-8601 TEXT (UTC);
-- booleans are INTEGER 0/1; JSON is TEXT checked with json_valid().
-- Set on every connection open (not inside this migration): PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;

-- ==========================================
-- 1. PLAYER PROFILE, LICHESS LINK, CALIBRATION, KPIs
-- ==========================================
CREATE TABLE player_profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),          -- exactly one row
    display_name TEXT NOT NULL,
    fide_id TEXT,
    aicf_id TEXT,
    reported_lichess_rapid INTEGER,                  -- seed value (1608)
    calibrated_rating INTEGER,
    calibrated_puzzle_rating INTEGER,
    phase_ratings TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(phase_ratings)),
    calibration_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (calibration_status IN ('PENDING','IN_PROGRESS','COMPLETE')),
    baseline_started_at TEXT,
    device_budgets TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(device_budgets)),  -- from benchmark
    settings TEXT NOT NULL DEFAULT '{
        "touch_move_strict": false,
        "shock_injection_rate": 0.28,
        "arsenal_weights": {"CLASSICAL_PRIMARY": 0.40, "BULLETPROOF_SOLID": 0.25, "SHARP_MUST_WIN": 0.20, "SURPRISE_SIDELINE": 0.15},
        "blind_submission_threshold": 2200,
        "woodpecker_cooldown_hours": 48,
        "board_theme": "tournament_green",
        "sound_enabled": true
    }' CHECK (json_valid(settings)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE lichess_link (                          -- token lives in Android Keystore, NOT here
    id INTEGER PRIMARY KEY CHECK (id = 1),
    lichess_username TEXT NOT NULL,
    scopes TEXT NOT NULL CHECK (json_valid(scopes)),
    token_expires_at TEXT,
    last_game_sync_ms INTEGER NOT NULL DEFAULT 0,
    linked_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE calibration_runs (
    id TEXT PRIMARY KEY,
    run_type TEXT NOT NULL CHECK (run_type IN ('INITIAL','MONTHLY')),
    assessment_game_ids TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(assessment_game_ids)),
    puzzle_test_score REAL,
    opening_recall_pct REAL,
    result_rating INTEGER,
    result_puzzle_rating INTEGER,
    module_levels TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(module_levels)),
    completed_at TEXT
);

CREATE TABLE kpi_targets (
    id TEXT PRIMARY KEY,
    kpi_id TEXT NOT NULL,                            -- 'BO-01'..'BO-10'
    baseline_value REAL,
    target_value REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED','BASELINING','ACTIVE','SUPERSEDED')),
    set_by TEXT NOT NULL CHECK (set_by IN ('SPEC_DEFAULT','DAY30_RECALIBRATION','PLAYER_EDIT')),
    effective_from TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE rating_history (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL CHECK (source IN ('LICHESS_RAPID','LICHESS_CLASSICAL','LICHESS_BLITZ','LICHESS_PUZZLE','APP_CALIBRATED','APP_PUZZLE','FIDE','AICF')),
    rating INTEGER NOT NULL,
    recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_rating_history ON rating_history(source, recorded_at);

CREATE TABLE audit_log (                             -- overrides, restores, recalibrations
    id TEXT PRIMARY KEY,
    event TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ==========================================
-- 2. GAMES, MOVES & TELEMETRY (ZERO-UNDO)
-- ==========================================
CREATE TABLE games (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL CHECK (source IN (
        'IN_APP_SPARRING','IN_APP_COACHING','IN_APP_TORTURE','IN_APP_BRIDGE','IN_APP_FATIGUE',
        'IN_APP_CALIBRATION','IN_APP_CHAOS','IN_APP_ENDGAME','IN_APP_LINE_TEST','IN_APP_SWINDLE',
        'IN_APP_CONVERSION','LICHESS_IMPORT','LICHESS_BOT_BRIDGE','OTB_PGN_UPLOAD')),
    external_id TEXT UNIQUE,
    engine_profile TEXT CHECK (engine_profile IN (
        'LADDER_SPARRING_HUMANLIKE','LADDER_CLUB_PLUS','LADDER_MASTER','LADDER_HARD_APEX',
        'BOA','PRACTICAL_NIGHTMARE','LICHESS_BOT','HUMAN_OPPONENT')),
    engine_impl TEXT CHECK (engine_impl IN ('STOCKFISH_NATIVE','STOCKFISH_WASM','LC0_MAIA','LC0','STOCKFISH_LIMITED')),
    engine_strength_cap INTEGER,
    player_color TEXT NOT NULL CHECK (player_color IN ('WHITE','BLACK')),
    opponent_name TEXT NOT NULL,
    opponent_rating INTEGER,
    player_rating_at_start INTEGER,
    time_control_initial_sec INTEGER NOT NULL,
    time_control_increment_sec INTEGER NOT NULL,
    time_control_preset TEXT,
    starting_fen TEXT NOT NULL DEFAULT 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    current_fen TEXT NOT NULL,
    white_clock_ms INTEGER NOT NULL,
    black_clock_ms INTEGER NOT NULL,
    clock_running_since TEXT,                        -- set while the app is in the foreground; cleared on pause (D-17)
    halfmove_clock INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','COMPLETED','ABORTED_SYSTEM')),
    result TEXT NOT NULL DEFAULT '*' CHECK (result IN ('1-0','0-1','1/2-1/2','*')),
    termination_reason TEXT,
    eco_code TEXT,
    opening_name TEXT,
    repertoire_exit_ply INTEGER,
    repertoire_exit_by TEXT CHECK (repertoire_exit_by IN ('PLAYER','OPPONENT','NONE')),
    pgn_full TEXT,
    opening_acpl REAL, middlegame_acpl REAL, endgame_acpl REAL,
    middlegame_blunders INTEGER,
    eval_at_move_15 REAL,
    clock_reserve_pct_move_15 REAL,
    resistance_metrics TEXT CHECK (resistance_metrics IS NULL OR json_valid(resistance_metrics)),
    analysis_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (analysis_status IN ('PENDING','RUNNING','DONE','FAILED')),
    started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    completed_at TEXT
);
CREATE INDEX idx_games_started ON games(started_at DESC);
CREATE INDEX idx_games_eco ON games(eco_code);
CREATE UNIQUE INDEX idx_one_active_game ON games(status) WHERE status = 'ACTIVE';  -- at most one live game

-- An active game can never be deleted (would be a takeback via cascade). Exits: finish, resign, draw.
CREATE TRIGGER trg_no_active_game_delete BEFORE DELETE ON games
WHEN OLD.status = 'ACTIVE'
BEGIN SELECT RAISE(ABORT, 'Zero-takeback: an active game cannot be deleted'); END;

CREATE TABLE game_interruptions (                    -- D-17: clock frozen while app not in foreground
    id TEXT PRIMARY KEY,
    game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    paused_at TEXT NOT NULL,
    resumed_at TEXT,
    reason TEXT NOT NULL CHECK (reason IN ('BACKGROUNDED','APP_KILLED','CRASH','SCREEN_OFF'))
);

CREATE TABLE game_moves (
    id TEXT PRIMARY KEY,
    game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    ply INTEGER NOT NULL,
    side TEXT NOT NULL CHECK (side IN ('WHITE','BLACK')),
    fen_before TEXT NOT NULL,
    fen_after TEXT NOT NULL,
    uci TEXT NOT NULL,
    san TEXT NOT NULL,
    client_move_id TEXT UNIQUE,                      -- idempotency key
    clock_remaining_ms INTEGER,
    time_spent_ms INTEGER,
    eval_before_cp INTEGER, eval_after_cp INTEGER,
    best_move_uci TEXT, best_move_san TEXT,
    engine_name TEXT, engine_version TEXT, analysis_depth INTEGER,
    win_prob_drop REAL,
    cpl INTEGER,
    is_near_equal INTEGER NOT NULL DEFAULT 0 CHECK (is_near_equal IN (0,1)),
    complexity_index INTEGER CHECK (complexity_index BETWEEN 0 AND 100),
    mistake_tier TEXT CHECK (mistake_tier IN ('BEST','GOOD','INACCURACY','MISTAKE','BLUNDER')),
    time_flag TEXT NOT NULL DEFAULT 'NORMAL' CHECK (time_flag IN ('NORMAL','IMPULSIVE_BLITZ','TIME_SINKHOLE')),
    is_root_cause INTEGER NOT NULL DEFAULT 0 CHECK (is_root_cause IN (0,1)),
    linked_terminal_move_id TEXT REFERENCES game_moves(id),
    phase TEXT CHECK (phase IN ('OPENING','MIDDLEGAME','ENDGAME')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE (game_id, ply)
);
CREATE INDEX idx_moves_mistakes ON game_moves(game_id, mistake_tier) WHERE mistake_tier IN ('INACCURACY','MISTAKE','BLUNDER');

-- Zero-takeback at the storage layer: moves of an ACTIVE game can never be deleted or rewritten.
CREATE TRIGGER trg_no_move_delete_active BEFORE DELETE ON game_moves
WHEN (SELECT status FROM games WHERE id = OLD.game_id) = 'ACTIVE'
BEGIN SELECT RAISE(ABORT, 'Zero-takeback: moves of an active game cannot be deleted'); END;

CREATE TRIGGER trg_no_move_rewrite BEFORE UPDATE OF uci, san, fen_before, fen_after, ply ON game_moves
BEGIN SELECT RAISE(ABORT, 'Zero-takeback: committed moves are immutable'); END;

CREATE TABLE coaching_autopsies (
    id TEXT PRIMARY KEY,
    game_move_id TEXT NOT NULL UNIQUE REFERENCES game_moves(id) ON DELETE CASCADE,
    tactical_motifs TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tactical_motifs)),
    positional_laws_broken TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(positional_laws_broken)),
    fact_sheet TEXT NOT NULL CHECK (json_valid(fact_sheet)),
    layer1_tactical_refutation TEXT NOT NULL,
    layer2_positional_cause TEXT NOT NULL,
    layer3_missed_prophylaxis TEXT NOT NULL,
    layer4_superior_plan TEXT NOT NULL,
    board_arrows TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(board_arrows)),
    highlighted_squares TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(highlighted_squares)),
    template_ids TEXT NOT NULL CHECK (json_valid(template_ids)),
    generation_source TEXT NOT NULL CHECK (generation_source IN ('DETERMINISTIC_TEMPLATE','GENERIC_FALLBACK_TEMPLATE')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ==========================================
-- 3. OPENING WARFARE LAB & REPERTOIRE SRS
-- ==========================================
CREATE TABLE repertoires (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL CHECK (color IN ('WHITE','BLACK')),
    coverage TEXT NOT NULL CHECK (coverage IN ('WHITE_ALL','BLACK_VS_E4','BLACK_VS_D4_C4_NF3')),
    arsenal_type TEXT NOT NULL CHECK (arsenal_type IN ('CLASSICAL_PRIMARY','SHARP_MUST_WIN','BULLETPROOF_SOLID','SURPRISE_SIDELINE')),
    version INTEGER NOT NULL DEFAULT 1,
    retention_pct REAL,
    description TEXT,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE (coverage, arsenal_type, name),
    CHECK ((color = 'WHITE' AND coverage = 'WHITE_ALL') OR (color = 'BLACK' AND coverage IN ('BLACK_VS_E4','BLACK_VS_D4_C4_NF3')))
);

CREATE TABLE repertoire_nodes (
    id TEXT PRIMARY KEY,
    repertoire_id TEXT NOT NULL REFERENCES repertoires(id) ON DELETE CASCADE,
    parent_id TEXT REFERENCES repertoire_nodes(id) ON DELETE CASCADE,
    fen_before TEXT NOT NULL,
    fen_after TEXT NOT NULL,
    uci TEXT NOT NULL,
    san TEXT NOT NULL,
    ply INTEGER NOT NULL,
    eco_code TEXT,
    is_player_move INTEGER NOT NULL CHECK (is_player_move IN (0,1)),
    concept_briefing TEXT NOT NULL DEFAULT '{"pawn_breaks":[],"ideal_piece_squares":[],"good_trades":[],"bad_trades":[],"opponent_threats":[],"king_safety":"","target_endgame":""}' CHECK (json_valid(concept_briefing)),
    linked_model_game_ids TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(linked_model_game_ids)),
    trap_alerts TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(trap_alerts)),
    notes TEXT,
    srs_ease REAL NOT NULL DEFAULT 2.50,
    srs_stability REAL,
    srs_interval_days INTEGER NOT NULL DEFAULT 0,
    srs_repetitions INTEGER NOT NULL DEFAULT 0,
    srs_lapses INTEGER NOT NULL DEFAULT 0,
    srs_next_review_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    last_reviewed_at TEXT
);
-- One child per (parent, move); root moves (parent_id NULL) also unique per repertoire.
CREATE UNIQUE INDEX idx_rep_nodes_unique ON repertoire_nodes(repertoire_id, COALESCE(parent_id, ''), uci);
CREATE INDEX idx_rep_nodes_due ON repertoire_nodes(repertoire_id, srs_next_review_at) WHERE is_player_move = 1;
CREATE INDEX idx_rep_nodes_fen ON repertoire_nodes(repertoire_id, fen_before);

CREATE TABLE srs_review_log (
    id TEXT PRIMARY KEY,
    repertoire_node_id TEXT NOT NULL REFERENCES repertoire_nodes(id) ON DELETE CASCADE,
    reviewed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    played_uci TEXT NOT NULL,
    is_correct INTEGER NOT NULL CHECK (is_correct IN (0,1)),
    was_first_try INTEGER NOT NULL CHECK (was_first_try IN (0,1)),
    interval_before_days INTEGER NOT NULL,
    interval_after_days INTEGER NOT NULL,
    next_review_at TEXT NOT NULL
);
CREATE INDEX idx_srs_log_time ON srs_review_log(reviewed_at);

CREATE TABLE shock_drills (
    id TEXT PRIMARY KEY,
    repertoire_node_id TEXT REFERENCES repertoire_nodes(id) ON DELETE SET NULL,
    injected_uci TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('LIVE_EXPLORER','CACHED_EXPLORER')),
    explorer_popularity_pct REAL,
    player_reply_uci TEXT NOT NULL,
    win_prob_drop REAL,
    added_to_repertoire INTEGER NOT NULL DEFAULT 0 CHECK (added_to_repertoire IN (0,1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE study_sync_records (
    id TEXT PRIMARY KEY,
    repertoire_id TEXT NOT NULL REFERENCES repertoires(id) ON DELETE CASCADE,
    repertoire_version INTEGER NOT NULL,
    lichess_study_id TEXT NOT NULL,
    chapter_map TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(chapter_map)),
    last_push_at TEXT,
    last_pull_at TEXT,
    sync_state TEXT NOT NULL DEFAULT 'IN_SYNC' CHECK (sync_state IN ('IN_SYNC','LOCAL_AHEAD','REMOTE_AHEAD','CONFLICT'))
);

CREATE TABLE opponent_dossiers (
    id TEXT PRIMARY KEY,
    opponent_name TEXT NOT NULL,
    lichess_username TEXT,
    fide_id TEXT,
    games_analyzed_count INTEGER NOT NULL DEFAULT 0,
    weakest_lines TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(weakest_lines)),
    clock_profile TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(clock_profile)),
    recommended_kill_prep TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(recommended_kill_prep)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ==========================================
-- 4. CURATED CONTENT & MIDDLEGAME CRUCIBLE
-- ==========================================
CREATE TABLE content_items (                         -- shipped read-only inside the app build
    id TEXT PRIMARY KEY,
    content_type TEXT NOT NULL CHECK (content_type IN ('MODEL_GAME','STRUCTURE_GUIDE','ANNOTATION','COACH_TEMPLATE','ENDGAME_LESSON','IMAGE')),
    title TEXT NOT NULL,
    body TEXT NOT NULL CHECK (json_valid(body)),
    source TEXT NOT NULL,
    license TEXT NOT NULL,
    provenance_notes TEXT,
    rights_reviewed INTEGER NOT NULL DEFAULT 0 CHECK (rights_reviewed IN (0,1)),
    quality_signed_off_by TEXT,                      -- 'CLAUDE+ENGINE_VERIFIED' after tools/verify_content.ts passes (D-18)
    published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0,1)),
    CHECK (published = 0 OR (rights_reviewed = 1 AND quality_signed_off_by IS NOT NULL))
);

CREATE TABLE middlegame_exercises (
    id TEXT PRIMARY KEY,
    pillar TEXT NOT NULL CHECK (pillar IN ('PROPHYLAXIS','PAWN_STRUCTURE','DYNAMIC_IMBALANCE','PIECE_IMPROVEMENT',
        'ADVANTAGE_CONVERSION','BLIND_VISUALISATION','ONLY_MOVE_GAUNTLET','GM_SOLITAIRE','CHAOS_IMBALANCE','WEEKLY_ASSESSMENT')),
    structure_tag TEXT,
    eco_code TEXT,
    difficulty_rating INTEGER NOT NULL,
    calc_depth_plies INTEGER,
    fen TEXT NOT NULL,
    side_to_move TEXT NOT NULL CHECK (side_to_move IN ('WHITE','BLACK')),
    prophylaxis_prompt TEXT,
    prophylaxis_answer TEXT,
    solution_tree TEXT NOT NULL CHECK (json_valid(solution_tree)),
    strategic_explanation TEXT NOT NULL,
    content_item_id TEXT REFERENCES content_items(id),
    source_metadata TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(source_metadata))
);
CREATE INDEX idx_mg_pillar_rating ON middlegame_exercises(pillar, difficulty_rating);
CREATE INDEX idx_mg_structure ON middlegame_exercises(structure_tag);

CREATE TABLE middlegame_attempts (
    id TEXT PRIMARY KEY,
    exercise_id TEXT NOT NULL REFERENCES middlegame_exercises(id) ON DELETE CASCADE,
    blind_mode_used INTEGER NOT NULL DEFAULT 0 CHECK (blind_mode_used IN (0,1)),
    fading_board_used INTEGER NOT NULL DEFAULT 0 CHECK (fading_board_used IN (0,1)),
    submitted_tree TEXT NOT NULL CHECK (json_valid(submitted_tree)),
    stated_plan TEXT,
    is_passed INTEGER NOT NULL CHECK (is_passed IN (0,1)),
    alignment_score REAL,
    time_spent_ms INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ==========================================
-- 5. PUZZLES (imported from the bundled CC0 pack) & WOODPECKER
-- ==========================================
CREATE TABLE puzzles (
    puzzle_id TEXT PRIMARY KEY,
    fen TEXT NOT NULL,
    moves_uci TEXT NOT NULL CHECK (json_valid(moves_uci)),   -- [0] = opponent setup move
    rating INTEGER NOT NULL,
    rating_deviation INTEGER NOT NULL,
    popularity INTEGER NOT NULL,
    nb_plays INTEGER NOT NULL,
    themes TEXT NOT NULL CHECK (json_valid(themes)),
    opening_tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(opening_tags)),
    game_url TEXT
);
CREATE INDEX idx_puzzles_rating ON puzzles(rating);
CREATE TABLE puzzle_themes (puzzle_id TEXT NOT NULL REFERENCES puzzles(puzzle_id) ON DELETE CASCADE, theme TEXT NOT NULL, PRIMARY KEY (theme, puzzle_id)) WITHOUT ROWID;
CREATE TABLE puzzle_openings (puzzle_id TEXT NOT NULL REFERENCES puzzles(puzzle_id) ON DELETE CASCADE, opening_tag TEXT NOT NULL, PRIMARY KEY (opening_tag, puzzle_id)) WITHOUT ROWID;

CREATE TABLE woodpecker_sets (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    target_rating_min INTEGER NOT NULL,
    target_rating_max INTEGER NOT NULL,
    initial_cycle_days INTEGER NOT NULL DEFAULT 28,
    current_cycle_number INTEGER NOT NULL DEFAULT 1,
    locked_at TEXT,                                   -- set when Cycle 1 starts
    status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ACTIVE','COOLDOWN','COMPLETED')),
    cooldown_until TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE woodpecker_set_puzzles (
    set_id TEXT NOT NULL REFERENCES woodpecker_sets(id) ON DELETE CASCADE,
    puzzle_id TEXT NOT NULL REFERENCES puzzles(puzzle_id),
    position INTEGER NOT NULL,
    PRIMARY KEY (set_id, puzzle_id)
);

-- Immutability: once locked, the puzzle list cannot change.
CREATE TRIGGER trg_wp_no_insert_locked BEFORE INSERT ON woodpecker_set_puzzles
WHEN (SELECT locked_at FROM woodpecker_sets WHERE id = NEW.set_id) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'Woodpecker set is locked: puzzle list is immutable after Cycle 1 starts'); END;
CREATE TRIGGER trg_wp_no_delete_locked BEFORE DELETE ON woodpecker_set_puzzles
WHEN (SELECT locked_at FROM woodpecker_sets WHERE id = OLD.set_id) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'Woodpecker set is locked: puzzle list is immutable after Cycle 1 starts'); END;
CREATE TRIGGER trg_wp_no_update_locked BEFORE UPDATE ON woodpecker_set_puzzles
WHEN (SELECT locked_at FROM woodpecker_sets WHERE id = OLD.set_id) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'Woodpecker set is locked: puzzle list is immutable after Cycle 1 starts'); END;
-- Size rule: a set can only be locked with 300-800 puzzles; lock time cannot change afterwards.
CREATE TRIGGER trg_wp_lock_size BEFORE UPDATE OF locked_at ON woodpecker_sets
WHEN OLD.locked_at IS NULL AND NEW.locked_at IS NOT NULL
 AND (SELECT COUNT(*) FROM woodpecker_set_puzzles WHERE set_id = NEW.id) NOT BETWEEN 300 AND 800
BEGIN SELECT RAISE(ABORT, 'Woodpecker set must hold 300-800 puzzles before Cycle 1 starts'); END;
CREATE TRIGGER trg_wp_no_insert_prelocked BEFORE INSERT ON woodpecker_sets
WHEN NEW.locked_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'Create Woodpecker sets unlocked; lock only after adding 300-800 puzzles'); END;
CREATE TRIGGER trg_wp_lock_final BEFORE UPDATE OF locked_at ON woodpecker_sets
WHEN OLD.locked_at IS NOT NULL AND NEW.locked_at IS NOT OLD.locked_at
BEGIN SELECT RAISE(ABORT, 'Woodpecker lock time cannot be changed'); END;

CREATE TABLE woodpecker_cycles (
    id TEXT PRIMARY KEY,
    set_id TEXT NOT NULL REFERENCES woodpecker_sets(id) ON DELETE CASCADE,
    cycle_number INTEGER NOT NULL,
    target_duration_days INTEGER NOT NULL,
    started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    completed_at TEXT,
    total_puzzles INTEGER NOT NULL,
    solved_correct INTEGER NOT NULL DEFAULT 0,
    total_time_ms INTEGER NOT NULL DEFAULT 0,
    cooldown_overridden INTEGER NOT NULL DEFAULT 0 CHECK (cooldown_overridden IN (0,1)),
    UNIQUE (set_id, cycle_number)
);
CREATE TRIGGER trg_wp_cycle_needs_lock BEFORE INSERT ON woodpecker_cycles
WHEN (SELECT locked_at FROM woodpecker_sets WHERE id = NEW.set_id) IS NULL
BEGIN SELECT RAISE(ABORT, 'A Woodpecker cycle can only start on a locked set'); END;

CREATE TABLE woodpecker_attempts (
    id TEXT PRIMARY KEY,
    cycle_id TEXT NOT NULL REFERENCES woodpecker_cycles(id) ON DELETE CASCADE,
    puzzle_id TEXT NOT NULL REFERENCES puzzles(puzzle_id),
    blind_submission INTEGER NOT NULL DEFAULT 0 CHECK (blind_submission IN (0,1)),
    submitted_moves TEXT NOT NULL CHECK (json_valid(submitted_moves)),
    is_correct INTEGER NOT NULL CHECK (is_correct IN (0,1)),
    time_spent_ms INTEGER NOT NULL,
    attempted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE (cycle_id, puzzle_id)
);

CREATE TABLE puzzle_attempts (                       -- ladder, motif, warm-up, calibration (Woodpecker has its own table)
    id TEXT PRIMARY KEY,
    puzzle_id TEXT NOT NULL REFERENCES puzzles(puzzle_id),
    mode TEXT NOT NULL CHECK (mode IN ('LADDER','MOTIF','WARMUP','CALIBRATION','FAILED_SET')),
    blind_submission INTEGER NOT NULL DEFAULT 0 CHECK (blind_submission IN (0,1)),
    submitted_moves TEXT NOT NULL CHECK (json_valid(submitted_moves)),
    is_correct INTEGER NOT NULL CHECK (is_correct IN (0,1)),
    rating_before INTEGER,
    rating_after INTEGER,
    time_spent_ms INTEGER NOT NULL,
    attempted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_puzzle_attempts_time ON puzzle_attempts(attempted_at);

CREATE TABLE failed_puzzles (
    puzzle_id TEXT PRIMARY KEY REFERENCES puzzles(puzzle_id),
    first_failed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    times_failed INTEGER NOT NULL DEFAULT 1
);

-- ==========================================
-- 6. MISTAKE JOURNAL (Inaccuracy + Mistake + Blunder → SRS)
-- ==========================================
CREATE TABLE mistake_journal (
    id TEXT PRIMARY KEY,
    source_game_move_id TEXT REFERENCES game_moves(id) ON DELETE SET NULL,
    fen TEXT NOT NULL,
    player_color TEXT NOT NULL CHECK (player_color IN ('WHITE','BLACK')),
    mistake_tier TEXT NOT NULL CHECK (mistake_tier IN ('INACCURACY','MISTAKE','BLUNDER')),
    best_line_uci TEXT NOT NULL CHECK (json_valid(best_line_uci)),
    mistake_tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(mistake_tags)),
    phase TEXT CHECK (phase IN ('OPENING','MIDDLEGAME','ENDGAME')),
    autopsy_id TEXT REFERENCES coaching_autopsies(id) ON DELETE SET NULL,
    consecutive_clean_solves INTEGER NOT NULL DEFAULT 0,   -- graduates at 3 (D-03)
    srs_interval_days INTEGER NOT NULL DEFAULT 1,
    srs_next_review_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    is_mastered INTEGER NOT NULL DEFAULT 0 CHECK (is_mastered IN (0,1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    CHECK (is_mastered = 0 OR consecutive_clean_solves >= 3)
);
CREATE INDEX idx_journal_due ON mistake_journal(srs_next_review_at) WHERE is_mastered = 0;

CREATE TABLE journal_attempts (
    id TEXT PRIMARY KEY,
    journal_id TEXT NOT NULL REFERENCES mistake_journal(id) ON DELETE CASCADE,
    submitted_moves TEXT NOT NULL CHECK (json_valid(submitted_moves)),
    is_clean INTEGER NOT NULL CHECK (is_clean IN (0,1)),
    time_spent_ms INTEGER NOT NULL,
    attempted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ==========================================
-- 7. TRAINING PLANS & SESSIONS
-- ==========================================
CREATE TABLE training_plans (
    id TEXT PRIMARY KEY,
    week_start TEXT NOT NULL UNIQUE,
    phase_weights TEXT NOT NULL CHECK (json_valid(phase_weights)),
    tournament_target_date TEXT,
    tournament_name TEXT,
    plan_items TEXT NOT NULL CHECK (json_valid(plan_items))
);

CREATE TABLE training_sessions (
    id TEXT PRIMARY KEY,
    plan_id TEXT REFERENCES training_plans(id) ON DELETE SET NULL,
    session_date TEXT NOT NULL,
    items TEXT NOT NULL CHECK (json_valid(items)),
    committed_answers TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(committed_answers)),
    feedback_shown TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(feedback_shown)),
    item_results TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(item_results)),
    completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0,1)),
    completed_at TEXT
);

-- ==========================================
-- 8. CACHES (Lichess responses & engine evals)
-- ==========================================
CREATE TABLE fen_eval_cache (
    fen_normalized TEXT PRIMARY KEY,                 -- board + side + castling + ep (no counters)
    source TEXT NOT NULL CHECK (source IN ('LICHESS_CLOUD','STOCKFISH_NATIVE','STOCKFISH_WASM','LC0','SYZYGY_LICHESS')),
    engine_version TEXT,
    depth INTEGER NOT NULL,
    multipv_json TEXT NOT NULL CHECK (json_valid(multipv_json)),
    complexity_index INTEGER,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE explorer_cache (
    cache_key TEXT PRIMARY KEY,                      -- db + fen + ratings + speeds
    db TEXT NOT NULL CHECK (db IN ('masters','lichess','player')),
    response_json TEXT NOT NULL CHECK (json_valid(response_json)),
    fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    expires_at TEXT NOT NULL                         -- default TTL: 24 h masters, 6 h lichess/player
);

CREATE TABLE template_events (                      -- coaching template QA (Section 3.4)
    id TEXT PRIMARY KEY,
    event TEXT NOT NULL CHECK (event IN ('TEMPLATE_GAP','TEMPLATE_VIOLATION','PLAYER_REPORT')),
    note TEXT,
    template_id TEXT,
    content_item_id TEXT,
    exported_at TEXT,                                -- set when included in a report export
    fact_sheet TEXT CHECK (fact_sheet IS NULL OR json_valid(fact_sheet)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE tablebase_verified (                    -- shipped from build-time verification; also filled online
    fen_normalized TEXT PRIMARY KEY,
    wdl INTEGER NOT NULL,
    dtz INTEGER,
    best_moves TEXT NOT NULL CHECK (json_valid(best_moves)),
    verified_at TEXT NOT NULL
);

-- Schema version, read by migrations runner and backup.restore
PRAGMA user_version = 1;
```

---

## 5. SERVICE CONTRACTS (ON-DEVICE) & EXTERNAL LICHESS CALLS

There is no REST backend. The UI calls typed TypeScript services that read/write SQLite and talk to the engine plugins. Contracts below are the binding interface; names may be refined but behaviour may not.

### 5.1 On-Device Services
**Calibration & benchmark**
- `benchmark.run(): DeviceBudgets` — ~10 s engine benchmark; stores per-mode depth/time/thread/hash budgets in `player_profile.device_budgets`.
- `calibration.start(type: 'INITIAL' | 'MONTHLY')`, `calibration.submitPuzzleTest(answers)`, `calibration.complete()` — writes `calibration_runs`, `calibrated_rating`, module levels. Only one run is open at a time (opened atomically; duplicates are merged, empty orphans pruned). `MONTHLY` completion uses `MONTHLY_PRIOR_GAMES` (4). Under D-29 the 30-day baseline starts at the first plan day (`plans.today()`), and `calibration.status()` reports `provisional`, `rating`, `levelCheckDone`, `levelCheckSkipped` and the number of real Sparring games counted; `calibration.skip()` hides the optional Level check offer.

**Arena & zero-takeback gameplay (`gameService`)**
- `createGame({ mode, engineProfile, engineStrengthCap?, playerColor, timeControl, startingFen?, touchMoveStrict? })` — modes: `SPARRING | COACHING | TORTURE | BRIDGE | FATIGUE | CALIBRATION | CHAOS | ENDGAME | LINE_TEST | SWINDLE | CONVERSION`. Fails if a game is already `ACTIVE` (DB-enforced).
- `getActiveGame()` — on every app start/resume; restores FEN and clocks exactly. Clocks are frozen while the app is backgrounded/killed (D-17): on `pause` the running clock is saved and `clock_running_since` cleared; on `resume` it restarts. Each pause writes a `game_interruptions` row.
- `commitMove({ gameId, uci, clientMoveId, clientTimeSpentMs })` — validates legality; deducts clock; writes the move in a SQLite transaction **before** asking the engine; idempotent on `clientMoveId`; applies 75-move/fivefold automatically.
  - `COACHING`: if $\Delta W \ge 7\%$, returns `autopsy` + `engineReply` (read-only overlay; play continues from the committed FEN).
  - `ENDGAME` (curriculum practice): teaching drill — immediate per-move feedback.
  - Tournament modes (`SPARRING / TORTURE / FATIGUE / BRIDGE / CALIBRATION / CHAOS / LINE_TEST / SWINDLE / CONVERSION`): returns only `engineReply` + clocks; no eval/hints/lines until `COMPLETED`.
- `claimDraw({ gameId, rule: 'FIFTY_MOVE' | 'THREEFOLD' })`, `resign(gameId)` — completion queues background analysis (autopsy, Root-Cause, Opening Debrief, Mistake Journal).
- `getReview(gameId)` — only when `COMPLETED`; variation exploration happens on an in-memory copy.
- **Forbidden:** no `undo`, `takeback`, `deleteMove`, or `setPosition` function exists for active games (CI grep + DB triggers).

**Coaching:** `coach.autopsy(moveId)` → `CoachingFactSheet` + 4 rendered layers (Section 3.4); `coach.sandbox(moveId)` → read-only refutation stepper.

**Openings:** `repertoire.create/importPgn/updateBriefing`, `srs.buildSession()` (weighted across arsenals, schedules shocks), `srs.review(nodeId, playedUci)` (no undo; logs `srs_review_log`; offers Bridge at leaf), `openings.lineTest(lineId)`, `openings.debrief(gameId)`, `openings.noveltyScan(ecoRoot)` (background, online), `scouting.buildDossier({ opponentName, lichessUsername?, pgnText? })`.

**Middlegame, tactics, endgames:** `middlegame.list/submit/weeklyAssessment`, `tactics.nextPuzzle(mode)` (modes `LADDER`, `WARMUP`, `FAILED`, **`ROUND`**), `woodpecker.createSet/startSet/submit` (DB-enforced lock & size), `journal.due()/submit()` (graduates at 3), `tactics.failedPuzzles()`, `endgames.curriculum()/probe(fen)` (offline: `tablebase_verified`; online: Lichess tablebase), `endgames.decompositionNext(id)`.
- **ROUND mode (Repeat rounds, Woodpecker):** `tactics.nextPuzzle('ROUND')` returns the next puzzle of the active round of the locked set that has no attempt yet in the current cycle, and `null` when there is no set, round 1 has not started (`DRAFT`), the round is in `COOLDOWN` or every puzzle has been tried. A puzzle served in ROUND mode is graded by `tactics.submit` into `woodpecker_attempts` (right or wrong counts as tried; a wrong answer also lands in the missed set): it **never moves the puzzle rating** (`newRating` is absent) and it does not write `puzzle_attempts`. The same puzzle cannot be answered twice in one round: a second (double-tap) submit is refused with the plain message "You already answered this puzzle in this round. Go on to the next one." (`TrainingError ALREADY_ATTEMPTED`), never a raw database error, and the count moves once. `woodpecker.state()` reports `status` (`DRAFT` / `ACTIVE` / `COOLDOWN`) and `attempted` for the current round.
- **Readiness number (`WarRoomData.readiness`):** `number | null`. `null` means "nothing has been measured yet": it is returned unless at least one KPI other than BO-08 (takeback rate, which is 0 by definition and would otherwise read as a perfect 100 on day one) has a value. The UI shows a dash on Progress and "Readiness appears after your first games and drills" on Detailed stats instead of a gauge. Once any other KPI has data the index is shown (0-100, rounded).

**Plans & analytics:** `plans.today()/week()/setTournament(name, date)`, `analytics.warRoom(days)`, `analytics.selfReport(format: 'pdf' | 'md')`.

**Data:** `backup.export(): BackupFile` (whole SQLite + repertoire PGNs, no token), `backup.restore(file)` (validates schema version, writes `audit_log`), `export.games('pgn' | 'csv')`.

### 5.2 External Lichess Calls (free; native HTTP; single global queue)
| Purpose | Call | Auth | Notes |
| :--- | :--- | :--- | :--- |
| Sign-in | OAuth2 PKCE at `https://lichess.org/oauth` → token endpoint | — | Public client; custom-scheme/app-link redirect; minimum scopes (`study:read`, `study:write`; `board:play` + `challenge:write` only if bot sparring is used). Token → Android Keystore-backed storage. |
| Game import | `GET https://lichess.org/api/games/user/{username}?since={ms}&clocks=true&evals=true&opening=true` (`Accept: application/x-ndjson`) | Token | On app open + an inexact ~24 h WorkManager job (Android chooses the exact time); stream-parse; queue analysis. |
| Opening stats | `GET https://explorer.lichess.org/{masters\|lichess\|player}?fen=...` | **Token required** | Cache in `explorer_cache` (24 h masters, 6 h others). |
| Cloud eval | `GET https://lichess.org/api/cloud-eval?fen=...&multiPv=5` | Optional | 404 → on-device engine. Cache in `fen_eval_cache`. |
| Ratings | `GET https://lichess.org/api/user/{username}` (public profile incl. ratings) | Optional | On sync; writes `rating_history` (BO-10). |
| Tablebase | `GET https://tablebase.lichess.ovh/standard?fen=...` | None | ≤ 7 pieces, no castling rights; cache in `tablebase_verified`. |
| Studies | Study import/export endpoints | Token | Repertoire sync & annotated game export. |
| Bot sparring | Challenge a bot account + Board API game stream/moves | Token | Never upgrade the account to BOT. |

**Queue rules:** exactly one in-flight Lichess request at a time (all endpoints); HTTP 429 → pause the whole queue 60 s, then exponential backoff; offline → queue paused, UI shows "Lichess features need internet".

---

## 6. FRONTEND UX & IRON-DISCIPLINE STATE SPECIFICATIONS

### 6.1 `IronChessboard.tsx` Component Contract
1. **Live Iron Mode (tournament modes):** no Undo/Hint/Eval/lines; optional Touch-Move strict lock (`touchedSquare` restricts `movable.dests`); on mount and on every app resume, call `getActiveGame()` and lock the player into it (or explicit resign); draw-claim button appears only when a claim is legal; large tap targets for phone use.
2. **Coaching Pause & Read-Only Sandbox:** 4-Layer drawer (bottom sheet on phone) with red/green arrows; near-equal cases show both moves; "Step Through Refutation" → badged READ-ONLY SANDBOX; "Resume Live Game" → committed blundered FEN.
3. **Post-Game Review (only after `COMPLETED`):** free navigation, side-variations on a local copy, position setup, engine lines, autopsy cards, Root-Cause chain.
4. **Blind Visualisation & Fading Board:** movement disabled; moves entered via algebraic keypad or silent square taps; 60 s fade to `opacity: 0` when enabled.
5. **Engine Fallback Banner:** if the native engine plugin crashes, switch to `stockfish.wasm` from the exact FEN, show a small banner, never reset or roll back.

### 6.2 Phone & Plain-Language UX Rules
- Portrait-first layout; board fills width; controls reachable one-handed.
- Keep the screen awake during games; if the app leaves the foreground (call, home button), freeze the clock and show "Paused — tap to resume" on return (D-17).
- Every chess term in coaching text is explained in plain words on first use.
- WCAG contrast for board and pieces; all drills playable with an external keyboard.
- Long jobs (analysis, Novelty Lab, dossiers) show a progress notification and can be cancelled.

### 6.3 War Room (on-phone dashboard)
3-Phase accuracy matrix (Opening/Middlegame/Endgame × Quiet vs. Sharp); Root-Cause Pareto; Opening Vulnerability Radar (lowest Move-15 eval by ECO); Clock-vs-Complexity scatter; Stamina Decay Curve; retention, puzzle rating, sparring accuracy and Lichess rating trends; KPI status vs. `kpi_targets`; Readiness Index (0–100); "Export self-report" (PDF/Markdown).

---

## 7. COST MODEL (ZERO SPEND)

| Item | Approach | Cost |
| :--- | :--- | :--- |
| Hosting / servers | None — everything on the phone | ₹0 |
| Database | SQLite on the phone | ₹0 |
| Chess engines | Stockfish (GPLv3), Lc0/Maia if feasible (free, open source) | ₹0 |
| Coaching text | Bundled templates (no AI) | ₹0 |
| Lichess services | Free public API (account needed for Explorer) | ₹0 |
| Puzzles & openings data | CC0 Lichess puzzle database; open-source ECO dataset | ₹0 |
| Distribution | Sideloaded APK (no Play Store fee) | ₹0 |
| Backups | Player's existing storage (e.g., his Google Drive free quota) | ₹0 |
| Build tools | Free, open-source toolchain on an existing computer (or free CI minutes) | ₹0 |
| **Total** | | **₹0 / month, ₹0 one-time** |

*Outside D-12: the sponsor's existing Claude subscription used by Claude Code to build and write content. If any other step would require payment, stop and flag it — do not proceed (D-12).*

---

## 8. BUILD & APP CONFIGURATION

No server environment variables exist. Build-time config lives in `app/src/config.ts` (committed, no secrets):

```ts
export const config = {
  lichess: {
    apiBase: 'https://lichess.org',
    explorerBase: 'https://explorer.lichess.org',   // requires bearer token
    tablebaseBase: 'https://tablebase.lichess.ovh',
    oauthClientId: 'grandmaster-forge-app',          // PKCE public client id (no secret)
    redirectUri: 'org.grandmasterforge.app://oauth/callback',   // reverse-domain scheme: Lichess rejects one without a dot
    syncIntervalHours: 24,                           // inexact periodic WorkManager job (Android picks the time)
    backoffOn429Ms: 60_000,
  },
  engine: {
    preferNative: true,
    wasmFallback: true,
    drawAvoidance: { minEvalCp: 50, maxSacrificeCp: 20 },   // proposed, Section 3.9
    coachAnalysisDepth: 20,                          // capped by device budget
    lc0Mode: 'AUTO',                                 // AUTO = enable per phone from benchmark; OFF = never
  },
  coaching: { nearEqualWinPct: 3.0 },             // journal threshold is fixed at Inaccuracy (D-15), not a setting
  puzzlePack: { ratingMin: 1000, ratingMax: 2400 },  // proposed default slice
  backup: { weeklyReminder: true },
};
```

The Lichess token is never in config, source, logs or backups.

---

## 9. NON-FUNCTIONAL REQUIREMENTS, EDGE CASES & HONEST LIMITS

1. **NFR-COST:** zero spend (D-12). Any dependency, service or step that needs payment is rejected.
2. **NFR-INTEGRITY:** every move is committed to SQLite before the engine replies. Killing the app, rebooting or a crash resumes the exact position and the frozen clocks with no lost or duplicated moves (D-17; `client_move_id`; DB triggers).
3. **NFR-VALID:** every move is legality-checked before writing; illegal input is rejected without changing state.
4. **NFR-OFFLINE:** play, drills, review, SRS, Woodpecker, journal, coaching, endgame curriculum and War Room work in airplane mode.
5. **NFR-LICH:** one Lichess request at a time globally; 60 s pause on 429 then exponential backoff; cache first. Lichess services are free but provided as-is and can change — the offline core and bundled CC0 data are the mitigation.
6. **NFR-PRIVACY:** all data stays on the phone; the only outbound data is Lichess API calls the player triggers and backup files he chooses to save. Token in Keystore-backed storage only; never in backups. One-tap "delete all data".
7. **NFR-PERF:** board interaction feels instant on any supported phone (D-19); engine search budgets come from the device benchmark so the UI never freezes; board renders/updates in ≤ 50 ms on the low-end test profile *(proposed: Android 10, 4 GB RAM emulator/device)*; in Coaching Mode the live autopsy completes in ≤ 2.0 s using the Coaching analysis budget (analysis ≤ ~1.5 s + template render ≤ 50 ms, proposed); full-depth post-game analysis has no 2 s target and runs in a foreground service. No fixed latency is promised for full-strength search.
8. **NFR-BATTERY & STORAGE:** background work prefers charging + unmetered Wi-Fi where possible; the puzzle-pack slice size is configurable so the installed app stays within the D-19 storage limit (default slice sized for that; measured at M7).
9. **NFR-PORT:** all games, drill results and repertoires export as PGN/CSV; full backup/restore (FR-DATA-01).
10. **NFR-LIC:** GPLv3 engines bundled in the APK → app source made available to APK recipients (keep repo open-source under GPLv3); About screen lists licences; weight licences checked before bundling.
11. **NFR-CONTENT:** puzzle DB is CC0; every other content item is Claude-written original work or public-domain/CC0, records source and licence, and passes build-time engine verification before it ships (DB-enforced, Section 3.10).
12. **NFR-PLATFORM:** Android only, sideloaded APK (D-13, D-14); supports Android 10+ arm64 phones (D-19); includes an x86_64 engine build only for emulator testing.
13. **NFR-A11Y:** WCAG contrast; external-keyboard playable.

**Honest limits:**
- No app can guarantee titles; this one reports measurable training outcomes honestly.
- **Engine strength depends on the phone.** Full-strength Stockfish on a modern phone is still far above any human, but very deep analyses take longer than on a computer.
- **Human-like Sparring and Lc0 Boa only switch on for phones fast enough to run them**; slower phones get Stockfish-based versions, clearly labelled.
- **Claude-written content** is engine-checked for every move and evaluation, but explanation wording can still be improved; the in-app report button feeds fixes (Section 3.10).
- **Testing on real phones:** automated tests run on free Android emulators; the final check on a physical phone is done by the player (M8 smoke checklist).
- **Perfect endgame answers for new positions need internet** (Lichess tablebase); the shipped curriculum is pre-verified and works offline.
- **If the phone is lost and no backup was made, the data is gone** — there is no cloud copy (D-07, D-12). The weekly backup reminder mitigates this.
- Explanation quality is the hardest requirement; templates guarantee no invented moves; wording quality is improved through player reports (Section 3.10).
- His 1608 rating is player-reported and Lichess-based; calibration absorbs the gap.

---

## 10. PHASED CLI AGENT BUILD PLAN & VERIFICATION GATES

Execute strictly sequentially (D-09). Tests: `vitest` (domain/unit); Playwright on the Vite build in desktop Chromium using the WASM engine or mocks (UI flows); Android instrumented tests on x86_64 emulators (plugins, SQLite, background work, resume). All run free on GitHub Actions (D-20); arm64-only checks run in the M8 player smoke test. Each gate re-runs earlier gates. Every gate includes: **no paid dependency added** (dependency licence/cost audit).

### Milestone M1: App Shell, On-Device Database, Engines & Feasibility Spike
- **Tasks:**
  1. Scaffold the repo (`app/`, `android/`, `tools/`, `content/`, `LICENSES/`), Capacitor Android project, signed debug/release build, sideload instructions in README.
  2. Bundle a modern SQLite plugin; apply `001_initial.sql`; migrations runner.
  3. `StockfishPlugin.kt` (arm64 binary packaged as `lib*.so`, UCI over pipes, Threads/Hash/MultiPV/`UCI_LimitStrength`/`UCI_Elo`; set `android:extractNativeLibs="true"` / `useLegacyPackaging = true` so the binary is extracted and executable) + `stockfish.wasm` fallback behind `engineBridge.ts`; `benchmark.ts`.
  4. **Feasibility spike:** choose the Maia/Lc0 integration path (Lc0 arm64 or ONNX Runtime Mobile) by measuring move time, APK size and memory on the low-end and high-end emulator profiles. If APK growth would exceed 150 MB *(proposed)* or no path works, ship with `lc0Mode='OFF'` and Stockfish fallbacks; otherwise ship `lc0Mode='AUTO'` (per-phone switch, Section 3.9).
  5. `complexityIndex.ts` (Win%, tiers, near-equal, PCI) and `drawRules.ts`.
- **Verification Gate:** APK installs and launches offline on a free Android emulator matrix — Android 10 (API 29) with 4 GB RAM (low-end profile), and the latest stable Android (high-end profile) *(proposed matrix)*; `SELECT json_valid('{}')` and all schema triggers pass on each; native Stockfish returns legal moves at depth ≥ 20; the draw-avoidance rule declines a repetition when ahead by ≥ the configured margin; `UCI_Elo` cap honoured; killing the native engine mid-search falls back to WASM with the same FEN; PCI ≥ 60 on sharp tactical FENs and < 25 on symmetrical opening FENs *(D-21: sponsor accepted ~60 as the 'sharp' threshold on 29 Nov 2026; the spec formula and weights give ~61–64 for the sharpest screened positions, so the original > 70 was unreachable without re-tuning)*; draw-rule suite passes; spike result documented, `lc0Mode` set, and the per-phone switch turns Maia/Lc0 on for the high-end profile and off for a deliberately throttled profile.

### Milestone M2: Iron-Discipline Arena, Ladder, Calibration & Zero-Takeback
- **Tasks:**
  1. `gameService` (create, getActive, commitMove with `clientMoveId`, claimDraw, resign, getReview); CI grep: no undo/takeback/deleteMove/setPosition for active games.
  2. `IronChessboard.tsx` (chessground, clock presets incl. Classical, Touch-Move lock, Review mode, engine fallback banner), screen-awake during games.
  3. 4-step Difficulty Ladder (Sparring human-like or Stockfish-limited, Club+, Master, Hard-Apex) + Hard-mode resistance metrics.
  4. Calibration flow (benchmark, assessment games, puzzle test, seeded from 1608); start 30-day baseline.
  5. Clock freeze on background/kill and exact resume (D-17), with `game_interruptions` logging.
- **Verification Gate:** play 5 moves, force-stop the app, relaunch → exact FEN and clocks identical to the moment of stopping, an interruption row logged, zero undo controls; DB rejects deleting the active game; duplicated `clientMoveId` creates no extra move; DB rejects a second active game and any move deletion/rewrite; Review is unavailable while `ACTIVE` and fully navigable after `COMPLETED`; Touch-Move forces the touched piece; every clock preset (incl. `90+30` and `90/40+30+30`) runs correctly (FR-RULE-03); calibration writes a rating and module levels; a simulated month of results triggers monthly re-calibration of ladder strengths (FR-PLAY-01); a Hard-mode game stores resistance metrics (FR-PLAY-02); a specialist mode can be started with any ladder cap (FR-PLAY-05).

### Milestone M3: Template-Only 4-Layer Coach, Mistake Journal & Root-Cause
- **Tasks:**
  1. `featureExtractor.ts`: Hanging Pieces, Forks, Pins, Skewers, Discovered Attacks, Back-Rank Weakness, Overloaded Defenders, Outposts, Isolated/Backward Pawns, King-Shelter Holes, Open Files, Bad Bishops.
  2. `coachTemplates.ts` + `templates/` (≥ 1 plain-language template per motif/law per layer, judgment-call variants, generic fallbacks) + SAN legality verifier. CI dependency check: no LLM/AI client libraries.
  3. `rootCause.ts`; `AutopsyCard.tsx` + Consequence Sandbox; background analysis in `AnalysisService.kt` with progress notification.
  4. Mistake Journal: every Inaccuracy/Mistake/Blunder from in-app games → `mistake_journal`; graduation at 3 consecutive clean solves.
- **Verification Gate:** tier classification matches the $\Delta W$ thresholds on a labelled test set (FR-COACH-01); 10 known blunder FENs → 100% of referenced moves are whitelisted legal SAN; 0 `template_violation` across the test corpus; live Coaching-Mode autopsy ≤ 2.0 s on the low-end emulator profile using the Coaching budget; near-equal positions render the judgment-call variant; Sandbox exit restores the blundered FEN; an Inaccuracy, a Mistake and a Blunder each create a journal item; an item retires only on the 3rd consecutive clean solve (logged in `journal_attempts`); a synthetic game with a known collapse tags the correct earlier move as root cause (FR-COACH-08); post-game analysis continues with the app backgrounded and shows a progress notification, and uses Cloud Eval when online (FR-COACH-09); Impulsive-Blitz and Sink-Hole flags fire on synthetic timed moves (FR-TOUR-01).

### Milestone M4: Lichess Integration (Free APIs) & Live-Game Separation
- **Tasks:**
  1. `oauth.ts` (PKCE, custom-scheme redirect, Keystore token), `queue.ts` (global single-flight, 429 pause 60 s + backoff), `explorer.ts` (token), `cloudEval.ts`, `tablebase.ts`, `gamesSync.ts` (NDJSON, on open + daily WorkManager).
  2. OTB PGN import (file picker, paste, share-to-app); analysis + Root-Cause + Mistake Journal for imported games.
  3. Bot sparring bridge via Board API + challenges; annotated PGN/study export.
  4. Live-game separation audit.
- **Verification Gate:** mocked + live tests: NDJSON clock parsing; Explorer requests carry a bearer token and are cached; two concurrent requests are serialised; a simulated 429 pauses the queue ≥ 60 s; imported games with Inaccuracy/Mistake/Blunder moves create journal items; mocked bot challenge starts a game with analysis locked and no BOT-upgrade call exists; exported PGN contains `[%eval]`, `[%clk]`, `[%cal]`; token absent from SQLite, logs and backup file; airplane mode leaves play/drills/review working; no code path analyses positions from a live human game.

### Milestone M5: Opening Warfare Lab & Opponent Scouting
- **Tasks:**
  1. `tools/build_openings.ts` (lichess-org/chess-openings) and content packaging with `tools/verify_content.ts`.
  2. Multi-Arsenal Repertoire Manager (4 types per colour from day one; coverage White / Black vs 1.e4 / Black vs 1.d4-c4-Nf3; versioning; PGN & Study import; Briefing Cards; model-game links; trap alerts).
  3. `srsScheduler.ts` (weighted multi-arsenal sessions, FSRS/SM-2, Shock Injection with live or cached Explorer, skip when unavailable), Opening Debrief, blitz line-testing, Bridge.
  4. Studies two-way sync; Novelty Lab (background, online); `dossier.ts` (username online, PGN offline).
- **Verification Gate:** import a PGN into two arsenals; session interleaves per weights; wrong moves cannot be undone; a shock triggers and grades (and is skipped cleanly offline with no cache); Bridge spawns a live game from a leaf FEN; Debrief finds the first deviation on 5 test games; study push→pull round-trip leaves the repertoire unchanged; Briefing shows before first drill; trap alerts fire on tagged nodes; Novelty Lab returns only lines within ±0.20 and > 60%; dossier from a sample PGN produces a 30-minute Kill-Prep drill set; each repertoire line opens its linked plans/model games (FR-OPEN-03); a line-test game replays a repertoire line and reports the first deviation (FR-OPEN-06).

### Milestone M6: Middlegame Crucible, Practical Nightmare & Boa
- **Tasks:**
  1. Practical Nightmare (with ladder cap and device budgets) and Boa (Lc0 if enabled, else Stockfish positional) in `orchestrator.ts`.
  2. Curated starter sets that pass `verify_content.ts`: 12 Pawn Structure Playbooks (prioritised to his repertoire), 5 Pillars, Only-Move Gauntlet, GM Solitaire (move + plan scoring).
  3. Blind Visualisation Gym (no dragging, tree submission, 60 s Fading Board), Prophylaxis prompts, Weekly Assessment, Chaos Arena.
- **Verification Gate:** Blind Mode blocks drag; Fading Board hides pieces at 60 s; Nightmare picks a higher-PCI sound move over a sterile equal alternative and plays $m_1$ when only one sound move exists; Boa labels itself correctly when on Stockfish fallback; weekly assessment changes next week's plan weights; content that has not passed `verify_content.ts` cannot be loaded; structure playbooks are ordered by frequency in his repertoire (FR-MID-01); GM Solitaire scores both move and stated plan (FR-MID-02); each of the 5 Pillars has a playable starter set (FR-MID-04); Only-Move positions all have ≥ 250 cp gap to the 2nd move (FR-MID-05); Chaos Arena starts each listed material ratio (FR-MID-06).

### Milestone M7: Puzzles, Woodpecker, Endgames & Stamina Labs
- **Tasks:**
  1. `tools/build_puzzle_pack.ts` (CC0 CSV → rating-sliced SQLite pack, default 1000–2400; measure size) and first-run import into `puzzles`, `puzzle_themes`, `puzzle_openings`.
  2. Puzzle ladder, motif drilling weighted to missed themes, daily 15-minute warm-up, permanent failed set.
  3. `woodpecker.ts` (300–800 immutable sets, halving cycles, 48–72 h cooldown with logged player override, blind submission at threshold).
  4. `tools/verify_endgames.ts` (probe Lichess tablebase at build time → `tablebase_verified`), endgame curriculum, Syzygy Torture (online), Decomposition, practical endgame sparring.
  5. Asymmetric Torture, Swindle, Clutch Conversion and Fatigue Gauntlet launchers.
- **Verification Gate:** DB rejects locking a 299-puzzle set and any change after locking; Cycle 2 blocked during cooldown unless overridden (override logged); every ≤ 7-piece curriculum position matches its stored tablebase result offline; a win beyond the 50-move horizon is flagged; failed puzzles appear in the permanent set; motif drilling over-weights his top missed themes; warm-up capped at 15 min; decomposition steps pieces off/on in order; Fatigue Gauntlet launches the 20-minute sprint immediately after the classical game; Swindle/Conversion start inside their eval ranges; installed app size fits a mid-range phone (recorded); the puzzle ladder rating moves after attempts and is stored in `puzzle_attempts` (FR-TAC-01); puzzles at/above the blind threshold accept only a full submitted line (FR-TAC-04); Syzygy Torture flags a win-to-draw move online and is limited to pre-verified positions offline (FR-END-02); practical endgame sparring reports conversion speed, fortress recognition and 50-move awareness (FR-END-04).

### Milestone M8: Plans, War Room, Baseline/KPIs, Backup & Release Hardening
- **Tasks:**
  1. `planGenerator.ts` (weekly, daily, Tournament Countdown + reminder notifications).
  2. `readinessEngine.ts` (KPIs, Day-30 recalibration into `kpi_targets`, monthly re-calibration, Readiness Index).
  3. War Room screens + self-report export (PDF/Markdown) + PGN/CSV export.
  4. `backup.ts` (export/restore via share sheet / Storage Access Framework, weekly reminder, schema-version check, `audit_log`), "delete all data".
  5. `tools/verify_content.ts` full run, in-app "Report this explanation" flow, and "Share explanation reports" export.
  6. Release hardening: signed release APK, R8/proguard rules for plugins, battery/background behaviour, licence/About screen with source link, WCAG + keyboard audit, final dependency cost audit.
- **Verification Gate:** full test suite passes on both emulator profiles; the player installs the release APK on his own phone and completes the smoke checklist in README (install, calibration, one game with a force-stop and resume, one SRS session, one puzzle, airplane-mode check, backup/restore) — any failure blocks release; backup → uninstall → reinstall → restore reproduces every table exactly (row counts + checksums) and does not contain the token; weekly plan weights opening/middlegame highest until stable and the daily session follows warm-up → module → sparring → review; adding a tournament date switches on Countdown Mode; Day-30 recalibration writes `kpi_targets` with an audit trail; War Room shows phase accuracy, Pareto, and retention/puzzle/sparring/rating trends; airplane-mode smoke test passes across all modules; dependency audit shows ₹0 cost; self-report export produces PDF and Markdown (FR-STAT-04); the weekly backup reminder fires (FR-DATA-02); "delete all data" empties the database and removes the Keystore token (FR-DATA-03).

---

## 11. ACCEPTANCE CRITERIA (RELEASE SIGN-OFF)

1. In an active tournament-mode game (incl. Hard), no control or code path can undo, hint, or reveal analysis; after the game, full replay opens. Verified by UI tests, CI grep, and DB triggers.
2. Every flagged move shows a template explanation whose variation matches engine best play at the agreed depth/budget; 0 non-whitelisted SAN tokens. Verified by automated sampling.
3. Coaching Mode and drills give immediate feedback; tournament modes expose nothing before the end. Verified by UI tests.
4. Near-equal positions present alternatives. Verified by sampling.
5. Repertoire lines across all 4 arsenal types resurface on schedule. Verified against `srs_review_log`.
6. Inaccuracies, Mistakes and Blunders all enter the Mistake Journal; items retire only after 3 consecutive clean solves. Verified by scheduler tests and DB check.
7. Airplane mode: play, drills, review, SRS, Woodpecker, journal, coaching, endgame curriculum and War Room all work. Verified by an offline test run.
8. One week of imported games produces a recurring-mistake report that matches a hand-checked test set of games with known, engine-confirmed mistakes. *(Post-release check PR-1: after his first real week, the player confirms the report reflects his games.)*
9. Every shipped ≤ 7-piece curriculum position matches the tablebase; 50/75-move and threefold/fivefold rules trigger correctly. Verified by automated suite.
10. Force-stopping the app or taking a phone call mid-game and returning resumes the exact position with the clock frozen at the moment of leaving and no lost or duplicated moves. Verified by automated interruption tests.
11. Backup and restore reproduce all data on a fresh install; the token is never in the backup. Verified by checksum test.
12. No code path surfaces engine analysis for positions from a live human game. Verified by feature and dependency audit.
13. No LLM/AI client library, API call or on-device language model exists in the codebase. Verified by dependency audit.
14. Woodpecker sets lock only at 300–800 puzzles and never change after. Verified by DB tests.
15. Lichess calls are authenticated where required, cached, single-flight, and respect 429 backoff.
16. ₹0 spend: no dependency, service, or distribution step requires payment. Verified by dependency/licence audit.
17. All shipped content passes `tools/verify_content.ts` (legality, engine agreement, eval wording, tablebase, licence) and every coaching card has a working "Report this explanation" button.
18. Every functional requirement (FR-*) maps to at least one check in this list or a milestone gate — see Appendix C.

---

## 12. OPEN INPUTS (STILL TO CONFIRM — DO NOT ASSUME)

| # | Input | Placeholder until confirmed |
| :--- | :--- | :--- |
| OI-01 | Current opening repertoire (or build all arsenals from scratch) | Empty arsenals; import or build in-app |
| OI-02 | Main time controls at his target events | Classical + Rapid presets both enabled |
| OI-03 | Weekly training hours | Daily session ~60–90 min, editable |
| OI-04 | Target tournament calendar (next 12 months) | None; Countdown activates when an event is added |
| OI-05 | Confirm the proposed "recent Android" definition (Android 10+, arm64, ≥ 4 GB RAM, ≥ 1.5 GB free) | Used as stated in D-19 |
| OI-06 | FIDE / AICF IDs and official ratings (if any) | Nullable fields |
| OI-07 | Create the empty public repo `ahilsakthi/grandmaster-forge` (this session cannot create repos) | **Needed before M1** |
| OI-08 | Keep the backup copy of the release signing key that Claude generates in M1 | Needed at M1 |
| OI-09 | A separate free Lichess account to upgrade to a BOT for bot-bridge tests (BOT upgrade is irreversible — never his main account), plus his own Lichess sign-in for live import/Explorer tests | Needed by M4; M4 uses mocks until then |

---

## APPENDIX A — MERGE TRACEABILITY (WHAT CAME FROM WHERE)

| Area | From Grandmaster Forge v2.0 | From Championship BRD v1.1 | Changed in v4.0 |
| :--- | :--- | :--- | :--- |
| Platform | Next.js PWA + FastAPI + PostgreSQL + Redis + cloud workers | Web first, mobile later; on-device engine | **Android-only, on-device, no server** (D-12–D-14) |
| Directives | Zero takeback, grounded coaching, Lichess separation, offline failover, gated build | Live-game separation, licensing | Zero-cost invariant added; templates-only; token in Keystore |
| Goals/KPIs | KPI structure | Baseline-first, honest limits | Resized for ~1600 Rapid (D-06) |
| Users | Player/Coach/Admin roles | Player, family sponsor, coach | **Player only** (D-07) |
| Engines | Apex, Boa Lc0 (GPU), Practical Nightmare, Torture | 4-step ladder, Maia-style sparring, calibration | Fixed bots dropped (D-05); GPU removed; Lc0/Maia switched on per phone |
| Coaching | Fact sheet, 4 layers, legality guardrail, Root-Cause, Sandbox | Templates-only, near-equal, sampling audits | No LLM anywhere (D-02); journal includes Inaccuracies (D-15) |
| Openings | 4 arsenals, briefings, SRS + shock, Novelty Lab, Dossier, Bridge | Coverage structure, model games, debrief, line-testing, traps, Studies sync | All arsenals day one (D-08); shocks fall back to cache/skip offline |
| Middlegame | Blind Gym, Fading Board, 5 Pillars, Only-Move, GM Solitaire, Chaos | Repertoire-driven structures, plan scoring, weekly assessment, content governance | — |
| Tactics | 6.19M puzzles, Woodpecker 300–800, blind submission, blunder→SRS | Motif weighting, warm-up, failed set | On-device rating-sliced pack; 3-solve graduation (D-03) |
| Endgames | 7-man Syzygy, DTZ | Draw rules, decomposition, practical sparring, labelling | Build-time tablebase verification for offline use |
| Lichess | OAuth, proxy, cloud eval, NDJSON, study export | Limits, terms, bot bridge, External Engine, Studies sync, OTB import | Called directly from the phone; Explorer authenticated; External Engine dropped (needs a server); bot bridge via Board API |
| Analytics | War Room, Readiness, stamina | Plans, Countdown, recurring-mistake report, sponsor view | Sponsor/coach view dropped; self-report export instead |
| Data | PostgreSQL schema, RLS | Indicative entities | SQLite schema with DB-enforced integrity; backup/restore added |
| Interruptions | Wall-clock time deducted on return | Resume exactly where stopped | **Clock freezes; pauses logged** (D-17) |
| Draw refusal | Stockfish Contempt setting | — | Orchestrator draw-avoidance rule (Contempt no longer exists in modern Stockfish) |
| Cost | ₹3,250–6,500/month | — | **₹0** |
| Courses | — | "Later" | Not included (D-16) |
| Builder & content | — | Strong player/editor sign-off on content | Claude builds and writes content; engine verification replaces human sign-off; in-app report button (D-18) |
| Devices | Any browser (PWA) | Mid-range phone | Any recent Android, per-phone feature switching (D-19) |

## APPENDIX B — VERIFIED EXTERNAL FACTS (CHECKED 21 NOV 2026)
- Lichess Opening Explorer rejects anonymous requests since early March 2026; API users must send an OAuth token; host in use `explorer.lichess.org`.
- Lichess puzzle database: 6,193,530 rated, theme-tagged puzzles, CC0 (as of 11 Nov 2026, per Championship BRD v1.1).
- Lichess tablebase: `tablebase.lichess.ovh`, ≤ 7 pieces, standard rules, no castling rights.
- Lichess API etiquette: one request at a time; on HTTP 429 wait a full minute.


## APPENDIX C — REQUIREMENT-TO-TEST TRACEABILITY

Every functional requirement and where it is verified (AC-18).

| Requirement | Verified by |
| :--- | :--- |
| FR-COACH-01 | M3 gate (tiers on known FENs) |
| FR-COACH-02 | M3 gate (10 blunder FENs); AC-2 |
| FR-COACH-03 | M3 gate (no AI libraries); AC-13 |
| FR-COACH-04 | M3 gate (Inaccuracy/Mistake/Blunder → journal); M4 gate (imported games); AC-6 |
| FR-COACH-05 | M3 gate (3rd clean solve); AC-6 |
| FR-COACH-06 | M3 gate (judgment-call variant); AC-4 |
| FR-COACH-07 | M3 gate (Sandbox exit restores FEN) |
| FR-COACH-08 | M3 gate (root-cause synthetic game) |
| FR-COACH-09 | M3 gate (background analysis) |
| FR-DATA-01 | M8 gate (backup → reinstall → restore checksums); AC-11 |
| FR-DATA-02 | M8 gate (reminder) |
| FR-DATA-03 | M8 gate (delete all data) |
| FR-END-01 | M7 gate (curriculum matches tablebase offline); AC-9 |
| FR-END-02 | M7 gate (Syzygy Torture) |
| FR-END-03 | M7 gate (decomposition) |
| FR-END-04 | M7 gate (practical sparring metrics) |
| FR-END-05 | M1 gate (draw-rule suite); M7 gate (50-move horizon); AC-9 |
| FR-LICH-01 | M4 gate (token in Keystore, not in DB/logs/backup) |
| FR-LICH-02 | M4 gate (NDJSON sync) |
| FR-LICH-03 | M4 gate (Cloud Eval → engine fallback) |
| FR-LICH-04 | M4 gate (Explorer/tablebase cache) |
| FR-LICH-05 | M4 gate (OTB import → journal) |
| FR-LICH-06 | M4 gate (single-flight, 429 pause); AC-15 |
| FR-LICH-07 | M4 gate (live-game audit); AC-12 |
| FR-LICH-08 | M5 gate (study round-trip) |
| FR-LICH-09 | M4 gate (bot challenge, no BOT upgrade) |
| FR-LICH-10 | M4 gate (PGN tags) |
| FR-MID-01 | M6 gate |
| FR-MID-02 | M6 gate |
| FR-MID-03 | M6 gate (drag blocked, 60 s fade) |
| FR-MID-04 | M6 gate |
| FR-MID-05 | M6 gate |
| FR-MID-06 | M6 gate |
| FR-MID-07 | M6 gate (assessment changes plan weights) |
| FR-MID-08 | M6 gate (content that has not passed `verify_content.ts` cannot be loaded); M8 `verify_content.ts` run; AC-17; DB check |
| FR-OPEN-01 | M5 gate (two arsenals, weighted session); AC-5 |
| FR-OPEN-02 | M5 gate (Briefing before first drill) |
| FR-OPEN-03 | M5 gate (linked plans/model games) |
| FR-OPEN-04 | M5 gate (shock + no undo) |
| FR-OPEN-05 | M4 gate (Explorer token + cache); AC-15 |
| FR-OPEN-06 | M5 gate (Debrief on 5 games; line-test) |
| FR-OPEN-07 | M5 gate (trap alerts) |
| FR-OPEN-08 | M5 gate (Novelty filters) |
| FR-OPEN-09 | M5 gate (30-minute Kill-Prep) |
| FR-OPEN-10 | M5 gate (Bridge from leaf FEN) |
| FR-OPEN-11 | M5 gate (study round-trip) |
| FR-PLAN-01 | M8 gate (weekly weights) |
| FR-PLAN-02 | M8 gate (daily session order) |
| FR-PLAN-03 | M8 gate (Countdown) |
| FR-PLAY-01 | M2 gate (monthly re-calibration) |
| FR-PLAY-02 | M2 gate (resistance metrics) |
| FR-PLAY-03 | M1 gate (benchmark); M2 gate (calibration) |
| FR-PLAY-04 | M1 gate (offline launch, native+WASM); AC-7 |
| FR-PLAY-05 | M2 gate (specialist mode + cap) |
| FR-RULE-01 | M2 gate (no undo controls, DB rejects delete/rewrite); AC-1 |
| FR-RULE-02 | M2 gate (Touch-Move) |
| FR-RULE-03 | M2 gate (clock presets) |
| FR-RULE-04 | AC-3 |
| FR-RULE-05 | M2 gate (Review after COMPLETED); AC-1 |
| FR-STAT-01 | M8 gate (phase accuracy) |
| FR-STAT-02 | M8 gate (Pareto); AC-8 |
| FR-STAT-03 | M8 gate (trends from srs_review_log, rating_history) |
| FR-STAT-04 | M8 gate (self-report export) |
| FR-TAC-01 | M7 gate (ladder rating, pack import) |
| FR-TAC-02 | M7 gate (motif weighting) |
| FR-TAC-03 | M7 gate (lock, cooldown); AC-14 |
| FR-TAC-04 | M7 gate (blind submission) |
| FR-TAC-05 | M7 gate (15-min warm-up) |
| FR-TAC-06 | M3 gate (journal SRS); AC-6 |
| FR-TOUR-01 | M3 gate (time flags) |
| FR-TOUR-02 | M7 gate (Fatigue sprint) |
| FR-TOUR-03 | M7 gate (Swindle/Conversion ranges) |
| FR-TOUR-04 | M8 gate (Countdown) |

*Prepared 21 Nov 2026 by merging Grandmaster Forge v2.0 and Championship Chess Trainer BRD v1.1 with sponsor decisions D-01 to D-20. This is a requirements document: nothing has been built, bought, or committed.*
