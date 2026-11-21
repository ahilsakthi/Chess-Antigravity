# 15-minute player smoke test (BRD §10 M8 gate)

Do this on **your own phone** with the release APK, after installing it (see SIDELOAD.md). It checks the
things the free test machines cannot: the real phone engine, real interruptions, and your files.
**Any "No" blocks the release** — write down which step failed and what you saw.

Tick each box. Times are a guide.

## 1. Install and first launch (2 min)
- [ ] The app installs from the `-arm64-v8a.apk` file and opens with Wi-Fi **and** mobile data switched off.
- [ ] The phone speed test finishes and the home screen appears (no error banner about the engine).
- [ ] Settings → About shows the licences (Stockfish, GPLv3) and the link to the source code.

## 2. Calibration (2 min)
- [ ] Start calibration; answer at least the first puzzle of the puzzle test. Progress is saved if you leave.

## 3. One game with a force-stop and resume (4 min)
- [ ] Start a Sparring game (any time control). The screen stays on while you think.
- [ ] Play 5 moves. The computer replies each time within a few seconds.
- [ ] Note the position and both clocks. Press Home, then open the phone's Settings → Apps → Grandmaster
      Forge → **Force stop**. Wait 30 seconds.
- [ ] Open the app again: you are back in the **same game**, same position, and the clocks show the same
      times as when you left (frozen while away). No move is missing or doubled.
- [ ] There is no Undo / Take back / Hint / evaluation anywhere during the game.
- [ ] Ask a friend to phone you mid-game (or receive any call): after the call the clock was frozen and the
      app says "Paused — tap to resume".
- [ ] Finish the game (or resign). The review screen opens with free navigation.
- [ ] Leave the app while "Analysing your game" runs: a progress notification appears with a Cancel button,
      and the analysis finishes (or continues) when you come back.

## 4. Opening drill (1 min)
- [ ] Do one opening (SRS) session of at least 3 positions.

## 5. One puzzle (1 min)
- [ ] Solve (or fail) one tactics puzzle; the result is recorded.

## 6. Airplane mode (2 min)
- [ ] Switch on airplane mode. Play, a puzzle, an opening drill, the game review and the War Room all still work.
- [ ] Lichess screens show "Lichess features need internet" instead of an error.

## 7. Backup and restore (3 min)
- [ ] Settings → Backup → *Save backup* to Google Drive (or Files). The file appears there.
- [ ] Open the backup file's name/size: it is not empty. (Your Lichess sign-in is never inside it.)
- [ ] Settings → Backup → *Restore*, choose the same file: the app restarts with your games, drills and
      puzzle history unchanged.

## Optional (only if you use Lichess)
- [ ] Sign in to Lichess; your recent games import when the app opens.
- [ ] Leave the app closed overnight on Wi-Fi: the next morning new games appear shortly after opening.

Result: ☐ All passed  ☐ Failed at step ____ — details: __________________________
