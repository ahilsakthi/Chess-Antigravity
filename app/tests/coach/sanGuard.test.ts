import { extractSanTokens, verifySan, sanWhitelist, renderTemplate } from '../../src/domain/coachTemplates';
import { syntheticFactSheet } from './fixtures';

describe('SAN legality guardrail (BRD §3.4 step 4)', () => {
  it('extracts SAN-shaped tokens and ignores plain English', () => {
    const t = extractSanTokens('After Nf3, Bxe5+ and exd5 the castled king (O-O) and e8=Q#; Bad Rooks. About 28.4% was lost.');
    expect(t).toEqual(['Nf3', 'Bxe5+', 'exd5', 'O-O', 'e8=Q#']);
  });
  it('accepts whitelisted moves, ignoring check suffixes', () => {
    const wl = sanWhitelist(syntheticFactSheet());
    expect(verifySan('Engine reply: Bxd5 Qxd5 Qa4 Bd7 Qxd7.', wl).ok).toBe(true);
  });
  it('catches an injected illegal / unlisted move', () => {
    const wl = sanWhitelist(syntheticFactSheet());
    const r = verifySan('Better was Re1, and then Qh5 wins.', wl);
    expect(r.ok).toBe(false);
    expect(r.violations).toEqual(['Qh5']);
    expect(verifySan('Castle with 0-0 now.', wl).violations).toEqual(['0-0']);
    expect(verifySan('Play e2-e4.', wl).violations).toEqual(['e2', 'e4']);
  });
  it('allows fact-sheet squares only when explicitly listed', () => {
    const wl = sanWhitelist(syntheticFactSheet());
    expect(verifySan('aimed at g8', wl).ok).toBe(false);
    expect(verifySan('aimed at g8', wl, ['g8']).ok).toBe(true);
  });
  it('renderTemplate handles values, sections and inverted sections', () => {
    const txt = renderTemplate('A {{x}}.{{#y}} Y={{y}}.{{/y}}{{^z}} no z.{{/z}}{{#z}} never{{/z}}', { x: 'one', y: 'two', z: '' });
    expect(txt).toBe('A one. Y=two. no z.');
  });
});
