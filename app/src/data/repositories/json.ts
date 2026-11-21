// JSON column helpers. All JSON columns are TEXT checked with json_valid() in the schema.

export function parseJson<T>(text: unknown, fallback: T): T {
  if (text === null || text === undefined || text === '') return fallback;
  if (typeof text !== 'string') return text as T;
  try { return JSON.parse(text) as T; } catch { return fallback; }
}

export function parseJsonOrNull<T>(text: unknown): T | null {
  return parseJson<T | null>(text, null);
}

export function toJson(value: unknown): string {
  return JSON.stringify(value ?? null);
}

export const bool = (v: unknown): boolean => Number(v) === 1;
export const int01 = (v: boolean): 0 | 1 => (v ? 1 : 0);
export const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
export const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
