# Brightleaf Market — Retail Operations Platform

Brightleaf Market is organized as a pnpm workspace monorepo orchestrated by Turborepo. The workspace contains the React operations UI, Express API, PostgreSQL-backed data foundation, worker, and shared TypeScript/configuration packages.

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

The web app runs with Vite, the API starts an Express HTTP server, and the worker handles store data imports. The API uses the local PostgreSQL settings from `.env`.

## AI invoice processing

Invoice uploads are stored under `data/runtime/invoices/`; the original assignment files under `data/source/` are not changed. To enable extraction, add your Gemini API key to the root `.env` as `GEMINI_API_KEY=...` and optionally set `GEMINI_MODEL=gemini-3.8-flash`. Keep the key local and never commit `.env`. Restart the API after changing environment settings. Without the key, upload and record review remain available, while the API returns a clear configuration error for extraction.

Invoices require human review and explicit financial verification. Extraction does not approve or post invoices. The business-question view remains demo content.

## Quality and builds

```sh
pnpm build
pnpm typecheck
pnpm lint
```

See [docs/PROJECT_STRUCTURE.md](docs/PROJECT_STRUCTURE.md) for the folder map and [docs/TECHNICAL_DECISIONS.md](docs/TECHNICAL_DECISIONS.md) for the tooling choices.
