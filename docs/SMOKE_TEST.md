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
- [ ] Settings → *Backup & restore* → **Export backup**, save to Google Drive (or Files). The app says "Backup ready" only after the file really exists there.
- [ ] Open the backup file's name/size: it is not empty. (Your Lichess sign-in is never inside it.)
- [ ] Settings → *Backup & restore* → **Restore from file**, choose the same file: the app restarts with your games, drills and
      puzzle history unchanged.
- [ ] **Uninstall, reinstall, restore:** with the backup file saved outside the app, uninstall the app, install the
      same release APK again, open it and use **Restore from file**. Games, drills and puzzle history are back.
      (Lichess sign-in is *not* restored; that is intended.)

## 8. Delete all data (1 min)
- [ ] Only if you are signed in to Lichess: Settings → **Delete all data…** → type DELETE → confirm.
- [ ] The app returns to first-run, and Settings → *Lichess account* shows **signed out** (the sign-in was removed,
      not just hidden). Signing in again asks Lichess for permission afresh.
- [ ] Logcat/diagnostics check (optional, by a helper with a USB cable): no line of `adb logcat` contains your Lichess token.

## Optional (only if you use Lichess)
- [ ] Sign in to Lichess; your recent games import when the app opens.
- [ ] **Lichess bot game** (needs the bot-sparring switch on): start a game against a Lichess BOT account, play a few
      moves, press Home for 10 seconds and come back: the game is still live and moves continue. Turn Wi-Fi off and
      on mid-game: the game recovers (or ends cleanly) and analysis stays locked until Lichess says the game is over.
      This exercises the native streaming plugin, which cannot be tested by the free test machines.
- [ ] Leave the app closed overnight on Wi-Fi: the next morning new games appear shortly after opening.

Result: ☐ All passed  ☐ Failed at step ____ — details: __________________________
