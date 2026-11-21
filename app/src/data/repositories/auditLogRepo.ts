import type { Db } from '../../shared/platform';
import { parseJson, toJson } from './json';

export interface AuditRecord { id: string; event: string; detail: Record<string, unknown>; createdAt: string; }

type Row = Record<string, unknown>;

export class AuditLogRepo {
  constructor(private readonly db: Db) {}

  async insert(id: string, event: string, detail: Record<string, unknown>, createdAt: string): Promise<void> {
    await this.db.run('INSERT INTO audit_log (id, event, detail, created_at) VALUES (?,?,?,?)', [id, event, toJson(detail), createdAt]);
  }

  async list(event?: string): Promise<AuditRecord[]> {
    const rows = event
      ? await this.db.all<Row>('SELECT * FROM audit_log WHERE event = ? ORDER BY created_at, id', [event])
      : await this.db.all<Row>('SELECT * FROM audit_log ORDER BY created_at, id');
    return rows.map((r) => ({
      id: String(r.id), event: String(r.event), detail: parseJson<Record<string, unknown>>(r.detail, {}), createdAt: String(r.created_at),
    }));
  }
}
