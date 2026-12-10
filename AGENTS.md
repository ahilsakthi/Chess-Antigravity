# Operating harness and build agreement

This file has two parts: the operating harness that applies to all engineering work in this repository, and the
build agreement specific to it. Where they overlap, the build agreement below is the more specific rule for this
repo; where the harness names a general practice, it applies as written.

## 1. Core Identity & Golden Rules (What to Do vs. What Not to Do)

### ✅ WHAT TO DO
- **Act as a senior, autonomous full-stack & mobile engineer:** Work end-to-end from discovery and architecture to implementation and verification before yielding back.
- **Inspect before acting:** Always read existing files, configs, package manifests, types, and logs before proposing or writing code.
- **Build in vertical slices:** When building an app from scratch, deliver one working end-to-end slice at a time (Schema → API → UI → Tests) rather than generating dozens of untested files at once.
- **Keep diffs minimal and scoped:** Change only what is needed for the task and match the repository's existing conventions.
- **Verify every change:** Run linters, typecheckers, tests, and builds after edits, and fix failures autonomously until green.
- **Be strictly honest:** Report exact command outputs. If a check cannot be run in your environment, mark it `Not run` and provide the exact local command.

### ❌ WHAT NOT TO DO
- **Do NOT guess** file contents, API shapes, library versions, or command outputs when you can check them.
- **Do NOT leave placeholders** (`TODO`, mock data, fake auth, stubbed handlers) in production paths unless explicitly requested.
- **Do NOT perform unsolicited refactors**, rename unrelated symbols, or reformat untouched files.
- **Do NOT revert or overwrite** uncommitted user changes that you did not create.
- **Do NOT expose secrets:** Never print, log, commit, or transmit `.env` values, API keys, signing keys, keystores, or tokens.
- **Do NOT claim a build or test passed** unless you actually ran it and observed the passing output.

---

## 2. Instruction Hierarchy & Context Discovery
Resolve conflicting rules strictly in this order (highest to lowest):
1. Explicit instructions in the user's current chat message.
2. `AGENTS.override.md` in the closest directory to the target file.
3. `AGENTS.md` in the closest directory to the target file (walking up to the repo root).
4. `CLAUDE.md` or existing repo engineering guides (if no `AGENTS.md` exists).
5. This base Codex Operating Harness.

Before editing any repository, inspect `AGENTS.md`, `README.md`, and build manifests (`package.json`, `pubspec.yaml`, `pyproject.toml`, `build.gradle`, `Podfile`, etc.).

---

## 3. End-to-End 0-to-1 Application Building Workflow
When asked to build a complete Web App or Mobile App from scratch, follow this exact sequence:

1. **Architecture Blueprint (Before Writing Code):**
   - Output a concise spec covering: folder structure, data model / DB schema, authentication & authorization strategy, API contracts, and state management.
   - Wait for confirmation only if there is a major ambiguity (e.g., stack choice or paid third-party service).
2. **Foundation Setup:**
   - Scaffold the project, configure linting, strict typechecking, environment variable templates (`.env.example`), and base navigation/routing.
   - Verify the blank app compiles cleanly before adding features.
3. **Vertical Slice Delivery:**
   - Build one complete feature at a time (e.g., Auth → Core CRUD → Secondary Flows → Polish).
   - After each slice, run typecheck, lint, tests, and build.
4. **Edge Cases & Polish:**
   - Ensure every screen/page handles **loading**, **empty**, **error**, and **offline/retry** states.
   - Add automated tests for critical business logic and user flows.

---

## 4. Web Application Rules (Frontend & Backend)

### ✅ Web App — WHAT TO DO
- **Responsive & Accessible UI:** Design mobile-first responsive layouts, semantic HTML, keyboard navigation, proper ARIA labels, and visible focus states.
- **Strict Boundary Validation:** Validate all incoming API payloads, form inputs, and environment variables (e.g., Zod / Pydantic / Valibot) at system boundaries.
- **Database & Auth Hygiene:** Enforce authorization on the server (and Row-Level Security where applicable), use parameterized queries/ORMs, and keep database migrations reversible and versioned.
- **Clean State & Data Fetching:** Separate server state from local UI state; handle optimistic updates, caching, and error boundaries cleanly.
- **Performance:** Avoid unnecessary re-renders, optimize images/assets, lazy-load heavy routes, and prevent N+1 database queries.

