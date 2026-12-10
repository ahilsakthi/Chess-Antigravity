// Plain names for the app's fixed mistake vocabulary. The codes come from featureExtractor.ts (8 tactical motifs and
// 8 positional laws); everything here is the learner-facing name plus one sentence about what to watch for.
import type { TacticalMotif } from './featureExtractor';

export interface ThemePlain { name: string; watch: string }

export const THEME_PLAIN: Record<string, ThemePlain> = {
  HANGING_PIECE: { name: 'Hanging pieces', watch: 'A piece was left where it could be taken. Before each move, look at what your opponent is attacking.' },
  FORK: { name: 'Forks', watch: 'One enemy piece attacked two of yours at once. Check the squares where a knight or queen touches two of your pieces.' },
  PIN: { name: 'Pins', watch: 'A piece was frozen in front of something more valuable. Break the line, or move the piece behind it.' },
  SKEWER: { name: 'Skewers', watch: 'A valuable piece was hit and the piece behind it was lost. Move the king or queen off the line first.' },
  DISCOVERED_ATTACK: { name: 'Discovered attacks', watch: 'Moving one piece opened the line of another. Look at what stands behind the piece you are about to move.' },
  BACK_RANK_WEAKNESS: { name: 'Back rank weakness', watch: 'The king was hit along the back row. Give the king an escape square before the heavy pieces arrive.' },
  OVERLOADED_DEFENDER: { name: 'Overloaded defenders', watch: 'One piece was guarding two things and could not save both. Add a second defender, or trade off the job.' },
  MATE_THREAT: { name: 'Missed mate threats', watch: 'The opponent had a mate coming and it was not seen. Check every check and capture in their reply.' },
  OUTPOST_GIVEN: { name: 'Gave away an outpost', watch: 'A knight was handed a safe square in your half. Push the pawn that covers it, or trade the knight.' },
  ISOLATED_PAWN_CREATED: { name: 'Isolated pawn', watch: 'A pawn was left with no neighbour to defend it. Keep pawns side by side unless the open lines pay for it.' },
  BACKWARD_PAWN_CREATED: { name: 'Backward pawn', watch: 'A pawn fell behind its neighbours and needs a piece to guard it. Cover it, or push it before it is attacked.' },
  KING_SHELTER_WEAKENED: { name: 'King shelter weakened', watch: 'A pawn in front of the king moved. Move those pawns only when the position demands it.' },
  OPEN_FILE_SURRENDERED: { name: 'Open file given up', watch: 'The opponent got a file for their heavy pieces. Put a rook on it first, or keep it closed.' },
  BAD_BISHOP: { name: 'Bad bishop', watch: 'A bishop was locked behind its own pawns. Move those pawns off its colour, or trade the bishop.' },
  CASTLING_RIGHTS_LOST: { name: 'Castling lost', watch: 'The king could no longer castle. Castle early, before the centre opens.' },
  PIECE_UNDEVELOPED: { name: 'Slow development', watch: 'Pieces stayed home while the game opened up. Bring out a knight or bishop in the first moves.' },
};

/** A tag that is not in the fixed vocabulary (the mistake journal can store others) is shown as written, never blank. */
const BY_NAME: Record<string, ThemePlain> = Object.fromEntries(Object.values(THEME_PLAIN).map((v) => [v.name.toLowerCase(), v]));

export function plainTheme(tag: string): ThemePlain {
  const hit = THEME_PLAIN[tag.toUpperCase()] ?? BY_NAME[tag.trim().toLowerCase()];
  if (hit) return hit;
  const words = tag.replace(/[_-]+/g, ' ').trim().toLowerCase();
  // Outside the fixed vocabulary there is nothing true to say about this tag beyond its name, so the row says nothing.
  return { name: words ? words.charAt(0).toUpperCase() + words.slice(1) : 'This mistake', watch: '' };
}

export type { TacticalMotif };

/** Plain names for the ten readiness measures (KPI_SPECS in domain/readinessEngine.ts). */
export const KPI_PLAIN: Record<string, string> = {
  'First-try repertoire recall': 'Opening lines you remember first time',
  'Games with move-15 eval >= -0.50 and >= 60% clock': 'Good starts',
  'Middlegame blunders per game': 'Middlegame blunders a game',
  'Top-3 recurring themes per game': 'Repeat mistakes a game',
  'First-attempt blind calculation (3-5 ply)': 'Seeing ahead without the board',
  'Impulsive-blitz flags per rapid/classical game': 'Fast moves that cost you time',
  'Conversion of +2.0 starts': 'Wins from a big lead',
  'Takeback rate': 'Takebacks',
  'Plan completion days per week': 'Days you finished your plan',
  'Lichess rapid/classical rating slope (90 d)': 'Rating climb',
};

/** The same names keyed by measure id, which is what the profile actually holds. */
export const KPI_PLAIN_BY_ID: Record<string, string> = {
  'BO-01': 'Opening lines you remember first time',
  'BO-02': 'Good starts',
  'BO-03': 'Middlegame blunders a game',
  'BO-04': 'Repeat mistakes a game',
  'BO-05': 'Seeing ahead without the board',
  'BO-06': 'Fast moves that cost you time',
  'BO-07': 'Wins from a big lead',
  'BO-08': 'Takebacks',
  'BO-09': 'Days you finished your plan',
  'BO-10': 'Rating climb',
};

export function plainKpi(idOrLabel: string, label?: string): string {
  return KPI_PLAIN_BY_ID[idOrLabel] ?? KPI_PLAIN[label ?? idOrLabel] ?? label ?? idOrLabel;
}
