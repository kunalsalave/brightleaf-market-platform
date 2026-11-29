# Brightleaf Market Planning Documents

This folder is the developer-oriented guide to the target product, workflows, architecture, modules, data model and proposed build sequence. It supplements the detailed assignment analysis in `docs/`; it does not replace those source-of-truth documents.

## Read in this order

1. [01 — Project Overview](01-project-overview.md) — understand the problem, users, five modules and scope boundaries.
2. [02 — Business Workflow](02-business-workflow.md) — follow how the two stores, hubs and head office interact.
3. [03 — System Architecture](03-system-architecture.md) — understand application boundaries and planned communication.
4. [04 — Module Planning](04-module-planning.md) — review the responsibility and edges of each required module.
5. [05 — INBOX/OUTBOX Workflow](05-inbox-outbox-workflow.md) — learn the hub file exchange and safety rules.
6. [06 — Database Planning](06-database-planning.md) — read the entity groups and key relationships, then open the detailed Phase 03 schema and ERD.
7. [07 — Technology Decisions](07-technology-decisions.md) — distinguish current scaffold choices from requested or proposed future dependencies.
8. [08 — Development Roadmap](08-development-roadmap.md) — see completed phases and a proposed implementation order. The future phases listed there have not started.

## Source-of-truth documents

Before implementing a business rule, read the detailed evidence and decisions it depends on:

- [Business rules](../business-rules.md), [edge cases](../edge-cases.md), [dataset audit](../data-audit.md) and [exchange format analysis](../exchange-format-analysis.md) are authoritative for observed data and the available revision 2.1-r7 excerpt.
- [Dashboard](../dashboard-requirements.md), [reconciliation](../reconciliation-requirements.md), [price management](../price-management-requirements.md) and [AI/invoice requirements](../ai-requirements.md) document module-specific findings.
- [Phase 03 schema design](../database-schema-design.md), [ERD](../database-erd.md) and [architecture decisions](../architecture-decisions.md) are the database design source of truth. They are proposals only; no DB objects exist.
- [Phase 01 project setup audit](../project-setup-audit.md), [project structure](../PROJECT_STRUCTURE.md) and [technical decisions](../TECHNICAL_DECISIONS.md) describe the current scaffold.

## Status and caveats

The planning docs describe target behavior, not implemented capabilities. The existing frontend, API and worker are scaffolds. PostgreSQL is not connected. Ant Design, `pg`, Zod, a concrete decimal library and OpenAI API integration are not current dependencies; the technology doc labels their status. The supplied inbox is empty. The exchange specification is summarized, and the data is incomplete for transaction-level reconciliation across all stores/dates. See the source-of-truth docs before drawing conclusions beyond the supplied evidence.
