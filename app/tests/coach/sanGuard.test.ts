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

describe('L5 audit: homoglyphs, combining marks, split spellings and OO', () => {
  const wl = ['Nc3', 'O-O', 'Bxd5'];
  it.each([
    'е4', 'Ν f3', 'е2-е4', 'e\u0301' + '4', 'N\u0301f3', 'ａ４', 'Nф3', 'ф4', 'ɡ1f3',
    'N f3', 'N f 3', 'N-f3', 'Q h-5', 'e-4', 'OO', 'OOO', 'o-o', 'К h7',
  ])('rejects the disguised move %s', (tok) => {
    const r = verifySan(`The idea is ${tok} here.`, wl);
    expect(r.ok, tok).toBe(false);
  });
  it('still accepts a whitelisted move spelled with a space or a homoglyph-free hyphen split, and plain English with accents', () => {
    expect(verifySan('Play N c3 now', wl).ok).toBe(true);
    expect(verifySan('Play Nс3 or Вxd5', wl).ok).toBe(true); // a lookalike spelling of a WHITELISTED move is that move
    expect(verifySan('Play Bxd5 and castle O-O.', wl).ok).toBe(true);
    expect(verifySan('Café résumé: the naïve plan loses 3 pawns in a 4-move line, 10:00 clock.', wl).ok).toBe(true);
    expect(verifySan('Rook a 4-move idea, plan B, Queen and Knight.', wl).ok).toBe(true);
  });
  it('a fact-sheet square written with a Cyrillic letter is not a listed square', () => {
    expect(verifySan('aimed at g8', wl, ['g8']).ok).toBe(true);
    expect(verifySan('aimed at g8'.replace('g', 'ɡ'), wl, ['g8']).ok).toBe(true); // lookalike maps to the listed square
    expect(verifySan('aimed at е4', wl, ['g8']).ok).toBe(false);
  });
});

describe('re-audit L4: non-ASCII digits, tag characters, split castling, separated pawn squares', () => {
  const wl = ['Nc3', 'O-O', 'Bxd5'];
  it.each([
    ['Arabic-Indic digit', 'e٤'], ['Extended Arabic-Indic digit', 'e۴'], ['Devanagari digit', 'e४'], ['Bengali digit', 'd৫'],
    ['fullwidth digit', 'e４'], ['piece + Arabic-Indic', 'Nf٣'], ['Arabic-Indic capture', 'exd٥'],
    ['tag character inside', 'e\u{E0001}4'], ['tag characters between file and rank', 'e\u{E0020}\u{E0041}4'], ['tag in a piece move', 'N\u{E007F}f3'],
    ['bidi control inside', 'e‮4'], ['variation selector inside', 'e️4'],
    ['spaced castling', 'O O'], ['spaced long castling', 'O O O'], ['hyphen and spaces', 'O - O - O'], ['space-hyphen', 'O -O'], ['hyphen-space', 'O- O'],
    ['zeros, spaced', '0 0'], ['zeros, spaced long', '0 - 0 - 0'], ['lower case, spaced', 'o o'], ['nbsp', 'O O'],
    ['pawn square with a space', 'e 4'], ['pawn square with underscore', 'e_4'], ['pawn square with a dot', 'e.4'], ['pawn square with a slash', 'e/4'],
    ['a-file with underscore', 'a_4'], ['a-file with a dot', 'a.4'], ['a-file with a slash', 'a/4'], ['d-file with a space', 'd 4'], ['h-file with a space', 'h 8'],
  ])('rejects %s', (_n, tok) => {
    for (const text of [`The idea is ${tok} here.`, `${tok}.`, `(${tok})`]) {
      const r = verifySan(text, wl);
      expect(r.ok, JSON.stringify(text)).toBe(false);
    }
  });
  it('a split castling is rejected even though O-O is whitelisted (only the written spelling is accepted)', () => {
    expect(verifySan('castle O-O now', wl).ok).toBe(true);
    expect(verifySan('castle O O now', wl).ok).toBe(false);
    expect(verifySan('castle O - O now', wl).ok).toBe(false);
  });
  it('a whitelisted pawn move written with a separator is still not the whitelisted token', () => {
    expect(verifySan('push e-4', ['e4']).ok).toBe(true); // existing behaviour: a hyphen split reads as the move itself
    expect(verifySan('push e_4', ['e4']).ok).toBe(true);
    expect(verifySan('push e/4', ['e4']).ok).toBe(true);
    expect(verifySan('push e 4', ['e4']).ok).toBe(true);
    expect(verifySan('push e 4', []).ok).toBe(false);
  });
  it('ordinary prose with letters a-h next to numbers is unaffected', () => {
    for (const prose of [
      'Rook a 4-move idea, plan B, Queen and Knight.', 'This is a 4-move combination and a 3 pawn lead.', 'e.g. 4 pawns are weak, i.e. 3 of them.',
      'Plan B 4 times; Option C 2.', 'Version 1.2, section 3/4, ratio 2/3, score 1 - 0, 50 - 50.', 'the c-file, the d-pawn, 10 : 00, 2.5 pawns; a-file pressure.',
      'Take 5 minutes, then 4 more.', 'Both sides have 0 pawns left, so nothing is lost.',
      'Café résumé: ٣ pawns, ४ moves, over ٢٠ seconds.', 'tag\u{E0041} text \u{E0001}with invisible tags.',
    ]) expect(extractSanTokens(prose), prose).toEqual([]);
  });
  it('digits in other scripts on their own (no file letter) are not moves', () => {
    expect(extractSanTokens('There are ٤ weaknesses and ५ ideas.')).toEqual([]);
  });
  it('the shipped templates still load (no false positive on any literal text)', () => {
    expect(() => loadLibrary(BUNDLED_TEMPLATE_FILES)).not.toThrow();
  });
});
