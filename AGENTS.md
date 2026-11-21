# Build agreement for all contributors (human or agent)

Spec: `docs/BRD.md` (v4.2) is the single source of truth. Invariants in its Section 0 are non-negotiable.

## Hard rules
- Zero cost (D-12): no paid services, no API keys with billing, no servers.
- No LLM / AI client libraries anywhere (D-02). Coaching text = deterministic templates.
- No undo / takeback / deleteMove / setPosition for active games (Invariant 2). `tools/check_forbidden.mjs` enforces this.
- Lichess token only via `SecretStore`; never in SQLite, logs, backups.
- Only Lichess endpoints listed in BRD §5.2 (+ GitHub Releases for puzzle packs) may be called.
- Domain code must not import Capacitor; use interfaces in `app/src/shared/platform.ts`.
- Shared types live in `app/src/shared/types.ts`. Do not redefine them.

## Directory ownership (parallel work — write only inside your area)
| Area | Owner workstream | Paths |
| --- | --- | --- |
| Engine & core maths | ENGINE | `app/src/engine/**`, `app/src/domain/complexityIndex.ts`, `app/src/domain/drawRules.ts`, `app/tests/engine/**` |
| Data & game service | DATA | `app/src/data/**` (except migrations file content is fixed), `app/src/services/gameService.ts`, `app/src/services/backup.ts`, `app/tests/data/**` |
| Coaching | COACH | `app/src/domain/featureExtractor.ts`, `app/src/domain/coachTemplates.ts`, `app/src/domain/rootCause.ts`, `app/src/services/coachService.ts`, `content/templates/**`, `app/tests/coach/**` |
| Training modules | TRAINING | `app/src/domain/{srsScheduler,woodpecker,calibration,planGenerator,readinessEngine,dossier,journal}.ts`, `app/src/services/trainingServices.ts`, `app/tests/training/**` |
| Lichess | LICHESS | `app/src/lichess/**`, `app/tests/lichess/**` |
| UI | UI | `app/src/screens/**`, `app/src/components/**`, `app/src/main.tsx`, `app/src/App.tsx`, `app/index.html`, `app/src/styles.css`, `app/tests/ui/**` |
| Android & CI | ANDROID | `android/**`, `capacitor.config.ts`, `.github/**`, `docs/VERSIONS.md`, `docs/SIDELOAD.md`, `app/src/platform/**` |
| Tools & content | CONTENT | `tools/**`, `content/**` except `content/templates/**`, `app/tests/tools/**` |

Shared root files (`package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`) are owned by the integrator. If you need a new dependency, list it in your hand-off report instead of editing `package.json`.

## Testing
`npm test` (vitest, happy-dom available). Tests that need an engine use the Node WASM engine from `app/src/engine/nodeEngine.ts` (ENGINE provides it). Keep unit tests fast; mark slow engine tests with `{ timeout: 60000 }`.
