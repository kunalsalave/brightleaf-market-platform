# Brightleaf Market — Multi-Store Retail Operations Platform

A production-grade retail data pipeline, management system, and AI operations suite built for multi-store retail environments. The platform processes raw Point of Sale (POS) transaction logs, cashier shift summaries, End-of-Day (EOD) financial statements, price catalog distribution channels, supplier invoices, and conversational natural-language business queries against PostgreSQL.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Mandatory Modules](#2-mandatory-modules)
   - [2.1 Store Data Connector](#21-store-data-connector)
   - [2.2 Business Dashboard](#22-business-dashboard)
   - [2.3 Reconciliation](#23-reconciliation)
   - [2.4 Price List Management](#24-price-list-management)
   - [2.5 AI Invoice Processing & Business Q&A](#25-ai-invoice-processing--natural-language-business-qa)
3. [Technology Stack](#3-technology-stack)
4. [System Architecture](#4-system-architecture)
5. [Project Folder Structure](#5-project-folder-structure)
6. [Prerequisites](#6-prerequisites)
7. [Installation & Setup](#7-installation--setup)
8. [Environment Variables](#8-environment-variables)
9. [Database Setup & Migrations](#9-database-setup--migrations)
10. [Running the Platform](#10-running-the-platform)
11. [API Documentation](#11-api-documentation)
12. [Business Rules & Financial Calculations](#12-business-rules--financial-calculations)
13. [Dataset & File Exchange Specifications](#13-dataset--file-exchange-specifications)
14. [AI Invoice Processing Workflow](#14-ai-invoice-processing-workflow)
15. [Natural-Language Business Q&A](#15-natural-language-business-qa)
16. [Testing & Quality Verification](#16-testing--quality-verification)
17. [Known Limitations & Audit Disclosures](#17-known-limitations--audit-disclosures)
18. [Security & Data Handling Practices](#18-security--data-handling-practices)
19. [Demo & Evaluation Walkthrough](#19-demo--evaluation-walkthrough)
20. [Project Implementation Status Matrix](#20-project-implementation-status-matrix)
21. [Future Improvements](#21-future-improvements)
22. [Author & Assignment Information](#22-author--assignment-information)

---

## 1. Project Overview

Brightleaf Market operates multi-store retail locations (**BL01 - Riverside** and **BL02 - Old Town**) across grocery, deli, beverage, and household departments. Each physical store operates independent POS counters and self-checkout lanes that periodically export batch transaction logs (XML), cashier shift summaries (XML and JSON), and End-of-Day registers (XML and JSON).

The primary mission of the platform is to:
- **Ingest & Parse Store Feeds**: Safely consume disparate store-hub data exports from store `OUTBOX` directories without losing physical source records or overwriting audit trails.
- **Enforce Exact-Cent Arithmetic**: Prevent financial drift using BigInt integer-cent calculations and exact SQL `NUMERIC` types, eliminating floating-point rounding errors.
- **Reconcile Discrepancies**: Contrast bottom-up transaction lines against top-down EOD registers and physical register cash counts to immediately expose variances.
- **Distribute Price Changes**: Authorize, stage, and publish exact-decimal pricing changes to store `INBOX` channels, consuming item-level acknowledgments (`ACK`/`REJ`).
- **Automate Supplier Accounts Payable & AI Q&A**: Extract unstructured PDF and JPG supplier invoices via multimodal Google Gemini AI, enforce a strict human-in-the-loop review workflow, and enable managers to query business performance through conversational natural language without executing dynamic or unvalidated SQL.

---

## 2. Mandatory Modules

### 2.1 Store Data Connector
- Ingests store-hub file exports from `data/source/outbox/` in deterministic order (`mtime` ascending, followed by relative path).
- Supports POS Transaction Logs (`TLOG` XML v2.1), Shift Summaries (XML and JSON v2.0), End-of-Day Summaries (XML and JSON v2.0), Price Lists (JSON v2.0), and Acknowledgment/Rejection files (`ACK`/`REJ` JSON).
- Calculates SHA-256 digests for all ingested artifacts to detect duplicate transmissions and preserve immutable physical file occurrences.
- Records all structural, validation, and reference anomalies into `transaction_import_issue` without crashing worker ingestion.

### 2.2 Business Dashboard
- Aggregates operational sales metrics filtered by store (`BL01`, `BL02`, or all stores) and calendar business date.
- Real-time reporting on:
  - **Merchandise Net Sales**: Non-void completed merchandise lines excluding tax and gift card loads.
  - **Transaction Volumes**: Completed transactions, completed refunds, cancelled transactions, and operational events.
  - **Sales Tax Breakdown**: Tax categorized by jurisdiction groups (`T0` 0%, `T1` 8%, `T2` 9.5%).
  - **Operational Cash & Gift Cards**: Separate accounting for gift card loads and register cash drops.
  - **Tender Distribution**: Breakdown across Cash, Electronic Card, Mobile Pay, Store Accounts, and Gift Cards.
  - **Department Sales Performance**: Item-level distribution across departments 10 through 51.
  - **Audit Status Cards**: File processing status indicators, unreviewed items, and conflicting payloads.

### 2.3 Reconciliation
- Multi-tier financial verification comparing bottom-up transaction observations against top-down store reports:
  1. **TLOG vs EOD Reconciliation**: Compares transaction line sums with EOD report totals ($Net Sales + Tax + Gift Card Loads = Grand Total = Tenders$). Preserves observed variances (such as the verified $10 EOD tender variance on Oct 4) rather than forcing balance.
  2. **Drawer Cash Reconciliation**: Computes expected register cash:
     $$\text{Expected Cash} = \text{Opening Float} + \text{Net Cash Tenders} - \text{Completed Cash Drops}$$
     Compares expected cash against physical cashier counts and isolates variances caused by duplicate sequence retransmissions.
  3. **File Audit Summary**: Flags missing EOD or Shift reports and unmapped business account charges.

### 2.4 Price List Management
- Manages store-specific item catalog snapshots (`price_list_snapshot`, `catalog_item`).
- Facilitates drafting proposed price changes with validation constraints (exact 2-decimal scale, non-zero pricing).
- Generates compliant `ChangeFile` payloads with RFC 3339 timestamps and publishes them atomically to `data/runtime/inbox/`.
- Tracks acknowledgment states: `DRAFT` $\rightarrow$ `SUBMITTED` $\rightarrow$ `PENDING` $\rightarrow$ `APPLIED` / `REJECTED` / `NEEDS_REVIEW`.

### 2.5 AI Invoice Processing & Natural-Language Business Q&A
- **AI Invoice Processing**:
  - Multimodal upload (PDF, JPG, JPEG, PNG) up to 20 MB with magic-byte validation and SHA-256 deduplication.
  - Live AI extraction via Google Gemini API (`gemini-3.5-flash-lite`, with candidate fallbacks `gemini-3.1-flash-lite` and `gemini-2.5-flash` using `v1beta`).
  - Extracted fields: Supplier details, invoice number, invoice date, due date, currency, line items (item codes, descriptions, quantities, units, unit costs, tax rates, line totals), subtotal, tax amount, and grand total.
  - Mathematical verification engine checking line extensions and component balancing using exact integer cent arithmetic.
  - Duplicate supplier invoice number check (`DUPLICATE_INVOICE_NUMBER`) flagging active duplicate invoices across the system.
  - Human review workflow: `Uploaded` $\rightarrow$ `Processing` $\rightarrow$ `Extracted` $\rightarrow$ `Needs Review` $\rightarrow$ `Approved` / `Rejected`.
- **Natural-Language Business Q&A**:
  - Conversational natural-language interface allowing store managers to query live PostgreSQL data.
  - Maps user questions to strictly typed intent structures (`SALES`, `REFUNDS`, `GIFT_CARD_LOADS`, `TAX`, `TENDERS`, `DEPARTMENTS`, `RECONCILIATION`, `PRICE_CHANGES`, `UNSUPPORTED`).
  - Queries database exclusively through predefined parameterized SQL statements—never executes AI-generated SQL.
  - Formats answers using exact database figures, discloses data coverage limitations, and reports missing data as unavailable rather than fabricating zeroes.

---

## 3. Technology Stack

| Layer | Technologies & Libraries |
| :--- | :--- |
| **Frontend** | React 19, TypeScript 5.8, Vite 6, Native CSS Design System with CSS Custom Properties, Accessible Modals, Lucide Icons |
| **API Backend** | Node.js 22 (Native Type Stripping & ESM), Express 5.1, Zod 3.24, Multer 2.5, CORS, Custom Structured Logger |
| **Worker Service** | Node.js 22, Saxes 6.0 (Streaming XML Parser), csv-parse 6.1, Native Crypto (SHA-256) |
| **Database** | PostgreSQL 15+, `pg` (node-postgres) 8.13, 8 Atomic Migrations, Exact `NUMERIC` types |
| **AI Provider** | Google Gemini API (`@google/genai` 3.6.1), Model: `gemini-3.5-flash-lite` (`v1beta`), Fallbacks: `gemini-3.1-flash-lite`, `gemini-2.5-flash` |
| **Monorepo & Build** | Turborepo 2.5, pnpm 10.12.1 (pinned with Corepack), ESLint 9, TypeScript Compiler (`tsc`) |

---

## 4. System Architecture

The following diagram illustrates the unidirectional data pipeline, store-hub file exchange, API gateway, worker daemon, and external AI connectivity:

```mermaid
flowchart TD
    subgraph Store Hub ["Store Hub (Physical Edge)"]
        StoreOutbox["store/OUTBOX\n(TLOG XML, SHIFT/EOD XML & JSON, ACK/REJ)"]
        StoreInbox["store/INBOX\n(ChangeFile JSON)"]
    end

    subgraph Platform Worker ["Worker Background Service"]
        Reader["Outbox Ingestion Reader\n(mtime & SHA-256 Tracking)"]
        Parsers["Streaming Parsers\n(Saxes XML & JSON Validator)"]
        CalcEngine["Exact-Decimal Calculation Engine\n(Signed BigInt Arithmetic)"]
        Reader --> Parsers --> CalcEngine
    end

    subgraph Database ["PostgreSQL (brightleaf_dev)"]
        Artifacts["source_artifact\n(Immutable File Records)"]
        Observations["transaction_observation\nshift_report / eod_report"]
        Calculations["transaction_calculation\n(Derived Metrics)"]
        Catalog["price_list_snapshot\nprice_change_batch"]
        Invoices["invoice / invoice_extraction\ninvoice_review / invoice_line_review"]
    end

    subgraph API Gateway ["Express 5 REST API (Port 4000)"]
        Endpoints["Connector, Dashboard, Reconciliation,\nPrice Management & AI Routes"]
        SafeQueries["Parameterized SQL Repository\n(Strict Zero AI-Generated SQL)"]
        AIProvider["Gemini AI Client (v1beta)\n(Invoice Extractor & Question Interpreter)"]
        Endpoints --> SafeQueries
        Endpoints --> AIProvider
    end

    subgraph Frontend ["React 19 Operations UI (Port 5173)"]
        DashboardUI["Business Dashboard"]
        ConnectorUI["Connector File Explorer"]
        ReconciliationUI["Financial Reconciliation"]
        PriceUI["Price Catalog Management"]
        AIUI["Invoice Processing & Business Q&A Chat"]
    end

    StoreOutbox -->|Read-only Ingestion| Reader
    CalcEngine -->|Persist Records| Artifacts & Observations & Calculations
    SafeQueries <--> Database
    Endpoints -->|Publish Changes| StoreInbox
    Frontend <-->|HTTP / JSON REST API| Endpoints
    AIProvider <-->|Multimodal & Schema Prompts| GeminiCloud["Google Gemini AI Cloud"]
```

---

## 5. Project Folder Structure

```
D:\TrackSystem\
├── apps/
│   ├── api/                           # Express REST API application
│   │   ├── migrations/                # Versioned SQL migrations (001 - 008)
│   │   ├── src/
│   │   │   ├── config/                # Environment schema and configuration
│   │   │   ├── database/              # Migration runner and connection pool
│   │   │   ├── middlewares/           # CORS, error handling, validation, logging
│   │   │   ├── modules/               # Domain modules
│   │   │   │   ├── ai/                # Invoice processing and Business Q&A
│   │   │   │   ├── connector/         # File observation endpoints
│   │   │   │   ├── dashboard/         # Aggregated business KPIs
│   │   │   │   ├── price-management/  # Price catalogs and draft batches
│   │   │   │   ├── reconciliation/    # TLOG vs EOD and shift cash balancing
│   │   │   │   ├── summary-reports/   # SHIFT and EOD report queries
│   │   │   │   └── transaction-calculations/ # Transaction line extension metrics
│   │   │   └── app.ts                 # Express application assembly
│   │   └── test/                      # API unit and integration test suite
│   ├── web/                           # React 19 Single Page Application
│   │   ├── src/
│   │   │   ├── components/            # Reusable UI components (DataTable, Modal, etc.)
│   │   │   ├── features/              # Feature modules (Dashboard, AI Assistant, etc.)
│   │   │   ├── styles.css             # Unified application styles and theme variables
│   │   │   └── App.tsx                # Main view router and navigation
│   │   └── vite.config.ts             # Vite dev server and proxy configuration
│   └── worker/                        # Background processing service
│       ├── src/
│       │   ├── connector/             # File watchers, ingestion runners, calculation jobs
│       │   ├── parsers/               # Saxes XML and JSON streaming mappers
│       │   └── calculations/          # Exact-cent half-up financial mathematics
│       └── test/                      # Worker parsing and calculation tests
├── packages/
│   ├── config/                        # Shared ESLint, Prettier, and TypeScript configurations
│   └── shared/                        # Shared TypeScript types, interfaces, and schemas
├── data/
│   ├── source/                        # Immutable assignment source data
│   │   ├── invoices/                  # 6 original supplier invoices (4 PDF, 2 JPG)
│   │   ├── master/                    # Master store, device, staff, and account CSVs
│   │   └── outbox/                    # POS TLOGs, shift, and EOD summary feeds
│   └── runtime/                       # Mutable operational directories (git-ignored)
│       ├── inbox/                     # Published store price change ChangeFiles
│       └── invoices/                  # Uploaded invoice files for human review
├── docs/                              # Architecture decision records and audit docs
├── .env.example                       # Documented environment variable template
├── package.json                       # Turborepo root package definition
└── pnpm-workspace.yaml                # pnpm workspace package definitions
```

---

## 6. Prerequisites

Ensure your environment satisfies the following verified requirements:

- **Node.js**: `v22.6.0` or later (tested on Node `v22.16.0`). Node 22 native `--experimental-strip-types` is used for running TypeScript source files directly.
- **Corepack & pnpm**: Corepack enabled with `pnpm@10.12.1` pinned in root `package.json`.
- **PostgreSQL**: Version 15 or higher running locally on default port `5432`.
- **Google Gemini API Key**: A valid key from Google AI Studio with access to `gemini-3.5-flash-lite` (free or paid tier).
- **Operating System**: Compatible with Windows, Linux, and macOS (tested on Windows 11).

---

## 7. Installation & Setup

1. **Clone the repository**:
   ```bash
   git clone <repository-url>
   cd TrackSystem
   ```

2. **Enable Corepack and install dependencies**:
   ```bash
   corepack enable
   pnpm install
   ```

3. **Configure Environment Variables**:
   Copy `.env.example` to `.env`:
   ```bash
   copy .env.example .env      # Windows PowerShell / CMD
   cp .env.example .env        # macOS / Linux
   ```
   Edit `.env` to supply your local PostgreSQL password and your `GEMINI_API_KEY`.

---

## 8. Environment Variables

The application is configured through environment variables loaded at startup. Below is the specification of variables defined in `.env.example`:

| Variable Name | Required | Default / Example Value | Description |
| :--- | :---: | :--- | :--- |
| `NODE_ENV` | Yes | `development` | Runtime environment (`development`, `test`, `production`). |
| `API_PORT` | Yes | `4000` | Port on which the Express REST API listens. |
| `WEB_PORT` | Yes | `5173` | Port on which the Vite development server serves the UI. |
| `CORS_ORIGINS` | Yes | `http://localhost:5173,http://127.0.0.1:5173` | Comma-delimited list of allowed browser origins. |
| `LOG_LEVEL` | Yes | `info` | Minimum log output level (`debug`, `info`, `warn`, `error`). |
| `DATABASE_URL` | Yes | `postgresql://postgres:postgres@localhost:5432/brightleaf_dev` | Connection string for primary PostgreSQL database. |
| `TEST_DATABASE_URL`| No | `postgresql://postgres:postgres@localhost:5432/brightleaf_test` | Dedicated database for optional isolated integration tests. |
| `WORKER_NAME` | Yes | `brightleaf-worker` | Identifier used in worker log output. |
| `CONNECTOR_OUTBOX_DIRECTORY` | Yes | `../../data/source/outbox` | Relative path to store hub file exports. |
| `CONNECTOR_MASTER_DIRECTORY` | Yes | `../../data/source/master` | Relative path to master data CSV files. |
| `BRIGHTLEAF_INBOX_DIR` | Yes | `data/runtime/inbox` | Staging directory where generated price changes are published. |
| `INVOICE_UPLOAD_DIR` | Yes | `data/runtime/invoices` | Directory where uploaded invoice documents are saved safely. |
| `GEMINI_API_KEY` | Optional | `AIzaSy...` | API key for Google Gemini AI features (required for live AI). |
| `GEMINI_MODEL` | Yes | `gemini-3.5-flash-lite` | Primary Gemini model for multimodal extraction and Q&A. |
| `CONNECTOR_POLL_INTERVAL_MS` | Yes | `60000` | Ingestion poll frequency in milliseconds. |
| `CONNECTOR_MAX_RETRY_ATTEMPTS` | Yes | `3` | Maximum retry attempts for transient file read errors. |
| `CONNECTOR_RETRY_DELAY_MS` | Yes | `1000` | Exponential backoff delay base for connector retries. |
| `CONNECTOR_BATCH_PROCESSING_LIMIT` | Yes | `100` | Maximum files processed per ingestion cycle. |
| `WORKER_SHUTDOWN_TIMEOUT_MS` | Yes | `15000` | Graceful shutdown timeout in milliseconds. |

> [!CAUTION]
> Never commit `.env` or expose API keys and database credentials in version control, logs, or API responses.

---

## 9. Database Setup & Migrations

1. **Create the PostgreSQL Database**:
   ```sql
   CREATE DATABASE brightleaf_dev;
   ```

2. **Run All Versioned Database Migrations**:
   Executes migrations `001` through `008` in sequence:
   ```bash
   pnpm --filter @brightleaf/api migrate
   ```
   To verify migration status:
   ```bash
   pnpm --filter @brightleaf/api migrate:status
   ```

3. **Import Foundation Master Data**:
   Imports stores, devices, staff, and customer accounts from `data/source/master/`:
   ```bash
   pnpm --filter @brightleaf/api import:master-data
   ```

4. **Populate Historical Transaction & Summary Observations** (Worker Connector):
   ```bash
   pnpm --filter @brightleaf/worker import:tlog
   pnpm --filter @brightleaf/worker calculate:tlog
   pnpm --filter @brightleaf/worker import:summaries
   ```

---

## 10. Running the Platform

### Running All Services Concurrently
```bash
pnpm dev
```
Turborepo starts the React web frontend, Express API, and worker ingestion daemon in parallel.

### Running Individual Services
- **Web Frontend (Vite)**:
  ```bash
  pnpm --filter @brightleaf/web dev
  ```
  Accessible at: `http://localhost:5173`
- **Express REST API**:
  ```bash
  pnpm --filter @brightleaf/api dev
  ```
  Accessible at: `http://localhost:4000` (Health check: `http://localhost:4000/api/health`)
- **Worker Daemon**:
  ```bash
  pnpm --filter @brightleaf/worker dev
  ```

---

## 11. API Documentation

### System & Health Endpoints
| Method | Endpoint | Query / Body Params | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | None | Returns API operational status, database connectivity, and server timestamp. |
| `GET` | `/api/version` | None | Returns application name and API semantic version. |

### Store Data Connector
| Method | Endpoint | Query / Body Params | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/connector/files` | `storeId`, `status`, `category`, `businessDate`, `limit`, `offset` | Lists ingested store-hub artifacts with pagination and filtering. |
| `GET` | `/api/connector/files/:artifactId` | `artifactId` (path param) | Returns detailed raw payload, parse errors, and metadata for a specific file. |
| `GET` | `/api/connector/shifts` | `storeId`, `businessDate`, `limit`, `offset` | Lists ingested cashier shift reports. |
| `GET` | `/api/connector/shifts/:reportId` | `reportId` (path param) | Returns shift summary details including tender totals and account charges. |
| `GET` | `/api/connector/eod` | `storeId`, `businessDate`, `limit`, `offset` | Lists ingested End-of-Day financial reports. |
| `GET` | `/api/connector/eod/:reportId` | `reportId` (path param) | Returns EOD report details including department, tax, and tender breakdowns. |

### Transaction Calculations
| Method | Endpoint | Query / Body Params | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/transactions/:observationId/calculation` | `observationId` (path param) | Returns persisted line extension, tax, and tender balances for a transaction. |

### Business Dashboard
| Method | Endpoint | Query / Body Params | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/dashboard` | `storeId` (`BL01` or `BL02`), `businessDate` (`YYYY-MM-DD`) | Returns aggregated net sales, refunds, tax, cash drops, gift card loads, tenders, and departments. |

### Financial Reconciliation
| Method | Endpoint | Query / Body Params | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/reconciliation` | `storeId` (`BL01` or `BL02`), `businessDate` (`YYYY-MM-DD`) | Performs 3-way reconciliation (TLOG vs EOD vs Shift Cash) and isolates variances. |

### Price List Management
| Method | Endpoint | Query / Body Params | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/price-management` | `storeId`, `status` | Lists price change batches and their status counts. |
| `GET` | `/api/price-management/catalog` | `storeId` (`BL01` or `BL02`) | Returns active catalog items with current prices for proposing changes. |
| `GET` | `/api/price-management/:batchId` | `batchId` (path param) | Returns price batch details, proposed changes, and acknowledgment items. |
| `POST` | `/api/price-management/drafts` | Body: `{ storeId, itemCode, variant, proposedPrice }` | Creates a new draft price change with exact cent delta calculations. |
| `POST` | `/api/price-management/:batchId/submit` | `batchId` (path param) | Publishes `ChangeFile` to `data/runtime/inbox/` and transitions batch to `SUBMITTED`. |

### AI Invoice Processing
| Method | Endpoint | Query / Body Params | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/ai/invoices` | None | Lists uploaded supplier invoices with current status, totals, and review alerts. |
| `POST` | `/api/ai/invoices` | Multipart file: `file` (PDF/JPG/PNG, $\le$ 20MB) | Uploads invoice, validates magic bytes, dedupes by SHA-256, and stores safely. |
| `GET` | `/api/ai/invoices/:invoiceId` | `invoiceId` (path param) | Returns invoice details, candidate header, extracted line items, and verification checks. |
| `GET` | `/api/ai/invoices/:invoiceId/file` | `invoiceId` (path param) | Streams original uploaded file inline for human side-by-side comparison. |
| `POST` | `/api/ai/invoices/:invoiceId/extract` | `invoiceId` (path param) | Triggers live Gemini multimodal extraction and executes mathematical verification. |
| `PUT` | `/api/ai/invoices/:invoiceId/review` | Body: `{ reviewerRef, reviewNotes, header, lines }` | Saves corrected invoice header and line items for human review. |
| `POST` | `/api/ai/invoices/:invoiceId/verify` | `invoiceId` (path param) | Approves invoice if and only if all financial and uniqueness checks pass. |
| `POST` | `/api/ai/invoices/:invoiceId/reject` | Body: `{ reason }` | Rejects invoice with audit reason, persisting `REJECTED` status in PostgreSQL. |

### AI Natural-Language Business Q&A
| Method | Endpoint | Query / Body Params | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/ai/business-questions` | Body: `{ question, storeId?, businessDate? }` | Interprets business question with Gemini, executes parameterized SQL, and formats answers. |

---

## 12. Business Rules & Financial Calculations

All financial values are computed using exact integer-cent math (`BigInt`) and formatted to two decimal places:

1. **Net Sales**:
   $$\text{Net Sales} = \sum (\text{Non-Void Completed Sale Lines}) + \sum (\text{Signed Refund Lines})$$
   - Voids (`VOID` flag) are strictly excluded from calculations.
   - Cancelled sales (`SALE` with status `CANCELLED`), cash drops (`CASH_DROP`), and no-sales (`NO_SALE`) are operational events and never included in net sales.
   - Deposit and bag-fee lines (departments 50 and 51) are valid merchandise sale lines.
2. **Refunds**:
   - Refund lines retain their recorded negative signed values ($-\$4.84$ net sales, $-\$0.28$ tax, $-\$5.12$ grand total).
3. **Gift Card Loads**:
   - Gift card loads are separately tracked, non-taxable, and excluded from net merchandise sales.
   - A `GIFT` tender is a tender settlement method, not a gift card load.
4. **Sales Tax Grouping & Rounding**:
   - Tax is grouped by transaction and tax rate code:
     - `T0`: 0.00% (non-taxable grocery items).
     - `T1`: 8.00% (general merchandise).
     - `T2`: 9.50% (prepared deli & beverages).
   - Line tax amounts are calculated from the line extension and rounded half-up to the nearest cent ($0.5\text{c} \rightarrow 1\text{c}$).
5. **Drawer Cash Reconciliation**:
   $$\text{Expected Cash} = \text{Opening Float} + \text{Net Cash Tenders} - \text{Completed Cash Drops}$$
   - Only cash drops with status `OK` are counted; cancelled drops are excluded.

---

## 13. Dataset & File Exchange Specifications

- **Store OUTBOX Ingestion**:
  - Located at `data/source/outbox/`. Treated as **read-only**; files are never deleted or modified.
  - File naming format: `{CATEGORY}_{STORE}_{BATCHSEQ}.{ext}` (e.g., `TLOG_BL01_000001.xml`, `SHIFT_BL01_000001.json`).
  - Sequence handling: POS sequence numbers are unique per store. Duplicate sequence transmissions (such as identical replay pairs 101023–101026) are preserved as distinct physical occurrences without duplicating sales totals.
- **Store INBOX Publishing**:
  - Located at `data/runtime/inbox/`.
  - Staged `ChangeFile` JSON files named `PRICE_CHANGE_{BATCH_ID}_{STORE}_{TIMESTAMP}.json` are written atomically using temporary files and atomic rename.
- **Acknowledgment Channel**:
  - Stores return `ACK` or `REJ` JSON payloads in OUTBOX.
  - Item-level acknowledgments record whether each item change was `APPLIED` or `REJECTED`.

---

## 14. AI Invoice Processing Workflow

Brightleaf Market implements an accounts payable workflow that prevents uninspected invoices from being automatically verified into financial ledgers:

```mermaid
stateDiagram-v2
    [*] --> UPLOADED : User Uploads PDF/JPG
    UPLOADED --> PROCESSING : POST /extract Triggered
    PROCESSING --> EXTRACTED : AI Extraction Success
    PROCESSING --> FAILED : Provider Error / Timeout
    EXTRACTED --> NEEDS_REVIEW : Mathematical Discrepancy / Low Confidence
    EXTRACTED --> NEEDS_REVIEW : Missing Required Header Fields
    NEEDS_REVIEW --> NEEDS_REVIEW : PUT /review (Human Edits Fields)
    NEEDS_REVIEW --> VERIFIED : POST /verify (All Checks Pass -> Approved)
    NEEDS_REVIEW --> REJECTED : POST /reject (Reviewer Declines)
    UPLOADED --> REJECTED : POST /reject
    FAILED --> PROCESSING : Retry Extraction
```

### 14.1 Extraction Capabilities
- Leverages `@google/genai` (v3.6.1) with `apiVersion: "v1beta"`.
- Extracts supplier name, invoice number, calendar dates (validated `YYYY-MM-DD`), payment terms, line descriptions, quantities, unit prices, line totals, tax rates, subtotals, and totals.
- Assigns qualitative visual confidence indicators (`HIGH`, `MEDIUM`, `LOW`) and read states (`READ`, `NOT_SHOWN`, `UNREADABLE`).
- Never fabricates or hallucinates missing values—returns `null` when not explicitly visible on the invoice.

### 14.2 Financial Validation & Duplicate Detection Engine
1. **Line Extension Check**: Verifies that $quantity \times unitPrice - discount = lineTotal$.
2. **Subtotal Balancing**: Sum of line amounts matches the printed subtotal.
3. **Grand Total Check**: $Subtotal - Discount + Tax + Fees - Allowances = Grand Total$.
4. **Duplicate Supplier Invoice Number Check**:
   Queries PostgreSQL across active invoices for matching `(supplierName, invoiceNumber)` pairs. If an active record already exists, it flags code `DUPLICATE_INVOICE_NUMBER` with state `MISMATCH`, blocking automatic approval.
5. **Human Approval & Rejection**:
   Users can review side-by-side with the original document, edit incorrect or low-confidence values, approve the invoice (transitions to `VERIFIED`), or reject the invoice with recorded notes (transitions to `REJECTED`).

---

## 15. Natural-Language Business Q&A

The Ask Your Business Data module allows operators to query store performance in plain English:

### Request Flow
1. **User Prompt**: User submits natural-language question (e.g., *"What was the total volume of gift card loads and cash drop amounts for BL01 on 2026-10-09?"*).
2. **Intent & Filter Extraction**: Gemini (`gemini-3.5-flash-lite`, `v1beta`) extracts structured parameters conforming to strict JSON schema:
   - `intent`: One of `SALES`, `REFUNDS`, `GIFT_CARD_LOADS`, `TAX`, `TENDERS`, `DEPARTMENTS`, `RECONCILIATION`, `PRICE_CHANGES`, `UNSUPPORTED`.
   - `storeId`: Target store (`BL01`, `BL02`).
   - `businessDate`: Validated calendar date (`YYYY-MM-DD`).
3. **Parameterized SQL Execution**: Express backend runs pre-compiled, read-only parameterized queries against PostgreSQL matching the extracted intent. **Dynamic or AI-generated SQL is strictly prohibited.**
4. **Exact Decimal Formatting**: Figures are converted to formatted strings with currency symbols and data limitation disclosures.
5. **Coverage Disclosure**: If source files for the day require review (e.g. unresolved account references), coverage is flagged as `INCOMPLETE` with file-level disclosures.

---

## 16. Testing & Quality Verification

All quality checks, unit tests, integration tests, type checks, and production builds pass:

```bash
# 1. API Test Suite (69 tests: 66 passed, 3 integration skipped)
pnpm --filter @brightleaf/api test

# 2. Worker Test Suite (54 tests: 53 passed, 1 Windows symlink skipped)
pnpm --filter @brightleaf/worker test

# 3. Full Monorepo Typecheck
pnpm typecheck

# 4. Monorepo ESLint
pnpm lint

# 5. Production Build (API, Worker, and Web Vite bundle)
pnpm build
```

### Verified Test Evidence Summary
- **API Tests**: 66 passed, 3 skipped (isolated integration tests requiring dedicated `TEST_DATABASE_URL`), 0 failures.
- **Worker Tests**: 53 passed, 1 skipped (Windows OS symlink behavior test), 0 failures.
- **Typecheck**: 4 packages successful (`@brightleaf/shared`, `@brightleaf/worker`, `@brightleaf/api`, `@brightleaf/web`).
- **ESLint**: 4 packages successful, 0 errors, 0 warnings.
- **Build**: Successfully emitted production bundles for API, Worker, and Web client (`dist/index.html` 0.52 kB, `dist/assets/index.js` 325.20 kB).

---

## 17. Known Limitations & Audit Disclosures

1. **Unresolved Business Accounts**:
   Master account data in `data/source/master/business_account.csv` lacks definitions for accounts `BA-0003` and `BA-0004`, and account `BA-0006` is marked suspended without effective dates. Consequently, 73 TLOG and summary files containing charges to these accounts are flagged as `NEEDS_REVIEW` to preserve accounting accuracy.
2. **Dataset POS Coverage**:
   The provided assignment dataset contains POS transaction logs (`TLOG`) exclusively for store `BL01` from October 1 through October 9, 2026. Store `BL02` contains master data and summaries, but no raw POS XML batches.
3. **Oct 4 EOD Variance**:
   The physical EOD report for BL01 on 2026-10-04 contains an internal $10 mismatch ($Grand Total printed as $3,109.59 vs tender component sum of $3,099.59). The reconciliation engine intentionally preserves this observed source variance.
4. **Google Gemini Free Tier Rate Limits**:
   Older models (`gemini-3.8-flash` and `gemini-2.5-flash`) enforce restrictive quotas (20 requests/day per project). The application uses `gemini-3.5-flash-lite` with fallback to `gemini-3.1-flash-lite`, exponential backoff retries, and 35-second timeouts.

---

## 18. Security & Data Handling Practices

- **Strict Zero AI-Generated SQL**: The application never prompts language models to generate executable SQL. All database reads are executed via immutable, parameterized queries with bound variables.
- **Credential Protection**:
  - Database passwords and `GEMINI_API_KEY` are isolated in `.env` and never logged.
  - Built-in logging sanitizers strip API key patterns (`key=[REDACTED]`) from error traces before logging.
- **Source Dataset Protection**:
  - Assignment dataset folders (`data/source/outbox/`, `data/source/invoices/`, `data/source/master/`) are treated as read-only.
  - Mutable artifacts are strictly directed to `data/runtime/inbox/` and `data/runtime/invoices/`.
- **Upload Content Security**:
  - File uploads validate MIME type, file extension, and magic-byte signatures.
  - Files are stored using random UUID basenames with directory traversal barriers (`..` and separator path checks).

---

## 19. Demo & Evaluation Walkthrough

Follow these steps to demonstrate and evaluate all five modules:

1. **Start Environment**:
   Ensure PostgreSQL is running, then execute:
   ```bash
   pnpm dev
   ```
   Open `http://localhost:5173` in a web browser.
2. **Demonstrate Store Data Connector**:
   - Navigate to **Connector** tab.
   - Inspect ingested files (`TLOG`, `SHIFT`, `EOD`, `ACK`, `REJ`).
   - Click a file to view raw payload, SHA-256 digest, and parse status.
3. **Demonstrate Business Dashboard**:
   - Navigate to **Dashboard** tab.
   - Select store `BL01 Riverside` and date `2026-10-09`.
   - Observe Merchandise Net Sales ($1,257.70), Tax ($93.42), Tenders ($1,351.12), and department breakdown.
4. **Demonstrate Reconciliation**:
   - Navigate to **Reconciliation** tab.
   - Select date `2026-10-09`. Observe TLOG vs EOD balance and drawer cash calculation.
   - Select date `2026-10-04`. Observe the $10 source tender variance flagged for review.
5. **Demonstrate Price List Management**:
   - Navigate to **Price Management** tab.
   - Click **Propose Price Change**, select an item (e.g. `200000001001`), enter a new proposed price, and click **Save Draft**.
   - Click **Submit to Store**. Verify the `ChangeFile` JSON is generated under `data/runtime/inbox/`.
6. **Demonstrate AI Invoice Processing**:
   - Navigate to **AI Features** tab $\rightarrow$ **Supplier Invoice Processing**.
   - Click **Choose an invoice file** and upload an invoice from `data/source/invoices/` (e.g. `SunriseBakery_SBW-1029.pdf` or `GreenlineSupply_GHS-30418.jpg`).
   - Click **Extract invoice**. Observe live multimodal field extraction.
   - Click **Review and edit**, modify an extracted field, and click **Save review**.
   - Click **Approve invoice** or **Reject invoice** and confirm status updates in PostgreSQL.
7. **Demonstrate Natural-Language Business Q&A**:
   - Click the **Ask Your Business Data** tab.
   - Ask: *"What were gross sales and net sales for BL01 on 2026-10-09?"*
   - Observe live answer with exact figures ($1,257.70 net sales, $93.42 tax) and coverage disclosure.

---

## 20. Project Implementation Status Matrix

| Module / Capability | Implementation Status | Verified Evidence |
| :--- | :---: | :--- |
| **Store Data Connector** | **Implemented** | 53 worker tests pass; processes TLOG XML, Shift/EOD XML/JSON, ACK/REJ |
| **Business Dashboard** | **Implemented** | Exact KPI cards, department breakdowns, tender charts, date/store filters |
| **Financial Reconciliation** | **Implemented** | 3-way reconciliation (TLOG, EOD, Shift cash); identifies Oct 4 & Oct 6 discrepancies |
| **Price List Management** | **Implemented** | Catalog browsing, drafting, ChangeFile inbox publishing, ACK/REJ parsing |
| **Invoice Upload & Storage** | **Implemented** | PDF/JPG magic byte verification, 20MB limit, SHA-256 deduplication |
| **AI Invoice Extraction** | **Implemented** | Multimodal Gemini API (`gemini-3.5-flash-lite`, `v1beta`), 6 original invoices extracted |
| **Invoice Financial Validation** | **Implemented** | Integer-cent line checks, subtotal/total balancing, duplicate invoice detection |
| **Invoice Human Review** | **Implemented** | Edit extracted fields, side-by-side original invoice view, persistence in DB |
| **Invoice Approval / Rejection** | **Implemented** | Approval gate requires passing checks; rejection updates status and audit notes |
| **Natural-Language Business Q&A** | **Implemented** | Live Gemini interpreter, parameterized SQL, exact answers on live PostgreSQL |
| **Zero AI-Generated SQL** | **Implemented** | Predefined parameterized SQL repository; blocks dynamic query injection |
| **Data Integrity & Immutability** | **Implemented** | `data/source/` untouched; no records dropped; BigInt/NUMERIC exactness |

---

## 21. Future Improvements

1. **OCR Pre-Processing Pipeline**: Implement an optical preprocessing step (e.g., Tesseract or Google Cloud Vision) to clean scanned skew and noise before passing to multimodal LLMs.
2. **Automated Store File Watcher**: Replace polling intervals with OS-level file notifications (e.g. `chokidar` or `inotify`) for instantaneous outbox processing.
3. **Historical Account Status Context**: Implement effective-date history tables for customer accounts to automatically reconcile dated transactions against retroactively modified accounts.
4. **Vector Search for Catalog Matching**: Introduce vector embeddings to suggest existing catalog item codes when extracted supplier invoice item descriptions differ from POS catalog names.

---

## 22. Author & Assignment Information

- **Project**: Brightleaf Market — Multi-Store Retail Operations Platform
- **Assignment Scope**: Retail POS Data Ingestion, Reconciliation, Price Management, and AI Capabilities
- **Platform Architecture**: Monorepo with React 19 UI, Express 5 REST API, Background Worker, and PostgreSQL
- **AI Integration**: Google Gemini API (`gemini-3.5-flash-lite`, `v1beta`)
- **Evaluation Status**: Complete, fully tested, and ready for technical evaluation.
