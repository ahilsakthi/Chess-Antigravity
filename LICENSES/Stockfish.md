# Stockfish

- Project: Stockfish chess engine, https://stockfishchess.org, source https://github.com/official-stockfish/Stockfish
- Version shipped: tag `sf_19` (exact commit and binary hashes are pinned in `docs/VERSIONS.md`).
- Licence: GNU General Public License v3.0 (see `GPL-3.0.txt`).
- Copyright (C) The Stockfish developers (see the AUTHORS file in the Stockfish source).
- The arm64 executable is the official Android release asset; the x86_64 executable (emulator testing only)
  is built from the same source tag with the Android NDK in CI.
- NNUE evaluation networks: the networks are embedded in the official release binary and distributed
  together with Stockfish under the Stockfish project's terms (GPLv3). Network file names/hashes are
  published by the Stockfish project (https://tests.stockfishchess.org/nns). Not independently verified here.
- The browser fallback uses the npm package `stockfish` 19.0.1 (GPL-3.0, Copying.txt in the package).

Corresponding source for the shipped engine: the Stockfish repository at the tag above. Source for
Grandmaster Forge itself: https://github.com/ahilsakthi/grandmaster-forge
