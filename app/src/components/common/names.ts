// Display names for opponents: engine profile ids and demo strings become the short profile names a player would say.
const BY_ID: Record<string, string> = {
  ladder_sparring_humanlike: 'Sparring', ladder_club_plus: 'Club+', ladder_master: 'Master', ladder_hard_apex: 'Hard',
  boa: 'Boa', practical_nightmare: 'Tricky opponent', lichess_bot: 'Lichess bot', human_opponent: 'Opponent',
};

export function displayOpponent(raw: string | null | undefined): string {
  const name = (raw ?? '').trim();
  if (!name) return 'Opponent';
  const key = name.toLowerCase().replace(/\+/g, '_plus').replace(/[\s-]+/g, '_').replace(/__+/g, '_');
  if (BY_ID[key]) return BY_ID[key]!;
  const clean = name.replace(/\s*\((stockfish|backup engine|apex)[^)]*\)\s*$/i, '').trim();
  if (clean.toLowerCase() === 'practical nightmare') return 'Tricky opponent';
  return clean || 'Opponent';
}
