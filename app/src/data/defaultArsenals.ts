// The opening sets every new install starts with (FR-OPEN-01): four arsenals for White and four for Black.
//
// Why this file exists: the Openings screen draws its eight set cards from the four arsenal types, but nothing in the app
// ever created a set, and the "add lines" box is only drawn when at least one set exists. A fresh install therefore showed
// eight empty cards, a line telling the player to use a box that was not on the screen, and no way in.
//
// Each PGN below is a short, sound main line for that set, chosen so a beginner meets the ideas of the set rather than a
// database dump. They are replayed move by move when they are imported, so an illegal move here fails the test suite
// (app/tests/training/defaultArsenals.test.ts) instead of shipping.
import type { Coverage } from '../domain/srsScheduler';
import type { ArsenalType } from '../domain/calibration';
import type { Color } from '../shared/types';

export interface DefaultArsenal {
  arsenalType: ArsenalType;
  color: Color;
  coverage: Coverage;
  name: string;
  description: string;
  pgn: string;
}

export const DEFAULT_ARSENALS: readonly DefaultArsenal[] = [
  // ------------------------------------------------------------------ White
  {
    arsenalType: 'CLASSICAL_PRIMARY', color: 'WHITE', coverage: 'WHITE_ALL',
    name: 'Italian and Spanish',
    description: 'Two classic first-move plans with 1.e4: the Italian Game and the Spanish (Ruy Lopez).',
    pgn: `[Event "Italian Game"]
1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d3 d6 6. O-O O-O *

[Event "Spanish (Ruy Lopez)"]
1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 *
`,
  },
  {
    arsenalType: 'SHARP_MUST_WIN', color: 'WHITE', coverage: 'WHITE_ALL',
    name: 'Evans Gambit and Kings Gambit',
    description: 'Attacking choices with 1.e4 that give up a pawn early to get the attack first.',
    pgn: `[Event "Evans Gambit"]
1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. b4 Bxb4 5. c3 Ba5 6. d4 exd4 7. O-O *

[Event "Kings Gambit"]
1. e4 e5 2. f4 exf4 3. Nf3 d5 4. exd5 Nf6 *
`,
  },
  {
    arsenalType: 'BULLETPROOF_SOLID', color: 'WHITE', coverage: 'WHITE_ALL',
    name: 'London System',
    description: 'A calm plan with 1.d4: the same few safe moves in almost every game.',
    pgn: `[Event "London System"]
1. d4 d5 2. Nf3 Nf6 3. Bf4 e6 4. e3 c5 5. c3 Nc6 6. Nbd2 Bd6 *
`,
  },
  {
    arsenalType: 'SURPRISE_SIDELINE', color: 'WHITE', coverage: 'WHITE_ALL',
    name: 'Nimzo-Larsen (1.b3)',
    description: 'A quiet first move most opponents never study, so the game leaves their book early.',
    pgn: `[Event "Nimzo-Larsen Attack"]
1. b3 e5 2. Bb2 Nc6 3. e3 d5 4. Bb5 Bd6 5. Ne2 Nf6 *
`,
  },

  // ------------------------------------------------------------------ Black
  {
    arsenalType: 'CLASSICAL_PRIMARY', color: 'BLACK', coverage: 'BLACK_VS_E4',
    name: 'Open games: 1...e5',
    description: 'Answer 1.e4 with 1...e5 and play the Spanish or the Italian from the black side.',
    pgn: `[Event "Spanish, Morphy Defence"]
1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 *

[Event "Italian Game"]
1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 *
`,
  },
  {
    arsenalType: 'SHARP_MUST_WIN', color: 'BLACK', coverage: 'BLACK_VS_E4',
    name: 'Sicilian Najdorf',
    description: 'Answer 1.e4 with 1...c5: an unbalanced fight where Black plays for a win.',
    pgn: `[Event "Sicilian, Najdorf"]
1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e5 *
`,
  },
  {
    arsenalType: 'BULLETPROOF_SOLID', color: 'BLACK', coverage: 'BLACK_VS_D4_C4_NF3',
    name: 'Queen\'s Gambit Declined',
    description: 'A solid answer to 1.d4 and 1.c4: build a firm centre and castle early.',
    pgn: `[Event "Queen's Gambit Declined"]
1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O *

[Event "vs 1.Nf3"]
1. Nf3 d5 2. d4 Nf6 3. c4 e6 *
`,
  },
  {
    arsenalType: 'SURPRISE_SIDELINE', color: 'BLACK', coverage: 'BLACK_VS_D4_C4_NF3',
    name: 'Dutch Defence',
    description: 'Answer 1.d4 with 1...f5: an early fight for the centre that few opponents prepare for.',
    pgn: `[Event "Dutch Defence"]
1. d4 f5 2. c4 Nf6 3. Nc3 e6 4. Nf3 d5 *

[Event "English, reversed Sicilian"]
1. c4 e5 2. Nc3 Nf6 3. Nf3 Nc6 *
`,
  },
];
