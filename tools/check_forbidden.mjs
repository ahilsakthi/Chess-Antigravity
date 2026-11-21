// CI guard for BRD invariants 1, 2, 3, 4. Exit 1 on any violation.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const ROOTS = ['app/src', 'android/app/src', 'tools'];
const EXT = new Set(['.ts', '.tsx', '.js', '.mjs', '.kt', '.java', '.json', '.xml']);
const SELF = 'tools/check_forbidden.mjs';
const ALLOWED_HOSTS = ['lichess.org', 'explorer.lichess.org', 'tablebase.lichess.ovh', 'github.com', 'objects.githubusercontent.com',
  'www.w3.org', 'schemas.android.com', 'www.gnu.org', 'database.lichess.org'];
const FORBIDDEN_IMPORTS = /(['"])(openai|@anthropic-ai\/[\w-]+|anthropic|@google\/generative-ai|@google\/genai|langchain|@langchain\/[\w-]+|ollama|@mlc-ai\/[\w-]+|onnxruntime-genai|@huggingface\/[\w-]+|cohere-ai|groq-sdk|@mistralai\/[\w-]+)\1/;
// Takeback-style APIs are forbidden in live-game code paths.
const LIVE_GAME_FILES = /(services\/gameService\.ts|engine\/|components\/board\/IronChessboard\.tsx|screens\/Play\/)/;
const FORBIDDEN_LIVE = /\b(undo|takeback|takeBack|deleteMove|setPosition|revertMove|rollbackMove)\s*\(/;

const files = [];
const walk = (d) => { let es; try { es = readdirSync(d); } catch { return; }
  for (const e of es) { if (e === 'node_modules' || e === 'build' || e === 'generated') continue;
    const p = join(d, e); const st = statSync(p); if (st.isDirectory()) walk(p); else if (EXT.has(extname(p))) files.push(p); } };
ROOTS.forEach(walk);

const problems = [];
for (const f of files) {
  if (f === SELF) continue;
  const src = readFileSync(f, 'utf8');
  if (FORBIDDEN_IMPORTS.test(src)) problems.push(`${f}: forbidden AI/LLM import (D-02)`);
  if (LIVE_GAME_FILES.test(f) && FORBIDDEN_LIVE.test(src)) problems.push(`${f}: takeback-style call in live-game code (Invariant 2)`);
  for (const m of src.matchAll(/https?:\/\/([a-zA-Z0-9.-]+)/g)) {
    const host = m[1];
    if (host === 'localhost' || host.startsWith('127.')) continue;
    if (!ALLOWED_HOSTS.some((h) => host === h || host.endsWith('.' + h))) problems.push(`${f}: non-allowlisted host ${host} (Invariant 1)`);
  }
  if (/access_token|accessToken/.test(src) && /(localStorage|console\.(log|info|debug))/.test(src) && !f.includes('/tests/'))
    problems.push(`${f}: possible token leak to localStorage/logs (Invariant 4) — review`);
}
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }))
  if (FORBIDDEN_IMPORTS.test(`'${dep}'`)) problems.push(`package.json: forbidden dependency ${dep}`);

if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`check_forbidden: OK (${files.length} files)`);
