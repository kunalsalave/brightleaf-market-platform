# Brightleaf Market — Project Overview

## What Brightleaf Market is

Brightleaf Market is a planned multi-store retail operations platform for connecting store-level retail systems with head-office operations. The stores keep using their existing billing systems and local store hubs. The platform reads the hub's file exchange, presents consolidated operating information, compares transaction details with hub summaries, prepares item price changes, and helps staff review supplier invoices and ask evidence-based questions.

The repository currently contains the Phase 01 monorepo scaffold, the inspected assignment dataset and Phase 02/03 documentation. It does not yet contain the business application, API endpoints, database connection or background jobs.

## Problem the software addresses

Each store's billing system and hub produce separate files. Without a shared operations view, head-office users must inspect exports and summaries store by store. They need a reliable way to see what data arrived, compare sales with shift/day totals, investigate discrepancies, manage price-list changes through the hub's supported exchange, and review supplier documents without treating uncertain extraction as fact.

The platform is needed to make those workflows visible and repeatable while preserving the hub's source records. It should distinguish reported values from calculated values and make missing or conflicting source data visible instead of presenting an incomplete result as complete.

## Users

- **Head-office operations users** review activity and source-feed completeness across stores.
- **Finance/reconciliation users** compare transaction activity with shift and end-of-day reports and investigate differences.
- **Pricing users** prepare item price-list changes and review hub acknowledgements and rejections.
- **Invoice reviewers and business users** verify extracted invoice details and ask questions that are answered with traceable source evidence.
- **Store teams** continue using existing in-store billing systems and store hubs. The assignment does not establish a new store-facing POS workflow.

Specific job titles, permissions, authentication, approval roles and notification policies are not defined in the supplied requirements.

## Assignment scope: five mandatory modules

1. **Hub File Connector** — consume hub outbox files, preserve source evidence, parse supported formats, and prepare supported inbox changes/results.
2. **Business Dashboard** — give head office a store/date view of available retail and operational summaries, with coverage context.
3. **Reconciliation** — compare TLOG-derived transactions and cash with SHIFT/EOD hub-reported figures; retain differences and input provenance.
4. **Price List Management** — inspect store catalog snapshots, prepare item changes, and show file-level and item-level ACK/REJ results.
5. **AI Features** — assist with supplier invoice extraction and natural-language questions, retain evidence, and require human review where values are uncertain.

These are the only business modules in this plan. Their detailed responsibilities and boundaries are in [04-module-planning.md](04-module-planning.md).

## Known project context

The supplied dataset contains two stores, BL01 Riverside Market and BL02 Old Town. SHIFT/EOD summaries cover both stores for Oct 1–14, 2026, but transaction logs cover only BL01 Oct 1–9. Four TLOG sequence IDs repeat across two files, and one repeated sequence has conflicting content. The sample also contains an unknown device reference, item keys absent from the current price snapshot, summary discrepancies and invoices needing review. The application must expose those limits, not conceal them.

The available exchange specification is revision 2.1-r7 and says some sections are summarized. Exact late-file thresholds, several schema details, currency, timezone handling, change ID uniqueness scope, retry rules and some review policies remain unresolved. The Phase 02 and Phase 03 documents describe them in detail.

## Explicitly outside scope

- Replacing or changing the stores' existing POS/billing systems or hub software.
- General inventory control, purchase-order management, receiving, accounting/ledger posting, payment processing, HR or customer loyalty modules.
- Authentication/authorization design, user administration or approval policy; no such requirements were supplied.
- Automatic invoice posting, automatic credit/shortage creation, or silently correcting supplier totals.
- Guessing missing transaction records, historical prices/account statuses, currencies, timezone rules or exchange behavior.
- Adding business modules beyond the five listed above.

Database implementation and application features are future work. This planning set documents direction only; it creates no tables, migrations or application code.
