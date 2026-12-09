# Product-manager review (hands-on)

Reviewer role: senior PM, persona = a non-developer player (about 1600-2000) preparing for tournaments, phone only.
Method: the demo build in Chromium at 390x844 (device scale 2) driven with Playwright, every screenshot looked at; plus the
real on-device services (`createRealServices` over sql.js and the Node Stockfish) driven from vitest for the flows where the
demo differs; plus reading `app/src/integration/realServices.ts` and `realTraining.ts` for state bugs.
Base: `origin/main` at 81e695e. Branch: `pm-review`.

Severity: P0 = a core flow cannot complete / data loss. P1 = a main flow is broken or silently misleading.
P2 = clear friction, wrong or misleading information. P3 = polish.

## What could NOT be verified (honest list)

- Nothing was run on a real phone: native Stockfish speed, real Android notifications / installer / share sheet, real
  screen-keep-awake, real back-button behaviour.
- Kill and resume of a live game was checked by reading the code and the existing tests only (the demo keeps state in memory,
  so a page reload loses it).
- Claiming a draw (threefold / 50-move) and a real flag fall were not played by hand; covered by existing unit tests only.
- Lichess sign-in, import and bot sparring need the network and real accounts; only the offline / demo behaviour was seen.
- Real puzzle and opening content quality was not played through (the demo has a handful of puzzles and positions).
- Demo-only artefacts are NOT counted as defects: a pre-filled "Readiness 54", a sample game whose opening debrief text
  does not match its moves, import of an over-the-board game not appearing in the list.

## Issue log

