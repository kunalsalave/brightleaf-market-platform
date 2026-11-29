# Technical decisions

- **pnpm workspaces:** use a single lockfile and efficient local package linking for the web, API, worker, and shared packages. Workspace globs are explicit in `pnpm-workspace.yaml`.
- **Turborepo:** coordinate build, development, lint, typecheck, and clean tasks. Builds follow dependency order and cache generated outputs; development tasks stay live and are not cached.
- **TypeScript:** use one shared strict base configuration with app-specific browser and Node.js settings so compiler rules stay consistent across workspaces.
- **ESLint 9 flat config:** share a common TypeScript-aware lint setup and React hooks/refresh rules from `packages/config`, with one root entry point.
- **React + Vite:** provide a lightweight frontend development server and production bundler without introducing a UI framework or feature code.
- **Express:** provide the minimal HTTP server runtime expected for the future API. There are no routes, database connections, or middleware beyond startup.
- **Node.js worker:** keep background execution in its own workspace so it can be started, built, and deployed independently.
- **PostgreSQL:** reserved for future integration. The environment example contains only a visibly placeholder connection string; no client package or schema is included.
- **Workspace naming:** use the `@brightleaf` scope to make local package ownership clear and imports unambiguous.
- **Environment files:** commit `.env.example` with placeholders and ignore local `.env` files to avoid committing credentials.
