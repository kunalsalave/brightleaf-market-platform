# Brightleaf Market — Retail Operations Platform

Brightleaf Market is organized as a pnpm workspace monorepo orchestrated by Turborepo. This repository currently contains only application scaffolding and shared tooling configuration.

## Requirements

- Node.js 22.6 or later (the development commands use Node's built-in TypeScript stripping and watch mode)
- Corepack (included with supported Node.js installations)

## Install

```sh
corepack enable
pnpm install
```

The `packageManager` field pins the expected pnpm release. Copy `.env.example` to `.env` only if you need to override local settings; the placeholders are not credentials.

## Run applications

Start all three applications in parallel:

```sh
pnpm dev
```

Or start one workspace at a time:

```sh
pnpm --filter @brightleaf/web dev
pnpm --filter @brightleaf/api dev
pnpm --filter @brightleaf/worker dev
```

The web app runs with Vite, the API starts an Express HTTP server, and the worker starts a minimal Node.js process. These entry points contain no business features or data integrations.

## Quality and builds

```sh
pnpm build
pnpm typecheck
pnpm lint
```

See [docs/PROJECT_STRUCTURE.md](docs/PROJECT_STRUCTURE.md) for the folder map and [docs/TECHNICAL_DECISIONS.md](docs/TECHNICAL_DECISIONS.md) for the tooling choices.
