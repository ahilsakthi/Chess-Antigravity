import { displayOpponent } from '../../src/components/common/names';

describe('displayOpponent', () => {
  it('turns engine profile ids and demo strings into short profile names', () => {
    expect(displayOpponent('ladder club plus')).toBe('Club+');
    expect(displayOpponent('LADDER_CLUB_PLUS')).toBe('Club+');
    expect(displayOpponent('Club+')).toBe('Club+');
    expect(displayOpponent('Sparring (Stockfish)')).toBe('Sparring');
    expect(displayOpponent('Hard (Apex)')).toBe('Hard');
    expect(displayOpponent('Practical Nightmare')).toBe('Tricky opponent');
    expect(displayOpponent('Club+ (backup engine)')).toBe('Club+');
  });
  it('keeps real names and never returns an empty label', () => {
    expect(displayOpponent('maia1')).toBe('maia1');
    expect(displayOpponent('')).toBe('Opponent');
    expect(displayOpponent(undefined)).toBe('Opponent');
  });
});
