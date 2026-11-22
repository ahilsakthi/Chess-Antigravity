// Minimal PDF 1.4 writer used by analytics.selfReport('pdf') (FR-STAT-04).
import { buildPdf, toWinAnsi, wrap } from '../../src/services/pdfWriter';

const latin1 = (b: Uint8Array) => Array.from(b, (x) => String.fromCharCode(x)).join('');

describe('pdfWriter', () => {
  it('writes a structurally valid PDF: header, objects at the xref offsets, trailer, pages', () => {
    const rows = Array.from({ length: 120 }, (_, i) => [`BO-${i}`, `Measure number ${i} with a fairly long description that wraps`, `${i}%`, 'day 30']);
    const bytes = buildPdf([
      { kind: 'h1', text: 'Grandmaster Forge — self-report' },
      { kind: 'p', text: 'Readiness: 54/100 (it’s “honest”) – (brackets) and \\ backslash' },
      { kind: 'table', header: ['KPI', 'Measure', 'Now', 'Target'], rows, widths: [1, 4, 1, 1] },
    ], { title: 'Self-report', creationDate: new Date(Date.UTC(2026, 10, 22)) });
    const s = latin1(bytes);
    expect(s.startsWith('%PDF-1.4\n')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(s)![1]);
    expect(s.slice(startxref, startxref + 4)).toBe('xref');
    const entries = s.slice(startxref).split('\n').slice(3).filter((l) => / 00000 n $/.test(l)).map((l) => Number(l.slice(0, 10)));
    entries.forEach((off, i) => expect(s.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    const pages = Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(s)![1]);
    expect(pages).toBeGreaterThan(1); // the long table paginates
    // Stream lengths match their contents.
    for (const m of s.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) {
      const start = m.index! + m[0].length;
      expect(s.slice(start + Number(m[1]), start + Number(m[1]) + 10)).toBe('\nendstream');
    }
    expect(s).toContain('\\(brackets\\)');
    expect(s).toContain('\\\\ backslash');
    expect(s).toContain('/CreationDate (D:20261122000000Z)');
  });

  it('WinAnsi mapping and wrapping', () => {
    expect(toWinAnsi('a–b—c’')).toEqual([0x61, 0x96, 0x62, 0x97, 0x63, 0x92]);
    expect(toWinAnsi('→')).toEqual([0x2d, 0x3e]);
    expect(toWinAnsi('♔')).toEqual([0x3f]);
    const lines = wrap('one two three four five six seven eight nine ten', 10, 60);
    expect(lines.length).toBeGreaterThan(1);
    expect(wrap('', 10, 60)).toEqual([[]]);
  });
});
