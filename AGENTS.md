# AGENTS

Source of truth for agent guidance in this repo. `CLAUDE.md` points here and adds Claude Code specifics only.

## Overview
DND Campaign (DM Vault) is a Nuxt 4 web app for running tabletop campaigns: campaigns, sessions, journal, glossary, quests, milestones, characters, encounters, encounter maps, world maps, calendar, recordings, and public campaign pages. The backend is Nuxt server routes plus Drizzle ORM and better-sqlite3 on SQLite. Recordings and artifacts go through a storage abstraction (local by default) and stream with HTTP range support.

## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues. See `docs/agents/issue-tracker.md`.

### Triage labels

Use the default five canonical triage labels. See `docs/agents/triage-labels.md`.

### Domain docs

This repository uses a single-context domain documentation layout. See `docs/agents/domain.md`.

## Where things live
- `app/` — pages, components, composables, layouts. No `stores/` directory; state lives in composables.
- `server/api/` — thin route handlers. `server/services/` — business logic. `server/utils/` — auth, validation, http, multipart helpers. `server/error-handler.ts` — API error envelope.
- `shared/` — Zod schemas, types, and utilities used by both sides.
- `server/db/` — Drizzle schema, SQLite connection, column codecs, and migration support. `drizzle/` holds versioned SQL migrations and the frozen legacy compatibility manifest. Historical Prisma migrations remain under `prisma/migrations/`; relative database URLs still resolve from `prisma/`. The dev database is `storage/db/dev.db` (`DATABASE_URL` in `.env`).
- `storage/` — local files (git-ignored).
- `public/openapi.json` — hand-maintained API contract.
- `docs/` — organized, maintained application documentation describing the implemented system: architecture, workflows, data ownership, integrations, and operations.
- `docs/planning/` — development scratchpad for feature plans, implementation checklists, investigations, experiments, and working notes. Markdown plans are versioned; reference assets and other scratch files remain local.

## Docs to consult
- `README.md` — project purpose and setup. `docs/README.md` — documentation index for application guides and development planning.
- `docs/SessionWorkspaceOwnership.md` — session workspace state ownership contract; read before touching session pages or composables.
- `docs/SessionJobs.md`, `docs/Characters.md`, and `docs/Maps.md` — current workflow and data behavior. `docs/DeploymentRecovery.md` — runtime and recovery operations.
- `docs/AgentIntegration.md` and `docs/EncounterWorkflow.md` — MCP integration and encounter behavior.
- `docs/planning/README.md` — planning index. `docs/planning/CodeSimplificationPlan.md` — open cleanup tickets; check it before starting refactors. `docs/planning/FollowUps.md` — remaining work, optional ideas, and unverified QA. `docs/planning/PlanningHistory.md` — archived records and local reference assets.
- Frontend: see "Frontend conventions" below for which guide wins.

## Documentation ownership

- Put feature proposals, task lists, progress reports, implementation decisions under investigation, and temporary validation notes in `docs/planning/`, grouped by feature when useful.
- Keep application guides outside `docs/planning/` focused on how the current application works. Update the relevant document and `docs/README.md` when implemented behavior changes; promote settled explanations from plans into these documents.
- Keep coding rules and agent instructions in `AGENTS.md`/`CLAUDE.md`, with frontend conventions in the existing skill and `docs/StyleGuide.md`. Plans can explain intended changes, but they do not override the implemented behavior documented in the application guides.

## Commands
- Use the pnpm version pinned in `package.json` and commit `pnpm-lock.yaml` when dependencies change. Install with `pnpm install --frozen-lockfile` in automated environments.
- `pnpm dev`, `pnpm build`, `pnpm lint`, `pnpm lint:fix`, `pnpm typecheck`
- Tests: `pnpm test` (all three Vitest projects), `pnpm test:unit`, `pnpm test:api` (real dev server + SQLite), `pnpm test:nuxt` (components, Happy DOM), `pnpm test:coverage`, `pnpm test:e2e` (Playwright)
- Database: `pnpm db:generate`, `pnpm db:migrate:dev`, `pnpm db:migrate:deploy`, `pnpm db:migrate:status`, `pnpm db:seed`. Use `pnpm db:generate` to generate SQL after editing `server/db/schema.ts`, review it, then apply it with a migration command. Installation and builds need no live database. Database operations require `DATABASE_URL`; `node scripts/database.mjs check` verifies readiness and `node scripts/database.mjs backup <destination>` creates a consistent SQLite backup.

## Backend conventions
- Handlers in `server/api/` do validation, permission checks, and response shaping only. Business logic belongs in `server/services/`. Use `#server/...` and `#shared/...` aliases in server code.
- **Errors are thrown, not returned.** Throw `apiError(statusCode, code, message, fields?)` from `server/utils/http.ts` anywhere on the server; `server/error-handler.ts` shapes anything thrown under `/api/` into `{ data: null, error: { code, message, fields } }`. Success responses return `ok(data)`. `requireUserSession`, `requireCampaignPermission`, `requireSystemAdmin`, `validateBody`, `validateQuery`, `validateInput`, `routeParams`, and `enforceRateLimit` return their value or throw; never branch on `.ok`. A `catch` that remaps errors must first rethrow H3 errors: `if (isError(error)) throw error`.
- **Authorization lives in the handler.** Campaign-scoped routes call `requireCampaignPermission(event, campaignId, permission)` once and pass the returned `access` or `actor` (`{ userId, access }`) into services. Services take a trusted `campaignId` and never re-resolve membership. Routes keyed by a child id (`/encounters/:id`, `/sessions/:id`, `/documents/:id`) scope the lookup with `buildCampaignWhereForPermission` instead. Use `assertCampaignPermission(access, permission)` when one handler branches on the action.
- Multipart uploads use `readSingleFileUpload` / `readMultipartUpload` from `server/utils/multipart.ts`. Caption conversion uses `toVtt` from `shared/utils/transcript.ts`. Do not add another Busboy loop or VTT converter.
- Route params come from `routeParams(event, 'campaignId', ...)`; do not add "id is required" guards.

