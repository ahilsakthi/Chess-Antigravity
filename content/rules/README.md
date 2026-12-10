# The rules band (`content/rules/curriculum.json`)

Lessons that come **before** the endgame band in `content/endgames/curriculum.json`, so the curriculum runs from the
rules of the game to endgame technique. The app lists every `ENDGAME_LESSON` in `order` order, so these lessons use
orders `0.1 … 0.13`: they sort first, and the existing 27 endgame lessons keep their own `order` 1…27 and their
verification entries.

Every item is an ordinary `ENDGAME_LESSON` (`schema: gmf-content/1`), so no app or database change is needed to ship it.

## Fields this band adds

| Field | Meaning | Shown by the app today |
| --- | --- | --- |
| `why_it_matters` | one plain sentence on why the idea wins games | no (also the first sentence of `explanation`, so the player does see it) |
| `step` | the interactive step, in the learner's words ("Your turn: …") | no |
| `explanation` | the teaching text; every chess term is explained in one plain line the first time it appears | yes (Endgames → Lessons) |
| `positions[].best_move` | the move the learner makes; becomes `best_move_san` in the bundle | yes (the position is what the Practise button starts from) |

If a screen is added later for the step itself, `best_move_san` / `line_san` / `wrong_moves_uci` are already in
`app/src/generated/content.json`, so a one-move check needs no content work.

## Verification

`tools/verify_content.ts` checks every position and every line: legality of each move (chessops), engine agreement at
depth 18 (`best_move` within the near-equal band, `wrong_moves` really losing ≥ 7 % win probability), and — for the
eleven positions with a tablebase claim — the exact Syzygy result and that `best_move` preserves it
(`tools/verify_endgames.ts`). `rules-castling` keeps castling rights, so it is engine-checked with an `eval_claim`
instead of a tablebase claim, as the verifier requires.
