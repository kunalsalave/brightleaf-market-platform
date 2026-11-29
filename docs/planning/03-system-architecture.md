# System Architecture

## Architecture status

The repository currently has a React/TypeScript/Vite web scaffold, a Node.js/Express startup process, and a separate Node.js worker entry point. The API has no routes or database connection; the worker has no jobs; the web page is a minimal scaffold. PostgreSQL is the selected future database, but it is not connected. The architecture below is the planned target, not a description of already implemented features.

## Component responsibilities

### React frontend (`apps/web`)

The browser application presents the five mandatory workflows: dashboard, reconciliation, price-list management and AI-assisted invoice/question flows, plus connector status and evidence views where needed. It calls the API over HTTP and renders server results. It must not read store folders directly or connect to PostgreSQL. Vite remains the dev server and production bundler. Ant Design is a requested future UI-library choice; it is not installed in the current scaffold.

### Node.js and Express API (`apps/api`)

The API is the HTTP boundary for the browser. Planned responsibilities include validating user-supplied requests, authorizing no behavior beyond requirements later approved, exposing report and workflow endpoints, coordinating database transactions, and returning source-linked results. The existing Express process only starts a listener; no routes, validation, permissions or persistence exist yet.

### PostgreSQL

PostgreSQL is the planned relational store. The Phase 03 design separates immutable source-artifact metadata, transaction observations, hub reports, calculated reconciliations, catalog snapshots, price change outcomes, invoice extraction/review and evidence for questions. Exact decimal `NUMERIC` columns hold money. Schema design is documented, but no schema has been installed. `pg` with raw SQL is a requested future access approach, not a current dependency.

### Background worker (`apps/worker`)

The worker is a separate Node process for long-running and scheduled tasks. The proposed first responsibility is reading/importing eligible outbox files and preparing safe inbox files, plus any explicitly approved extraction jobs. It should record source/attempt status and not modify outbox files. No queue, scheduling policy or job code exists yet; worker-to-API coordination is an implementation decision.

### Shared packages

- `packages/shared` is intended for contracts and domain-neutral shared types used across app packages. It is currently empty.
- `packages/config` contains shared TypeScript and ESLint configuration. It is tooling configuration, not runtime business logic.

Runtime communication still uses HTTP, database access or a separately specified job interface. Importing a shared TypeScript type does not itself communicate between running processes.

### External AI integration

AI is limited to invoice extraction assistance and grounded natural-language answers. The planned backend may call the OpenAI API, as listed in the requested technology stack. The provider, model, prompt/data-retention settings, confidence policy and credentials are not implemented or specified by the assignment. Provider calls must stay server-side. Deterministic arithmetic and reconciliation remain application rules; a model must not silently post invoices, alter prices or invent missing source data. Human review is required for uncertain invoice values.

## Communication model

```mermaid
flowchart LR
    Browser[React + TypeScript + Vite<br/>Ant Design proposed] -->|HTTPS JSON| API[Node.js + Express API]
    API -->|SQL through pg proposed| DB[(PostgreSQL<br/>schema design only)]
    Worker[Node.js background worker] -->|SQL through pg proposed| DB
    Worker -->|Read only| Outbox[Store hub OUTBOX]
    Worker -->|Write complete files atomically| Inbox[Store hub INBOX]
    Inbox -->|Hub polls every 30 seconds| Hub[Store hub]
    Hub -->|Writes ACK and REJ| Outbox
    API -->|Backend request, if approved| AI[OpenAI API proposed]
    Worker -->|Backend extraction request, if approved| AI
    Shared[packages/shared<br/>contracts/types] -. compile-time reuse .-> Browser
    Shared -. compile-time reuse .-> API
    Shared -. compile-time reuse .-> Worker
    Config[packages/config<br/>ESLint + TypeScript settings] -. build-time config .-> Browser
    Config -. build-time config .-> API
    Config -. build-time config .-> Worker
```

The diagram shows a planned topology. The specification requires the hub to poll INBOX every 30 seconds; it does not specify how frequently the platform scans OUTBOX. The worker reading files and writing price requests is a proposed responsibility based on the separate worker scaffold and file workflow. No job queue or direct browser-to-database connection is selected.

## Trust and responsibility boundaries

1. **Store hub/files:** authoritative source for supplied store activity and its acknowledgements. Preserve outbox source files unchanged.
2. **Worker/connector:** file transport, parse outcome, occurrence tracking and safe write completion. It may report unknown references and malformed inputs; it should not silently repair them.
3. **API:** request boundary, domain calculations and queries, and response shaping with evidence/completeness status.
4. **PostgreSQL:** normalized records and immutable analysis history according to Phase 03 design; it does not make a source summary correct by overwriting it.
5. **Browser:** presentation and user input; no direct access to hub folders, secrets or database.
6. **AI provider:** optional assistive extraction/answer text. Source grounding, typed money, deterministic calculations and human verification remain platform responsibilities.

## Decisions that remain open

The repo does not yet select Ant Design versions, `pg` query conventions, Zod schemas, a decimal arithmetic package, an AI model/provider contract, a worker queue/scheduler, API versioning, authentication, or deployment topology. User authentication was not specified; this plan does not add an authentication module. Resolve required choices before implementation rather than presenting them as existing capabilities.
