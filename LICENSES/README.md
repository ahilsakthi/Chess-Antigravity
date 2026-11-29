# Licences and notices

Grandmaster Forge is free software released under the **GNU General Public License v3.0 or later**
(see `../LICENSE`). Third-party components keep their own licences, listed below. The complete,
user-facing list (shown in the app's About screen) is `../docs/NOTICES.md`.

| Component | Licence | Notice file |
| :--- | :--- | :--- |
| Grandmaster Forge (this project) | GPL-3.0-or-later | `../LICENSE`, `GPL-3.0.txt` |
| Stockfish 19 (+ embedded NNUE networks) | GPL-3.0 | `Stockfish.md`, `GPL-3.0.txt` |
| @lichess-org/chessground | GPL-3.0-or-later | `chessground.md`, `GPL-3.0.txt` |
| chessops | GPL-3.0-or-later | `chessops.md`, `GPL-3.0.txt` |
| ts-fsrs | MIT | `ts-fsrs-MIT.txt` |
| sql.js | MIT (+ MIT for Emscripten-derived parts, see file) | `sql.js-MIT.txt` |
| Capacitor (core, android, app, network, preferences, local-notifications) | MIT | `capacitor-MIT.txt` |
| @capacitor-community/sqlite | MIT | `capacitor-community-sqlite-MIT.txt` |
| SQLCipher for Android (via @capacitor-community/sqlite) | BSD-3-Clause (Zetetic LLC) | `SQLCipher.md` |
| AndroidX (core, appcompat, activity, webkit, work-runtime, ...) and Cordova Android parts | Apache-2.0 | `AndroidX-WorkManager.md`, `Apache-2.0.txt` |

The MIT and Apache texts are copied verbatim from the packages in `node_modules` / the OS licence
directory. Upstream copyright lines for GPL components are quoted from each project's own files.
Before each release, re-check versions against `docs/VERSIONS.md` and `package-lock.json`.
