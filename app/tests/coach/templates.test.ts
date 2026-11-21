import {
  LAYERS, defaultLibrary, loadLibrary, renderAutopsy, sanWhitelist, squareAllowlist, templateCoverage, verifySan,
  persistTemplateEvents, BUNDLED_TEMPLATE_FILES, type TemplateLibrary, type TemplateFile,
} from '../../src/domain/coachTemplates';
import { POSITIONAL_LAWS, TACTICAL_MOTIFS } from '../../src/domain/featureExtractor';
import { CoachService } from '../../src/services/coachService';
import type { MistakeTier, Phase } from '../../src/shared/types';
import type { AnalysisProvider } from '../../src/shared/ports';
import { freshDb } from '../shared/testDb';
import { seqIds, syntheticFactSheet } from './fixtures';

const TIERS: MistakeTier[] = ['BEST', 'GOOD', 'INACCURACY', 'MISTAKE', 'BLUNDER'];
const PHASES: Phase[] = ['OPENING', 'MIDDLEGAME', 'ENDGAME'];

describe('template content', () => {
  it('every motif and law has all 4 layers (BRD §3.10 rule 5)', () => {
    const cov = templateCoverage();
    for (const code of [...TACTICAL_MOTIFS, ...POSITIONAL_LAWS]) expect(cov[code], code).toEqual([1, 2, 3, 4]);
  });
  it('has judgment-call variants and generic fallbacks for every layer', () => {
    const lib = defaultLibrary();
    for (const l of LAYERS) {
      expect(lib.templates.some((t) => t.layer === l && t.judgment)).toBe(true);
      expect(lib.templates.some((t) => t.layer === l && t.code === 'GENERIC')).toBe(true);
    }
  });
  it('every template records id, version, source and licence', () => {
    for (const f of BUNDLED_TEMPLATE_FILES) {
      expect(f.source).toBe('Claude original');
      for (const t of f.templates) {
        expect(t.id && t.version >= 1).toBeTruthy();
        expect(t.source).toBe('Claude original');
        expect(t.license).toBe('GPL-3.0-or-later');
      }
    }
  });
  it('rejects templates with literal moves or unknown placeholders', () => {
    const base = BUNDLED_TEMPLATE_FILES.find((f) => f.id === 'coach-templates-generic')!;
    const bad = (text: string): TemplateFile => ({ ...base, id: 'x', templates: [...base.templates, { ...base.templates[0]!, id: 'bad', text }] });
    expect(() => loadLibrary([bad('Play Nf3 instead.')])).toThrow(/literal chess moves/);
    expect(() => loadLibrary([bad('Hello {{player_name}}')])).toThrow(/unknown placeholder/);
  });
});

describe('render', () => {
  it('never outputs a non-whitelisted SAN across all templates and synthetic fact sheets', () => {
    const codes: Array<[string[], string[]]> = [[[], []], ...TACTICAL_MOTIFS.map((m) => [[m], []] as [string[], string[]]),
      ...POSITIONAL_LAWS.map((l) => [[], [l]] as [string[], string[]]), [['FORK', 'PIN'], ['BAD_BISHOP']]];
    const used = new Set<string>();
    let count = 0;
    for (const [motifs, laws] of codes) for (const tier of TIERS) for (const phase of PHASES)
      for (const near of [false, true]) for (const threat of [true, false]) for (const lines of [true, false]) {
        const fs = syntheticFactSheet({
          error_tier: tier, phase, is_near_equal: near, tactical_motifs_allowed: motifs, positional_laws_broken: laws,
          opponent_threat_before_move: threat ? { uci: 'h7h5', san: 'h5', target_square: 'h5' } : null,
          refutation_line_san: lines ? ['Bxd5', 'Qxd5', 'Qa4+'] : [], best_line_san: lines ? ['Re1', 'Be7', 'O-O'] : [],
          best_move_san: near ? 'Nxd5' : 'Re1',
        });
        const { rendered, events } = renderAutopsy(fs);
        expect(events).toEqual([]);
        expect(rendered.generation_source).toBe('DETERMINISTIC_TEMPLATE');
        const texts = [rendered.layer1_tactical_refutation, rendered.layer2_positional_cause, rendered.layer3_missed_prophylaxis, rendered.layer4_superior_plan];
        for (const t of texts) {
          expect(verifySan(t, sanWhitelist(fs), squareAllowlist(fs)).violations).toEqual([]);
          expect(t).not.toMatch(/\{\{|\}\}/);
          expect(t.length).toBeGreaterThan(10);
        }
        if (near) expect(rendered.template_ids.every((id) => id.startsWith('judg.'))).toBe(true);
        rendered.template_ids.forEach((id) => used.add(id));
        count++;
      }
    expect(count).toBeGreaterThan(1000);
    // every 4-layer template in the bundle was exercised except generic fallbacks
    const unused = defaultLibrary().templates.filter((t) => t.layer !== 'ROOT_CAUSE' && t.code !== 'GENERIC' && !used.has(t.id)).map((t) => t.id);
    expect(unused).toEqual([]);
  });

  it('uses the tier-specific and phase-specific variants when they match', () => {
    const r = renderAutopsy(syntheticFactSheet({ tactical_motifs_allowed: ['HANGING_PIECE'], error_tier: 'BLUNDER' })).rendered;
    expect(r.template_ids[0]).toBe('tac.hanging_piece.l1.blunder');
    const o = renderAutopsy(syntheticFactSheet({ positional_laws_broken: ['PIECE_UNDEVELOPED'], error_tier: 'MISTAKE', phase: 'OPENING' })).rendered;
    expect(o.template_ids[1]).toBe('pos.piece_undeveloped.l2.opening');
  });

  it('near-equal fact sheet renders the judgment-call variant', () => {
    const r = renderAutopsy(syntheticFactSheet({ is_near_equal: true, error_tier: 'BEST', played_move_san: 'Bf4', best_move_san: 'Re1',
      tactical_motifs_allowed: ['FORK'] })).rendered;
    expect(r.template_ids).toEqual(['judg.l1', 'judg.l2', 'judg.l3', 'judg.l4']);
    expect(r.layer1_tactical_refutation).toMatch(/not a mistake/);
    expect(r.layer2_positional_cause).toMatch(/judgment call/);
  });
});

