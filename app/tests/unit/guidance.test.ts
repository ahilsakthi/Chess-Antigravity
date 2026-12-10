import { describe, expect, it } from 'vitest';
import { material, stateLine, watchLine } from '../../src/domain/guidance';

describe('the guidance strip says one true thing at a time', () => {
  it('names whose move it is, and says when the king is in check', () => {
    expect(stateLine({ fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', playerColor: 'WHITE', thinking: false, firstMove: true }))
      .toBe('You go first. Move a pawn or a knight.');
    expect(stateLine({ fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', playerColor: 'WHITE', thinking: false })).toBe('Your move.');
    expect(stateLine({ fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', playerColor: 'WHITE', thinking: true })).toBe('They are thinking…');
    expect(stateLine({ fen: '4k3/8/8/8/8/8/4r3/4K3 w - - 0 1', playerColor: 'WHITE', thinking: false })).toMatch(/in check/);
  });

  it('warns about a queen that is attacked, and about a free piece of theirs', () => {
    expect(watchLine('3rk3/8/8/8/8/8/8/3QK3 w - - 0 1', 'WHITE')).toMatch(/queen is being attacked/);
    expect(watchLine('4k3/8/8/8/8/8/3q4/1N2K3 w - - 0 1', 'WHITE')).toMatch(/not defended/);
  });

  it('counts material and stays quiet when nothing stands out', () => {
    expect(material('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 'WHITE')).toBe(5);
    expect(material('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 'BLACK')).toBe(-5);
    expect(watchLine('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 'WHITE')).toBe('You have more pieces. Swapping pieces helps you win.');
  });
});
