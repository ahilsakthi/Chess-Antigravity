import type { AutopsyOutput } from '../../shared/ports';
import { moveLabelAtPly, STANDARD_START_FEN } from '../../domain/startPosition';

const TIER_LABEL: Record<string, string> = { BEST: 'Best move', GOOD: 'Good move', INACCURACY: 'Inaccuracy', MISTAKE: 'Mistake', BLUNDER: 'Blunder' };

/** 4-layer explanation from templates (§3.4). */
export function AutopsyCard({ output, san, ply, startingFen, moveId }: {
  output: AutopsyOutput; san?: string; ply?: number; /** the game's own starting FEN (labels move numbers correctly for FEN starts) */ startingFen?: string; moveId?: string;
}) {
  const fs = output.factSheet;
  const r = output.rendered;
  const tier = fs.error_tier;
  const moveLabel = san ?? fs.played_move_san;
  const moveNo = ply ? `${moveLabelAtPly(startingFen ?? STANDARD_START_FEN, ply)} ` : '';
  return (
    <article className={`autopsy tier-${tier.toLowerCase()}`} aria-label={`Explanation for ${moveNo}${moveLabel}`}>
      <header className="autopsy-head">
        <span className="tier-badge">{TIER_LABEL[tier]}</span>
        <strong>{moveNo}{moveLabel}</strong>
        <span className="muted small">−{fs.win_prob_drop.toFixed(0)}% winning chances</span>
      </header>
      {fs.is_near_equal && (
        <p className="judgment">Judgment call: <strong>{fs.played_move_san}</strong> and <strong>{fs.best_move_san}</strong> are almost equally good here.</p>
      )}
      <ol className="layers">
        <li><span className="layer-name">What it allows</span> {r.layer1_tactical_refutation}</li>
        <li><span className="layer-name">Why it's wrong</span> {r.layer2_positional_cause}</li>
        <li><span className="layer-name">What to ask first</span> {r.layer3_missed_prophylaxis}</li>
        <li><span className="layer-name">Better plan</span> {r.layer4_superior_plan}</li>
      </ol>
      {fs.best_line_san.length > 0 && <p className="small">Best line: <code>{fs.best_line_san.join(' ')}</code></p>}
      {r.generation_source === 'GENERIC_FALLBACK_TEMPLATE' && <p className="muted small">General explanation (no specific template matched yet).</p>}
    </article>
  );
}
