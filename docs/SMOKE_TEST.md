# 15-minute player smoke test (BRD §10 M8 gate)

Do this on **your own phone** with the release APK, after installing it (see SIDELOAD.md). It checks the
things the free test machines cannot: the real phone engine, real interruptions, and your files.
**Any "No" blocks the release** — write down which step failed and what you saw.

Tick each box. Times are a guide.

## 1. Install and first launch (2 min)
- [ ] The app installs from the `-arm64-v8a.apk` file and opens with Wi-Fi **and** mobile data switched off.
- [ ] The Today screen appears with four tabs at the bottom (Today, Play, Train, Progress) (no error banner about the engine). The phone speed test does **not** run by itself: you start it in section 2.
- [ ] Progress → gear icon (top right) → Settings → *About & licences* shows the licence line and the source-code link; **Licences and source code** opens the About screen with the component list (Stockfish, GPLv3).

## 2. Level check (2 min)
- [ ] Progress → **Level check** (or the big button on Today) → card *1 · Phone speed test* → tap **Run speed test** (about 10 seconds, the button says "Measuring…"). The card gets a tick. (Settings → *Engine* also has **Re-run phone speed test**.)
- [ ] Card *3 · Puzzle test* → **Start puzzle test** (it unlocks only after the speed test); answer at least the first puzzle. Progress is saved if you leave.

## 3. One game with a force-stop and resume (4 min)
- [ ] Play tab → **Play** (optionally open *Options* to pick a time control). The opponent is chosen automatically. The screen stays on while you think.
- [ ] Play 5 moves. The computer replies each time within a few seconds.
- [ ] Note the position and both clocks. Press Home, then open the phone's Settings → Apps → Chess Instinct
      Forge → **Force stop**. Wait 30 seconds.
- [ ] Open the app again: you are back in the **same game**, same position, and the clocks show the same
      times as when you left (frozen while away). No move is missing or doubled.
- [ ] During the game the screen shows only the board, both clocks and **Resign**: no Undo / Take back / Hint / evaluation anywhere.
- [ ] Ask a friend to phone you mid-game (or receive any call): after the call the clock was frozen and the
      app says "Paused — tap to resume".
- [ ] Finish the game (or resign). The review screen opens with free navigation.
- [ ] The first time a game is analysed in the background, Android asks to allow notifications (this is when the question appears, not at install). Allow it, then leave the app while "Analysing your game" runs: a progress notification appears with a Cancel button,
      and the analysis finishes (or continues) when you come back.

## 4. Opening drill (1 min)
- [ ] Train → **Openings** → *Practice*: do one session of at least 3 positions.

## 5. One puzzle (1 min)
- [ ] Train → **Puzzles**: solve (or fail) one puzzle; the result is recorded.

## 6. Airplane mode (2 min)
- [ ] Switch on airplane mode. Play, a puzzle, an opening drill, the game review (Progress → Game history) and Progress → Detailed stats all still work.
- [ ] Lichess screens show a banner "… needs internet (Lichess). Everything else keeps working offline." (and the message "Lichess features need internet" if you tap a Lichess action) instead of an error.

## 7. Backup and restore (3 min)
- [ ] Settings → *Backup & restore* → **Export backup**, save to Google Drive (or Files). The app says "Backup saved: <file name>" only after the file really exists there (if you close the save window it says "Not saved" instead).
- [ ] Open the backup file's name/size: it is not empty. (Your Lichess sign-in is never inside it.)
- [ ] Settings → *Backup & restore* → **Restore from file**, choose the same file: the app says "Backup restored (N games)." and your games, drills and
      puzzle history are unchanged.
- [ ] **Uninstall, reinstall, restore:** with the backup file saved outside the app, uninstall the app, install the
      same release APK again, open it and use **Restore from file**. Games, drills and puzzle history are back.
      (Lichess sign-in is *not* restored; that is intended.)

## 8. Delete all data (1 min)
- [ ] Only if you are signed in to Lichess: Settings → **Delete all data…** → type DELETE → confirm.
- [ ] The app says "All data deleted." and returns to first-run, and Settings → *Lichess account* shows the **Sign in with Lichess** button again instead of "Signed in as …" (the sign-in was removed,
      not just hidden). Signing in again asks Lichess for permission afresh.
- [ ] Logcat/diagnostics check (optional, by a helper with a USB cable): no line of `adb logcat` contains your Lichess token.

## Optional (only if you use Lichess)
- [ ] Settings → *Lichess account* → **Sign in with Lichess**; your recent games import when the app opens (or tap **Import games now**).
- [ ] **Lichess bot game** (needs the bot-sparring switch on): Train → **Special games** → *Against a Lichess bot*: start a game against a Lichess BOT account, play a few
      moves, press Home for 10 seconds and come back: the game is still live and moves continue. Turn Wi-Fi off and
      on mid-game: the game recovers (or ends cleanly) and analysis stays locked until Lichess says the game is over.
      This exercises the native streaming plugin, which cannot be tested by the free test machines.
- [ ] **Offline lock (only after a Lichess bot game was started):** if the phone is offline or you are signed out, the app cannot ask
      Lichess whether your game has finished, so analysis stays locked (fair play) until you confirm. Settings → **My game is over** (then confirm with "Yes, my game is over")
      lifts it (never while Lichess itself reports a game in progress). Check that the button is present and that analysis unlocks only after
      you press it.
- [ ] Leave the app closed overnight on Wi-Fi: the next morning new games appear shortly after opening.

Result: ☐ All passed  ☐ Failed at step ____ — details: __________________________
