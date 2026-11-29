import { BUNDLED_TEMPLATE_FILES, extractSanTokens, loadLibrary, verifySan, sanWhitelist, renderTemplate, type TemplateFile } from '../../src/domain/coachTemplates';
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

describe('M-1: whitelist bypass (any token chessops can read as SAN or UCI is rejected unless whitelisted)', () => {
  const wl = ['Nc3', 'O-O', 'Bxd5'];
  const BYPASSES = ['g1f3', 'e7e8q', 'nf3', 'qxh7', 'o-o-o', '♘xf3', 'N×f7', 'e8=n'];

  it.each(BYPASSES)('rejects %s', (tok) => {
    const r = verifySan(`The idea is ${tok} here.`, wl);
    expect(r.ok).toBe(false);
    expect(r.violations.length).toBeGreaterThan(0);
    expect(verifySan(`${tok}.`, wl).ok).toBe(false);
    expect(verifySan(`(${tok}!)`, wl).ok).toBe(false);
  });

  it.each([
    'E7E8Q', 'G1F3', 'NF3', 'Qxh7+', 'QXH7', 'O-O-O', '0-0-0', 'o-o', 'e8N', 'e8=q#', 'exd8=n', 'bxc4', 'Rae1', 'R1e2', 'N@f3', 'e2xe4', 'Ng1xf3',
    '♞f3', '♕xh7', '♙e4', 'Nxf7', 'N‑f7', 'Ｎｆ３', 'N\u200bf3', 'Nf\u00ad3', 'e2–e4', 'Ng1-f3', 'a1a2', 'h7h8n',
  ])('rejects the spelling %s too', (tok) => {
    expect(verifySan(`Try ${tok}`, wl).ok).toBe(false);
  });

  it('still accepts the whitelist as written, with suffixes, and the figurine / multiplication-sign spelling of a whitelisted move', () => {
    expect(verifySan('Nc3 then O-O, and Bxd5+ wins.', wl).ok).toBe(true);
    expect(verifySan('♘c3 and B×d5', wl).ok).toBe(true);
  });

  it('does not normalise case for the whitelist (nf3 is not Nf3) and never whitelists UCI', () => {
    expect(verifySan('nc3', wl).violations).toEqual(['nc3']);
    expect(verifySan('b1c3', ['Nc3']).ok).toBe(false);
  });

  it('squares need the explicit square list; UCI made of listed squares is still rejected', () => {
    expect(verifySan('the f7 square', wl, ['f7']).ok).toBe(true);
    expect(verifySan('the F7 square', wl, ['f7']).ok).toBe(false);
    expect(verifySan('f7f8', wl, ['f7', 'f8']).ok).toBe(false); // glued squares are a UCI move to chessops
  });

  it('leaves ordinary prose alone', () => {
    const prose = 'Bad bishops, a-file pressure, x-ray, e-mail, 50% of 1.5 pawns, king safety (move 12), Be careful: Knights beat Rooks.';
    expect(extractSanTokens(prose)).toEqual([]);
  });

  it('build-time validation uses the same guard: a template with any of the bypasses fails to load', () => {
    const base = BUNDLED_TEMPLATE_FILES[0]!;
    const t0 = base.templates[0]!;
    for (const tok of BYPASSES) {
      const bad: TemplateFile = { ...base, templates: [{ ...t0, id: 'bad-1', text: `Look at ${tok} now.` }] };
      expect(() => loadLibrary([bad, ...BUNDLED_TEMPLATE_FILES.slice(1)]), tok).toThrow(/literal chess moves/);
    }
  });
});