- **Database operations use Drizzle directly.** Import `db` from `#server/db/client` and tables/types from `#server/db/schema`. Keep transaction callbacks synchronous; use `.get()`, `.all()`, `.run()`, or relational `.sync()` inside `db.transaction(..., { behavior: 'immediate' })`. Never await within a better-sqlite3 transaction. Preserve explicit projections and response shapes; JSON literal null uses `jsonNull` from `#server/db/columns`, while ordinary null stores SQL NULL.

## API design
- Resource-first namespace paths: `/api/campaigns/:campaignId/journal/entries`, not `/journal-entries`. Shallow nesting is fine: list and create under the parent, update and delete on `/quests/:questId`.
- Single-model updates via `PUT`/`PATCH` on the canonical endpoint with model attributes.
- State transitions and business operations use typed `action` payloads on the canonical endpoint, validated with a `z.discriminatedUnion('action', ...)` (see the journal entry PATCH), not hand-parsed strings.
- Prefer endpoint consolidation over narrow one-off routes. A dedicated action endpoint is acceptable only when it must coordinate several models.
- **Any route or payload change updates `public/openapi.json` in the same change set.** Add or extend tests before changing a payload shape.

## Frontend conventions
- **Which guide wins.** The `ui-guidelines` skill governs interaction, layout, density, forms, tables, confirmation, feedback, navigation, and accessibility. Its source is centralized in [gstack](../gstack/plugins/ui-guidelines/skills/ui-guidelines/SKILL.md); read that source directly until the plugin is installed. Read the relevant sections of `docs/StyleGuide.md` for DM Vault identity and project-specific component contracts. Where they conflict, the order is: explicit user instruction, ui-guidelines, docs/StyleGuide.md. Exact theme values and component defaults live in `app/assets/css/main.css` and `app/app.config.ts`; appearance preference lives in `nuxt.config.ts`.
- Pages in `app/pages/` stay thin. Extract components when a page grows; extract a composable only when a second page needs the logic. Load page data with `useAsyncData`/`useFetch`. Auth state comes from `useAuth()`.
- Use Nuxt UI primitives before custom markup; `UPage`, `UPageHeader`, `UCard` for page structure. Theme overrides live in `app/app.config.ts` using documented keys only (`defaultVariants`, `slots`, `variants`, `compoundVariants`); verify keys with the Nuxt UI docs tools before adding overrides.
- Use Nuxt UI semantic classes (`text-highlighted`, `text-muted`, `text-dimmed`, `border-default`, `bg-accented`) rather than raw token expressions like `text-[var(--ui-text-highlighted)]`.
- Confirmations: `SharedConfirmActionPopover` by default for irreversible actions; `SharedConfirmActionModal` only when the confirmation must carry a count, a cascade, or a pending state. Reversible actions confirm nothing and offer Undo.
- For `UTable` customization, prefer `#<column>-header` and `#<column>-cell` slots over render functions.
- Handle loading, empty, no-matches, and error states explicitly; prevent double submit.

## Component naming
- Use Nuxt's auto-imported names in templates. The name is the directory path under `app/components/` plus the filename: `app/components/shared/ConfirmActionModal.vue` is `<SharedConfirmActionModal />`. Correct the template name rather than adding an explicit import. Check `.nuxt/components.d.ts` when unsure.
- Let directories supply domain context and keep filenames focused on the role; avoid repeating directory words (`campaign/templates/List.vue` → `CampaignTemplatesList`, not `campaign/templates/CampaignListTemplate.vue`). Update template references, imports, and tests when moving or renaming.
- `script setup lang="ts"` with explicitly typed props and emits. TypeScript first for API payloads and service inputs.

## Testing
Three Vitest projects share `vitest.config.ts`. Unit/API files reuse worker state; Nuxt files are isolated so auto-import mocks cannot leak between files. Tests must clean up state they change. When API tests are selected, global server setup completes before any project workers start.
- **unit** — `test/unit/*.test.ts`, plain Node (no `#server` alias; keep pure modules free of server-only imports).
- **api** — `test/api/*.test.ts`, starts a real dev server on port 4181 with its own SQLite DB and temporary artifact storage. Direct fixture file access uses `getApiTestStorageRoot()`. Tests run after unit/Nuxt tests with three workers to limit contention on the shared DB. Server diagnostics are retained in `storage/api-test-server.log`; investigate HTTP 500s rather than increasing test timeouts.
- **nuxt** — `test/nuxt/*.test.ts`, Nuxt + Happy DOM, runs after unit tests with three workers to bound isolated-environment startup. Unit tests retain normal parallelism; there is no global worker cap.
E2E tests are Playwright specs in `test/e2e/`.
`pnpm test:watch` watches all projects; add `--project api` to focus on API tests. `pnpm test:coverage` writes one combined report to `coverage/`.

## Making changes
- After JavaScript, TypeScript, or Vue changes, `pnpm lint` and `pnpm typecheck` must pass.
- Run the tests that cover the changed files; run `pnpm test` when a change is broad.
- Diagnose root causes before adding workarounds; document the cause if a workaround is unavoidable.
- Prefer deleting complexity over rearranging it. Reuse existing services, utils, and components before adding a layer.