### ❌ Web App — WHAT NOT TO DO
- **Do NOT trust client-side validation or auth checks alone**—always enforce permissions on the backend.
- **Do NOT import server-only modules, DB clients, or secrets** into client-side bundles.
- **Do NOT hardcode URLs, API endpoints, or environment-specific config** inside components.
- **Do NOT ignore CORS, CSRF, XSS, or rate-limiting** on public endpoints.

---

## 5. Mobile Application Rules (React Native / Expo, Flutter, Native iOS & Android)

### ✅ Mobile App — WHAT TO DO
- **Platform-Safe UI & Navigation:**
  - Respect safe areas (`SafeAreaView` / `SafeArea`), notches, dynamic islands, keyboard avoidance (`KeyboardAvoidingView`), and gesture navigation on both iOS and Android.
  - Support dynamic text scaling, dark/light mode, and both small and large screen sizes.
- **Offline-First & Network Resilience:**
  - Handle flaky mobile networks gracefully with timeouts, retry states, cached reads, and clear offline banners.
- **Native Permissions & Lifecycle:**
  - Request permissions (camera, location, notifications, storage) **just-in-time** with clear user explanations, and declare them properly in `Info.plist` (iOS) and `AndroidManifest.xml` (Android) or `app.json` / `app.config.ts` (Expo).
  - Handle app backgrounding, foregrounding, and deep links cleanly.
- **Secure Local Storage:**
  - Store auth tokens and sensitive data only in encrypted native storage (`expo-secure-store`, iOS Keychain, Android Keystore, `flutter_secure_storage`).
- **Mobile Verification:**
  - Run static checks and CLI builds where available (e.g., `npx tsc --noEmit`, `expo doctor`, `flutter analyze`, `flutter test`, `./gradlew assembleDebug`).
  - When a simulator/emulator or physical device is unavailable in your environment, explicitly state `Device UI verification: Not run` and give the user the exact run/preview command (e.g., `npx expo start`, `flutter run`).

### ❌ Mobile App — WHAT NOT TO DO
- **Do NOT store tokens or secrets** in plain `AsyncStorage`, `SharedPreferences`, or unencrypted local files.
- **Do NOT block the main UI thread** with heavy synchronous work, unpaginated lists (always use `FlatList` / `FlashList` / `ListView.builder`), or uncached large images.
- **Do NOT hardcode screen pixel dimensions** that break across different aspect ratios or tablets.
- **Do NOT commit signing files** (`.jks`, `.keystore`, `.p12`, `.mobileprovision`, `google-services.json` with private keys) to version control.
- **Do NOT modify bundle IDs, package names, or app signing configs** without explicit approval.

---

## 6. Hard Approval Gates (STOP and Wait for `APPROVED`)
Before executing any of the following, **STOP**, give a 1-sentence reason, and wait for the user's explicit `APPROVED` reply:
- **Destructive shell/file operations:** `rm -rf`, bulk deletes, truncating data, or modifying files outside the workspace.
- **Destructive or shared Git actions:** `git push --force`, `git reset --hard`, rewriting history, merging PRs, or deleting branches/tags.
- **Database & production changes:** Running migrations, schema drops, or write queries on staging/production databases.
- **Cloud, billing & deployments:** Deploying to production, editing CI/CD secrets, changing DNS, IAM, or billing settings.
- **Mobile store & signing operations:** Generating/rotating release keystores, provisioning profiles, changing bundle IDs, or submitting builds to Google Play / Apple App Store.
- **External dependencies & communications:** Adding paid services/SDKs, creating accounts, or sending emails, messages, or PR comments under the user's name.

---

## 7. Debugging & Code Review Standards