| # | Sev | Screen | Steps to reproduce | Expected | Actual | Status |
| --- | --- | --- | --- | --- | --- | --- |
| PM-01 | P0 | Level check (real services) | Today > Check your level > speed test > Play assessment game 1 > finish or resign | The card shows 1/4, after four games the puzzle test unlocks and the rating is set | The count stays 0/4 forever: the screen never opens a calibration run, and a finished game is only counted when a run is open. A new user can never finish the level check, so no rating and no 30-day baseline | FIXED |
| PM-02 | P1 | Every drill (Openings practice, Puzzles, Middlegames, Endgame-style drills, Level check puzzle test) | Train > Openings > Practice > Got it > make a move | The "Correct / Not this time" text and the Next button appear where the player is looking | The 356 px board plus tabs fill the screen; the feedback and Next button render at y=791..905 of an 844 px screen, behind the bottom bar. The player sees the piece move and nothing else; nothing says it was right or wrong until they scroll | FIXED |
| PM-03 | P1 | Puzzles > Repeat rounds (real services) | Create set > Start round 1 | Puzzles of the round are solved here, the solved count rises, the next round opens after the cooldown | There is no way to solve a round puzzle; "Solved 0/400" never moves. After Start round 1 the button turns into "Start round 2", and tapping it shows a raw error ("Set is ACTIVE") | FIXED |
| PM-04 | P1 | Progress / Detailed stats (real services) | Brand-new user opens Progress | No readiness number until there is data | "Readiness 100": the takeback measure is 0 by definition and was the only measure, so the index is a perfect 100 before the first game | FIXED |
| PM-05 | P2 | Openings (5 tabs), Middlegames (7 tabs), Puzzles (5), Endgames | Open any of them | Tabs stay on one line so the content starts near the top | Tabs wrap to 3-4 rows and take half of the first screen; boards start below the fold | FIXED |
| PM-06 | P2 | Openings > My openings, After games | Look at an empty set or the Lichess study card | No instruction that cannot be followed | "Empty — import a PGN to start", "Import an arsenal first", "Import an arsenal to get lines to test": there is no place in the app to import a line (the service exists, no screen uses it) | FIXED (wording). The missing screen is PM-21 |
| PM-07 | P2 | Play > game end | Win on time (opponent flag falls) | "You won · opponent ran out of time" | The card says "You won" and then "Lost on time" | FIXED |
| PM-08 | P2 | Today | After the level check tap the big button four times without doing anything | Steps count as done only when the work was done | Each tap marks the step done before it is started: "3 of 4 steps done today", then "Today's training is done" with zero activity | FIXED. Sponsor rule: a plan step counts only once its work is finished. The Today button only opens the work (params from:'today', step) and ticks nothing; the screen doing the work ticks it through `ui/useStepCompletion.ts` (idempotent, rest day never ticks, FOCUS only on the screen the plan points at, arrival route irrelevant). Finished = WARMUP: 5 warm-up puzzles answered; FOCUS Openings: Practice session reaches "Session complete" after at least 1 line drilled (or a finished Bridge / line-test game); FOCUS Middlegame: 5 exercises answered (or a finished Chaos game); FOCUS Tactics: 10 puzzles answered in Solve / Repeat rounds / Missed puzzles; FOCUS Endgames: an endgame practice game COMPLETED; FOCUS Stamina: a COMPLETED sparring game once SPARRING is already done; SPARRING: a sparring game COMPLETED (a resignation inside the player's first 10 moves does not count); REVIEW: the "I have reviewed this game" button at the end of a game review (nothing can detect reading, so the player confirms). Plan screen "Done" buttons still work. Tests: `tests/ui/stepCompletion.test.tsx`, `tests/integration/stepCompletion.test.ts` |
| PM-09 | P2 | Back link | Play a game > Review this game (or Today > Check your level) | Back returns to where the player came from | The link says "Progress" and the Progress tab lights up, although the player came from Play or Today | FIXED |
| PM-10 | P2 | Game history > open a game | Open any game | The header says the outcome in words | "Sparring · 1-0" for a game the player lost as Black | FIXED |
| PM-11 | P3 | Level check | Open it on a new install | A disabled button says why | Disabled "Play assessment game 1" / "Start puzzle test" / "Finish level check" with no reason; at 4/4 the disabled button still says "Play assessment game 4" | FIXED |
| PM-12 | P3 | Detailed stats > Targets | Open it | Target has the same unit as Now | "71%" next to "90"; "0%" next to "0" | FIXED |
| PM-13 | P3 | Puzzles > Warm-up | Let the 15 minutes run out | A way to start again | "Warm-up done" with no button | FIXED |
| PM-14 | P3 | All boards | Look at the bottom row | Coordinates do not sit on pieces | Letters A-H are drawn over the pieces of the first rank; the board is oversized on drill screens | OPEN (cosmetic, chessground theme) |
| PM-15 | P3 | Settings | Scroll | Plain words | "Explanation reports", "Backup engine: standby (Stockfish WASM)", "Human-like engine: not included in this build" are developer language | OPEN |
| PM-16 | P3 | Today / Schedule step titles (real) | Open Schedule | One clear name | "Endgames (endgame curriculum)", "Opening drills (SRS)" repeat the name or show a code word | FIXED |
| PM-17 | P3 | Puzzles > Solve | Open it | Header is short | "Rating 1000 · your rating 1508 · White to move · themes: mate in 1" is crowded; the first demo puzzle is far below a 1600-2000 player (demo data; real selection not verified by hand) | OPEN |
| PM-18 | P3 | Level check | New user | A short first run | Four 15+10 games (about 2 hours) must be finished before the plan, rating or baseline exist; Today offers only this button until then | FIXED by sponsor decision D-29 (lighter start): the plan and a provisional rating (the player's own Lichess Rapid figure, marked provisional) are there from day one; the Level check is optional and short (speed test + about 18 puzzles, skippable, still listed on Progress); the first 4-6 real Sparring games (at least 10 player moves unless checkmate or the clock) refine the rating, provisional until 4 exist; the 30-day baseline starts at the first plan day. Tests: `tests/training/lighterStart.test.ts`, `tests/integration/pmReview.test.ts`, `tests/ui/newShell.test.tsx` |
| PM-19 | P3 | Today (real) | Open Today | Cheap | Counting due reviews builds a full opening session each time (it can look up shock lines); the count is capped by the session size, so "N reviews waiting" can be lower than the real number | OPEN |
| PM-20 | P3 | Openings > My openings | Look at the list | Tap a set to see or practise its lines | Rows are not tappable, there is no list of lines and no add-line screen; titles repeat ("Main (Classical)" then "1.e4 Main"); the sync card says "Arsenal" while the tab says "My openings" | OPEN (feature gap, not a defect in what exists) |
| PM-21 | P3 | Play result and Special games | Finish a Special game or endgame drill | "Done" goes back to where the game started | Done returns to the Play tab | FIXED |
| PM-22 | P3 | Play | Look at the strength line | A round figure | "Opponent strength: about 2083" | OPEN |

Wording checked and found fine: Today / Play / Train / Progress labels, resign confirmation ("Resign this game? It counts as a loss."),
delete-all (typed DELETE, resigns a live game only after the warning), backup messages ("Backup saved" only after the file exists),
update screen states (Update now, permission step, downloading with percentage, install prompt, failed with retry, ask-later banner),
dark theme (all four tabs, level check, drill), special games start with the right position, colour and clocks (Down material,
Lost position and Winning position start from banded positions; Long tournament day is classical 90+30).

## Fix log

All FIXED items are commits on the `pm-review` branch. Regression tests: `app/tests/integration/pmReview.test.ts` (real services: level check, Repeat rounds, new-user readiness) and `app/tests/ui/pmReview.test.tsx` (feedback scrolling, tabs, result text, back link, Done destination, hints, readiness, warm-up, wording).

Still OPEN: PM-14, PM-15, PM-17, PM-19, PM-20, PM-22.

PM-01 and PM-11 described the old four-game Level check; D-29 removed that screen flow (the Level check is now speed test + puzzles, no games), so they no longer apply as written. Their fixes (a run is opened for a finished calibration game, and a disabled step says why) still hold for the legacy `CALIBRATION` game mode and for the puzzles step.

### Audit round (independent audit of the PM fixes)

| Item | Sev | Finding | Fix |
| --- | --- | --- | --- |
| a | P2 | `createGame` opened a calibration run BEFORE the game existed and not atomically: a failed create left an orphan run; two quick taps left two open runs; an immortal open run blocks the monthly re-calibration (`RUN_IN_PROGRESS`) | The run is opened only after the game exists, through one atomic `INSERT ... WHERE NOT EXISTS` (`openRunIfNone`); duplicates are merged into the oldest run, empty orphans are pruned before the monthly check; a failed monthly run is removed instead of left open; `ensureProfile` no longer races (`INSERT OR IGNORE`). Tests: orphan, `Promise.all`, MONTHLY branch, stale duplicates, orphan pruning |
| b | P3 | A monthly run with fewer than 4 games made the status show "Play assessment game N" for a calibrated player; MONTHLY completion used the 2-draw prior | The assessment count is derived from real Sparring games, never from run rows; completing a MONTHLY run uses `MONTHLY_PRIOR_GAMES` (4). Tests in `lighterStart.test.ts` and `pmReview.test.ts` |
| c | P3 | The Level check screen always passed `engineStrengthCap: seedRating` | Moot under D-29: the screen no longer starts games, every game's opponent comes from the adaptive opponent. `nextAssessmentCap` stays in the domain, unused by the UI (documented in D-29 and the screen header) |
| d | P3 | Review > open game > All games lost the `from` parameter, so Back reverted to Progress | `from` is kept; test opens Review from Play, opens a game, goes back, and checks the link still says Play |
| e | P3 | Weak tests in `tests/ui/pmReview.test.tsx` | Rewritten: the `from` test now walks Today > Level check > Progress > Level check; the tab test checks the computed scroll offset; the CSS test reads the file relative to the test, not the working directory; the PM-04 test now renders Progress and checks its dash (and number); the PM-03 test answers the round puzzle on the board and checks the submit call and the moving count |
| f | P3 | A double submit on Repeat rounds threw a raw sqlite UNIQUE error | A second submit of the same puzzle in one round is refused in words ("You already answered this puzzle in this round. Go on to the next one."); a simultaneous pair counts once. Test on the real services |
| g | doc | ROUND mode and the meaning of a null readiness were undocumented | BRD section 5.1 now describes both |

Not verified (D-29): the real feel of a 15-minute puzzle check on a phone, the engine strength of a first game on a real device (the tests use the Node engine at depth 6), and how a Master / Apex first-game result should weigh in (those games count toward the four but add no strength evidence, because D-27 stores no cap for them).

Not verified: a real Android device (touch feel, Stockfish speed, the installer hand-off of the update screen).
