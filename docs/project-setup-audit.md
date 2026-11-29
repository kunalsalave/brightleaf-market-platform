# Phase 01 project setup audit

Audit date: 2026-11-23  
Workspace: `D:\TrackSystem`  
Scope: existing monorepo configuration and startup only. No architecture or application code was changed for this audit.

## Summary

The requested monorepo layout is present. pnpm recognizes six workspace packages (the root, three apps, and two shared packages); the lockfile is present and the installed package versions satisfy the workspace manifests. Root `pnpm dev` starts the web app, API process, and worker. The web app returned HTTP 200. The API is intentionally route-free, so `/` returns Express's default 404 while confirming the listener is reachable. The worker printed its startup message and remained in watch mode.

The Phase 02 dataset is present under `data/source/`; detailed source findings are documented in `data-audit.md` and the other Phase 02 documents. The expected categories are available, and `data/source/inbox/` exists empty. The original data files were not modified during the analysis.

## Structure and package review

| Area | Finding |
| --- | --- |
| Root | `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `turbo.json`, `tsconfig.json`, ESLint config, `.npmrc`, `.gitignore`, `.env.example`, and README exist. |
| `apps/web` | React/Vite/TypeScript entry point and requested public, app, shared UI, and four feature placeholder folders exist. |
| `apps/api` | Express/TypeScript startup and requested config, database placeholder, middleware, route, utility, and four module folders exist. No business routes or database code are present. |
| `apps/worker` | TypeScript entry point and workspace scripts exist. |
| `packages/shared` | Workspace package and TypeScript entry point exist. The entry point exports nothing yet, so there is no shared business code. |
| `packages/config` | Shared ESLint flat config and base, React, and Node TypeScript configs exist. |
| `data/source` | Dataset is present: 150 outbox files, masters, business accounts, six invoices, revision 2.1-r7 specification; inbox exists and is empty. |
| `docs` | Phase 01 structure/decision docs and ten Phase 02 analysis/audit documents are present. |

The five assignment modules map to the existing placeholders: File Connector (`apps/api/src/modules/connector`), Business Dashboard (`apps/web/src/features/dashboard`), Reconciliation, Price List Management, and AI Invoice Processing/Natural-Language Questions. No additional business module was found.

## Configuration review

- `pnpm-workspace.yaml` includes `apps/*` and `packages/*`; `pnpm-lock.yaml` uses lockfile format 9 and records all six workspace importers.
- Root package pins pnpm 10.12.1 and provides `dev`, `build`, `lint`, `typecheck`, and `clean` scripts through Turborepo.
- `turbo.json` defines dependency-ordered builds, build outputs, uncached persistent development processes, and lint/typecheck tasks.
- TypeScript uses strict common settings from `packages/config/typescript/base.json`, with browser and Node variants. The root `tsconfig.json` has `files: []`; root typechecking is performed by Turborepo rather than by compiling a root project.
- ESLint 9 flat config is shared through `eslint.config.mjs` and `packages/config/eslint/index.mjs`.
- App package scripts define Vite dev/build, Express API dev/build/start, and worker dev/build/start. The worker and API use Node's `--experimental-strip-types` and `--watch` in development; this requires the declared Node >=22.6 engine and emits an experimental warning on the audited Node 22.16 runtime.
- `.npmrc` sets `strict-peer-dependencies=false`; this allows install to proceed through peer mismatches without failing and can hide compatibility problems.
- Root and config workspaces both declare ESLint 9.39.5. pnpm deduplicates package content, but the dependency is represented in two importers. This may be intentional for a self-contained config package; if not, it is a possible dependency duplication.
- The install emitted a deprecation warning for ESLint 9.39.5. Check ESLint and plugin compatibility before selecting a supported ESLint major/version.
- Root `.gitignore` does not ignore `.pnpm-store/`, while a `.pnpm-store` cache directory is present in the workspace. If this is the local pnpm store, it should be excluded from source control.
- No `.git` directory was present, so tracked/untracked status could not be verified.

`pnpm list -r --depth=0` confirmed installed packages for React 19.3.1, Vite 6.4.6, Express 5.3.0, TypeScript 5.9.3, ESLint 9.39.5, and Turborepo 2.11.13, plus their declared types/plugins. It reports `tsx` under the API and worker installed trees even though neither current manifest nor lockfile importer declares it and their dev scripts do not use it. This points to a stale installed modules snapshot; refresh node_modules from the frozen lockfile in a normal development environment. Vite also has an optional `tsx` peer in the lock graph. PostgreSQL client, authentication, AI, and business packages are absent, consistent with the Phase 01 restriction.

## Start verification

Commands and observed results:

| Check | Result |
| --- | --- |
| `pnpm dev` | Turborepo started `@brightleaf/web`, `@brightleaf/api`, and `@brightleaf/worker` together. |
| Web request to `http://localhost:5173/` | HTTP 200; response contains the Brightleaf Market title. |
| API request to `http://localhost:4000/` | HTTP 404 from Express because no routes are defined; the API logs that it is listening on port 4000. This is expected for a scaffold, not a startup failure. |
| Worker | Logs `Brightleaf worker scaffold started.` and waits for changes under Node watch mode. |
| Build/typecheck/lint | Re-run during this audit; all configured tasks completed successfully. These are infrastructure checks, not business-logic tests. |

## Problems and follow-up

1. **Dataset analysis limitation:** although source categories are present, TLOG is missing for BL02 and BL01 Oct 10–14; BL01 Oct 9 TLOG has 119 unique events against an EOD count of 205. Transaction-level period/store reconciliation is incomplete. See `data-audit.md`.
2. **Peer validation is relaxed:** consider whether `strict-peer-dependencies=false` is needed; strict peer checks provide earlier warning of incompatible packages.
3. **Cache ignore gap:** add `.pnpm-store/` to `.gitignore` if it is a local dependency cache.
4. **Node runtime warning:** API/worker development relies on Node's experimental TypeScript stripping. Keep Node at or above the declared version, or choose a stable TypeScript runner in a future infrastructure review.
5. **No Git metadata:** initialize/version the repository in the normal project workflow if source-control review is expected.

No fixes to workspace architecture, source files, or configuration were made during this audit. The only workspace additions for Phase 02 are documentation.
