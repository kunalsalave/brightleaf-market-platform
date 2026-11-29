# Project structure

## Root

- `apps/` contains independently runnable applications.
- `packages/` contains code or configuration shared by workspace packages.
- `data/source/` is reserved for assignment source data. Its README marks the directory's intended use; do not modify assignment data placed there.
- `docs/` contains architecture and setup documentation.
- `package.json` provides the root commands and development tools.
- `pnpm-workspace.yaml` lists the package globs included in the workspace.
- `pnpm-lock.yaml` (created by pnpm install) records the resolved dependency graph.
- `turbo.json` defines task ordering, caching, and long-running development tasks.
- `tsconfig.json` exposes the shared TypeScript defaults at the repository root.
- `.env.example` contains placeholders for local configuration; it has no secrets.

## Applications

### `apps/web`

The React, TypeScript, and Vite frontend. `public/` holds static assets, while `src/` is grouped into app setup, reusable components, feature areas, hooks, layouts, libraries, services, shared types, and utilities. `src/features/` contains only the requested placeholders: dashboard, reconciliation, price management, and AI assistant. `main.tsx` is the browser entry point.

### `apps/api`

The Node.js and Express server. `src/` is arranged for configuration, constants, database integration, middleware, feature modules, routes, types, and utilities. The module placeholders are connector, reconciliation, price management, and AI. `server.ts` is only a minimal server startup entry point; no application endpoints or database connection are included yet.

### `apps/worker`

A separate Node.js process for future background work. Its `src/` directory contains a minimal startup entry point and no job logic.

The web app, API, and worker are separate because they have different runtimes and responsibilities: the browser renders the interface, the API will serve network requests, and the worker will handle background tasks. They can be developed and deployed independently while sharing compatible types or utilities through `packages/shared`.

## Shared packages

- `packages/shared` is the future home for code that must be reused across applications, such as domain-neutral types and helpers. It intentionally contains no business logic now.
- `packages/config` centralizes TypeScript and ESLint settings so all workspaces use consistent compiler and lint rules.

## pnpm and Turborepo

pnpm workspace reads `pnpm-workspace.yaml`, installs dependencies into one lockfile, links local packages, and supports filtered scripts. Turborepo runs package scripts across the workspace, orders builds by dependency, caches build outputs, and keeps development processes running.

## Future application communication

The browser application is expected to call the API over HTTP using a documented API contract. The API and worker can later communicate through a queue or other explicit job interface. Shared package contracts can reduce type drift, but shared code does not replace runtime communication. PostgreSQL is a future API-side integration; no database code is present in this scaffold.
