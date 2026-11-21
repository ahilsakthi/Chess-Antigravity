import type { Db } from '../../shared/platform';
import type { AutopsyOutput } from '../../shared/ports';
import type { CoachingFactSheet, RenderedAutopsy } from '../../shared/types';
import { parseJson, toJson } from './json';

type Row = Record<string, unknown>;

export interface StoredAutopsy extends AutopsyOutput { id: string; gameMoveId: string; createdAt: string; }

function map(r: Row): StoredAutopsy {
  const factSheet = parseJson<CoachingFactSheet>(r.fact_sheet, {} as CoachingFactSheet);
  const rendered: RenderedAutopsy = {
    layer1_tactical_refutation: String(r.layer1_tactical_refutation),
    layer2_positional_cause: String(r.layer2_positional_cause),
    layer3_missed_prophylaxis: String(r.layer3_missed_prophylaxis),
    layer4_superior_plan: String(r.layer4_superior_plan),
    template_ids: parseJson<string[]>(r.template_ids, []),
    generation_source: r.generation_source as RenderedAutopsy['generation_source'],
  };
  return { id: String(r.id), gameMoveId: String(r.game_move_id), createdAt: String(r.created_at), factSheet, rendered };
}

export class AutopsiesRepo {
  constructor(private readonly db: Db) {}

  async insert(id: string, gameMoveId: string, a: AutopsyOutput, createdAt: string): Promise<void> {
    const f = a.factSheet;
    await this.db.run(
      `INSERT INTO coaching_autopsies (id, game_move_id, tactical_motifs, positional_laws_broken, fact_sheet,
         layer1_tactical_refutation, layer2_positional_cause, layer3_missed_prophylaxis, layer4_superior_plan,
         board_arrows, highlighted_squares, template_ids, generation_source, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, gameMoveId, toJson(f.tactical_motifs_allowed ?? []), toJson(f.positional_laws_broken ?? []), toJson(f),
        a.rendered.layer1_tactical_refutation, a.rendered.layer2_positional_cause, a.rendered.layer3_missed_prophylaxis,
        a.rendered.layer4_superior_plan, toJson(f.board_arrows ?? []), toJson(f.highlighted_squares ?? []),
        toJson(a.rendered.template_ids), a.rendered.generation_source, createdAt],
    );
  }

  async getByMoveId(gameMoveId: string): Promise<StoredAutopsy | null> {
    const r = await this.db.get<Row>('SELECT * FROM coaching_autopsies WHERE game_move_id = ?', [gameMoveId]);
    return r ? map(r) : null;
  }

  async listByGame(gameId: string): Promise<StoredAutopsy[]> {
    const rows = await this.db.all<Row>(
      `SELECT a.* FROM coaching_autopsies a JOIN game_moves m ON m.id = a.game_move_id WHERE m.game_id = ? ORDER BY m.ply`, [gameId]);
    return rows.map(map);
  }
}