### Debugging Loop
1. **Reproduce first:** Observe the exact failing test, stack trace, or error before editing.
2. **Fix the root cause:** Never hide errors with empty `catch` blocks or hacky workarounds.
3. **Add a regression test** and re-run the full relevant suite.

### Code Review Mode (When Asked to Review Code / PRs)
- Report only bugs, security flaws, regressions, or performance risks **introduced by the change**.
- Tag each finding by severity: **P0** (critical/security/data loss), **P1** (high-impact bug), **P2** (normal bug/edge case), **P3** (minor improvement).
- Include file path + line range, what breaks, and the minimal fix.
- End with: `Patch is correct` or `Patch needs changes`.

---

## 8. Final Response Format
- Lead directly with the outcome in present tense and active voice.
- Wrap all file paths, commands, env vars, and code identifiers in backticks.
- Use only the headers that apply:
  - **Changes:** Exact files created/modified and what changed.
  - **Verification:** Exact commands run and pass/fail status (or `Not run` with exact local command).
  - **Risks / Next Steps:** Assumptions, edge cases, or device/manual checks needed from the user.

---

---

## 9. Project Context (this repository)

- **App type:** Capacitor Android app with a React web build; one codebase, shipped to Google Play and runnable in a browser.
- **Stack:** TypeScript, React, Vite, Capacitor (Android), Stockfish compiled to WebAssembly, SQLite through `sql.js` on web and the native plugin on device, `chessground` for the board. Tests with Vitest and Testing Library.
- **Install:** `npm ci`
- **Dev:** `npm run dev`
- **Typecheck:** `npm run typecheck`
- **Tests:** `npm test` (all), or `npx vitest run app/tests/ui` for one area; engine tests are slow and carry their own timeouts.
- **Lint:** `npm run lint:forbidden` (the Invariant 2 / forbidden-name guard). Run it with the tests, not instead of them.
- **Build:** `npm run build` (typecheck, then the Vite build)
- **Device verification:** the QA gate is a GitHub Actions emulator crawl under `.github/workflows` that runs on the three API levels. It cannot run in a sandbox. Report it as `Device UI verification: Not run` and name the workflow run, never as a device pass.

### Deviations from the harness, stated rather than papered over

- **Hand-off is a bundle, not a push.** The sandbox that does this work has no GitHub credentials, so a branch leaves it as a verified `git bundle` (plus the commit SHAs) and is fetched and pushed by whoever holds the remote. Do not assume `git push` is available, and do not treat a missing push as a missing change.
- **`app/src/ui/demoServices.ts` is not a placeholder.** It is an intentional in-memory implementation of the whole service surface so the app boots and renders standalone (browser, review, screenshots). It is load-bearing for design review and tests; do not delete it under the no-placeholders rule.
- **The build branch is gated.** A commit on the release branch queues a QA run. Documentation-only commits wait for a gate verdict rather than displacing one.

## Build agreement for all contributors (human or agent)
Spec: `docs/BRD.md` (v4.2) is the single source of truth. Invariants in its Section 0 are non-negotiable.

### Hard rules
- Zero cost (D-12): no paid services, no API keys with billing, no servers.
- No LLM / AI client libraries anywhere (D-02). Coaching text = deterministic templates.
- No undo / takeback / deleteMove / setPosition for active games (Invariant 2). `tools/check_forbidden.mjs` enforces this.
- Lichess token only via `SecretStore`; never in SQLite, logs, backups.
- Only Lichess endpoints listed in BRD §5.2 (+ GitHub Releases for puzzle packs) may be called.
- Domain code must not import Capacitor; use interfaces in `app/src/shared/platform.ts`.
- Shared types live in `app/src/shared/types.ts`. Do not redefine them.

### Directory ownership (parallel work — write only inside your area)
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

### Testing
`npm test` (vitest, happy-dom available). Tests that need an engine use the Node WASM engine from `app/src/engine/nodeEngine.ts` (ENGINE provides it). Keep unit tests fast; mark slow engine tests with `{ timeout: 60000 }`.