describe('template QA events → template_events', () => {
  it('logs TEMPLATE_GAP for an unmapped motif and falls back to the generic template', async () => {
    const db = await freshDb();
    const fs = syntheticFactSheet({ tactical_motifs_allowed: ['UNDEFENDED_BACK_RANK'] });
    const { rendered, events } = renderAutopsy(fs);
    expect(rendered.generation_source).toBe('GENERIC_FALLBACK_TEMPLATE');
    expect(rendered.template_ids).toEqual(['generic.l1', 'generic.l2', 'generic.l3', 'generic.l4']);
    await persistTemplateEvents(db, events, seqIds('ev'));
    const rows = await db.all<{ event: string; note: string; fact_sheet: string }>('SELECT event, note, fact_sheet FROM template_events');
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.event === 'TEMPLATE_GAP' && r.note.includes('UNDEFENDED_BACK_RANK'))).toBe(true);
    expect(JSON.parse(rows[0]!.fact_sheet).played_move_san).toBe('Nxd5');
  });

  it('logs TEMPLATE_VIOLATION when a template emits a non-whitelisted move, serving the generic fallback', async () => {
    const db = await freshDb();
    const base = defaultLibrary();
    // Bypass load-time validation to simulate a defective template reaching runtime.
    const evil = { ...base.byId.get('tac.fork.l1')!, id: 'evil.fork.l1', text: 'Simply play Qh5 here.' };
    const lib: TemplateLibrary = { templates: [evil, ...base.templates.filter((t) => t.id !== 'tac.fork.l1')], byId: base.byId };
    const fs = syntheticFactSheet({ tactical_motifs_allowed: ['FORK'] });
    const { rendered, events } = renderAutopsy(fs, { library: lib });
    expect(rendered.template_ids[0]).toBe('generic.l1');
    expect(rendered.layer1_tactical_refutation).not.toMatch(/Qh5/);
    expect(rendered.generation_source).toBe('GENERIC_FALLBACK_TEMPLATE');
    await persistTemplateEvents(db, events);
    const rows = await db.all<{ event: string; template_id: string; note: string }>('SELECT event, template_id, note FROM template_events');
    expect(rows).toEqual([{ event: 'TEMPLATE_VIOLATION', template_id: 'evil.fork.l1', note: 'layer 1: non-whitelisted SAN Qh5' }]);
  });

  it('CoachService writes TEMPLATE_GAP rows when a db is given', async () => {
    const db = await freshDb();
    const fen = 'rnbqkb1r/pppp1ppp/5n2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq - 2 3';
    const analysis: AnalysisProvider = {
      async analyse(f) {
        if (f === fen) return { fen: f, depth: 10, engine: 'STOCKFISH_WASM', lines: [{ moves: ['g1f3', 'b8c6'], cp: 30, mate: null, depth: 10, multipv: 1 }] };
        if (f.includes('4P1Q1')) return { fen: f, depth: 10, engine: 'STOCKFISH_WASM', lines: [{ moves: ['f6g4', 'g1f3'], cp: 850, mate: null, depth: 10, multipv: 1 }] };
        return { fen: f, depth: 10, engine: 'STOCKFISH_WASM', lines: [{ moves: ['b8c6'], cp: -30, mate: null, depth: 10, multipv: 1 }] };
      },
    };
    const lib = loadLibrary(BUNDLED_TEMPLATE_FILES.map((f) => ({ ...f, templates: f.templates.filter((t) => t.code !== 'HANGING_PIECE') })));
    const coach = new CoachService({ analysis, db, ids: seqIds('g'), depth: 10, library: lib });
    const out = await coach.autopsy({ fenBefore: fen, playedUci: 'd1g4', moverColor: 'WHITE' });
    expect(out.factSheet.tactical_motifs_allowed).toContain('HANGING_PIECE');
    const rows = await db.all<{ event: string }>("SELECT event FROM template_events WHERE note LIKE '%HANGING_PIECE%'");
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(rows.every((r) => r.event === 'TEMPLATE_GAP')).toBe(true);
  });
});
