# Technology Decisions

## Status labels

- **Confirmed** — present in the Phase 01 scaffold or explicitly established by the assignment/Phase 03 design.
- **Requested future choice** — named in this planning brief, but not installed or implemented in the repository.
- **Proposed detail** — a reasonable implementation direction, not a confirmed requirement; review before building.

Versions and package APIs are intentionally omitted. The existing package manifests, not this plan, are the source for current dependency versions.

| Technology | Status | Why it is used / planned |
| --- | --- | --- |
| React | **Confirmed** | The existing `apps/web` scaffold uses React for the browser application and component-based rendering of the five workflows. |
| TypeScript | **Confirmed** | The monorepo already uses shared strict TypeScript settings across browser and Node workspaces. It makes API contracts and shared types easier to check at build time. |
| Vite | **Confirmed** | Existing frontend development server and production bundler for `apps/web`. |
| Ant Design | **Requested future choice; not installed** | A component library can provide consistent admin-oriented forms, tables, filters and feedback patterns. Confirm accessibility, theming and bundle requirements before adopting it. The current Phase 01 decision intentionally introduced no UI framework. |
| Node.js | **Confirmed** | Existing backend and worker runtime. The root manifest requires Node >=22.6 for its current development scripts. |
| Express | **Confirmed** | Existing minimal API server framework. It will provide the HTTP boundary between browser and server-side operations; business routes are not present yet. |
| PostgreSQL | **Confirmed as future database direction** | The assignment technology list and Phase 03 normalized design select a relational database for transactions, summaries, price outcomes, invoice review and provenance. No connection or schema exists yet. |
| `pg` with raw SQL | **Requested future choice; not installed** | Direct SQL through PostgreSQL's Node client can keep queries explicit and map closely to the documented schema without an ORM's hidden mappings. This is a proposed access style from the planning brief; query organization, pooling and migration tooling still need a decision. |
| Zod | **Requested future choice; not installed** | Runtime validation can check HTTP request bodies and parsed external-file shapes, complementing TypeScript's compile-time checks. Versioned exchange validation must still follow the actual hub contract; Zod is not a substitute for the missing formal schema. |
| Decimal arithmetic library | **Requested category; package not selected or installed** | Exact calculations are required for line amounts, transaction-level tax rounding and reconciliation. Use a decimal library or PostgreSQL `NUMERIC` operations, never JavaScript binary floating point for money. Select and test a concrete library before implementing calculations. |
| Background worker | **Confirmed as a separate scaffold; jobs proposed** | `apps/worker` already exists as a Node process. It is the planned place for file ingestion, reconciliation runs or other long-running tasks so they do not block HTTP requests. Scheduling, queue and worker/API handoff are not decided. |
| OpenAI API | **Requested future integration; not installed/configured** | A server-side model call may assist with document text extraction or natural-language phrasing. The provider/model, data handling, credentials, evaluation and retention policy remain open. Deterministic totals, evidence selection and human verification remain application responsibilities. Never expose API secrets to the browser. |

## Confirmed architectural baseline

The existing workspace packages are `apps/web`, `apps/api`, `apps/worker`, `packages/shared` and `packages/config`. `packages/shared` is currently empty; `packages/config` holds shared TypeScript and ESLint settings. The root supports pnpm/Turborepo build, dev, lint and typecheck commands. The database is not connected, and no current module has business endpoints or jobs.

The five mandatory modules remain Hub File Connector, Business Dashboard, Reconciliation, Price List Management and AI Features. The table above adds no business module. Ant Design, client/data libraries and external AI are technology choices, not new business functionality.

## Decisions to make before implementation

1. Confirm Ant Design adoption, theme and accessible component patterns.
2. Confirm `pg` connection pooling, transaction boundary, SQL organization and migration tool.
3. Define the versioned runtime validation strategy for API and each XML/JSON exchange format.
4. Select an exact decimal package and write rounding-boundary tests against the exchange rules.
5. Decide whether the worker uses a queue, database-backed job table or a narrow API handoff; no queue is currently selected.
6. Confirm AI provider/model, data retention, privacy constraints, evidence requirements and human-review boundary before any external calls.
7. Resolve the Phase 03 open contract items (currency, timezones, late files, duplicate authority, change ID scope and reconciliation tolerance) before database migrations and connector implementation.
