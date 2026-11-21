// Plain-language explanations of chess terms, shown on first use (§6.2). Keys are lower-case.
export interface GlossaryEntry { word: string; plain: string; aliases?: string[]; }

export const GLOSSARY: Record<string, GlossaryEntry> = {
  fork: { word: 'fork', plain: 'one piece attacks two of your pieces at once, so you can only save one', aliases: ['forks', 'missed forks'] },
  pin: { word: 'pin', plain: 'a piece cannot move without exposing a more valuable piece behind it', aliases: ['pins', 'pinned'] },
  skewer: { word: 'skewer', plain: 'a valuable piece is attacked and must move, uncovering a piece behind it' },
  hanging: { word: 'hanging piece', plain: 'a piece that can be captured for free because nothing defends it', aliases: ['hanging pieces', 'hanging'] },
  discovered: { word: 'discovered attack', plain: 'moving one piece uncovers an attack by another piece behind it' },
  overloaded: { word: 'overloaded defender', plain: 'one piece is trying to guard two things and cannot do both' },
  backrank: { word: 'back rank', plain: 'the row where your king starts; a king trapped there by its own pawns can be mated' },
  prophylaxis: { word: 'prophylaxis', plain: 'a quiet move that stops your opponent\'s plan before it starts' },
  outpost: { word: 'outpost', plain: 'a square your piece can sit on where enemy pawns can never chase it away' },
  isolated: { word: 'isolated pawn', plain: 'a pawn with no friendly pawns on the files next to it, so only pieces can defend it' },
  backward: { word: 'backward pawn', plain: 'a pawn left behind its neighbours that cannot safely move forward' },
  openfile: { word: 'open file', plain: 'a column with no pawns on it, a highway for rooks and queens' },
  badbishop: { word: 'bad bishop', plain: 'a bishop blocked by its own pawns standing on its colour' },
  kingsafety: { word: 'king safety', plain: 'how well your king is sheltered by pawns and defended by pieces' },
  tempo: { word: 'tempo', plain: 'one move\'s worth of time' },
  minority: { word: 'minority attack', plain: 'pushing fewer pawns against more pawns to create a weakness' },
  zugzwang: { word: 'zugzwang', plain: 'any move you make worsens your position, but you must move' },
  opposition: { word: 'opposition', plain: 'kings facing each other with one square between; the side not to move usually gains ground' },
  tablebase: { word: 'tablebase', plain: 'a database with the perfect result of every position with 7 or fewer pieces' },
  dtz: { word: 'DTZ', plain: 'distance to zeroing: how many moves until a capture or pawn move that resets the 50-move count' },
  srs: { word: 'spaced repetition', plain: 'bringing a line back just before you are likely to forget it', aliases: ['SRS'] },
  threefold: { word: 'threefold repetition', plain: 'the same position three times — you may claim a draw' },
  fiftymove: { word: '50-move rule', plain: '50 moves each with no capture or pawn move — you may claim a draw' },
  touchmove: { word: 'touch-move', plain: 'once you touch a piece that can move, you must move it' },
  inaccuracy: { word: 'inaccuracy', plain: 'a small slip that lowers your winning chances a little', aliases: ['inaccuracies'] },
  mistake: { word: 'mistake', plain: 'a move that clearly lowers your winning chances', aliases: ['mistakes'] },
  blunder: { word: 'blunder', plain: 'a serious error that can lose the game', aliases: ['blunders'] },
  refutation: { word: 'refutation', plain: 'the opponent\'s best answer that shows why a move fails' },
  eco: { word: 'ECO', plain: 'a standard code (like C50) that names an opening' },
  increment: { word: 'increment', plain: 'extra seconds added to your clock after every move' },
  woodpecker: { word: 'Woodpecker', plain: 'solving the same puzzle set again and again, faster each round' },
  cooldown: { word: 'cooldown', plain: 'a required rest of 2–3 days between Woodpecker rounds so the patterns settle' },
  readiness: { word: 'Readiness Index', plain: 'a 0–100 summary of how your measured skills compare with your targets' },
  pareto: { word: 'Pareto', plain: 'your mistakes ranked by how many points they cost, biggest first' },
  shock: { word: 'out-of-book shock', plain: 'the app plays an unexpected (but popular) sideline to test you' },
  sandbox: { word: 'read-only sandbox', plain: 'a practice copy of the position; nothing you do here changes the real game' },
  calibration: { word: 'calibration', plain: 'a few games and puzzles that measure your current level' },
};

export function lookupTerm(id: string): GlossaryEntry | undefined { return GLOSSARY[id]; }

/** Phrase → glossary id, longest phrases first (used to auto-explain terms inside template text). */
export const PHRASES: [string, string][] = Object.entries(GLOSSARY)
  .flatMap(([id, e]) => [e.word, ...(e.aliases ?? [])].map((p) => [p.toLowerCase(), id] as [string, string]))
  .sort((a, b) => b[0].length - a[0].length);
