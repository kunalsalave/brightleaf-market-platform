# Data persistence requirements analysis

## Scope and constraint

This is a conceptual analysis only. No database, schema, migrations or connection code are created. PostgreSQL is a future platform choice from Phase 01, not an instruction to implement it here. The available dataset supports likely data concepts, but a summarized revision 2.1-r7 excerpt cannot settle every key, nullability or retention constraint.

## Observed source data classes

The source set has stores, devices, staff and business account CSV masters; event-level transaction logs; shift and end-of-day summaries; price catalog snapshots; item-level ACK/REJ outcomes; and supplier invoices. The sources should remain immutable and attributable by path, filename and content. A normalized projection must retain the original payload/record references and ingestion provenance so results can be rederived.

## Candidate logical concepts (not a schema)

| Concept | Evidence / candidate attributes | Integrity concerns from observed data |
| --- | --- | --- |
| Store | `stores.csv`: store ID, name, address, timezone | Two IDs BL01/BL02. Scope of other IDs may be store-local. |
| Device | `devices.csv`: store, device ID, type | Six registered devices. Unknown R9 is referenced by two events; preserve unresolved raw reference. |
| Staff | `staff.csv`: store, staff ID and descriptive attributes | Six records; source references resolve in available TLOG. |
| Business account | `business_accounts.csv`: account ID/name, home store, credit limit, terms, status | Six rows. BA-0006 has a current SUSPENDED status but an earlier dated charge; history/effective date is absent. |
| Exchange artifact / event | Outbox file class, path, source timestamps, schema/version and parsed results | 150 outbox files; repeated event sequence IDs across different files, including one conflicting payload. File identity and event identity must remain distinct. |
| Retail transaction/event | Store, seq, type/status, device/staff/shift, business date, times, original refund reference | `seq` is unique per store per spec, but sample repeats four values. Direct XML reinspection found all repeated payload pairs identical; an earlier Phase 02 note reported sequence 101026 as conflicting. |
| Transaction line | Item/variant, description, department, quantity, unit price, amount, status/void | Two current-catalog missing keys appear historically; preserve original item descriptions. |
| Tax/tender/load | Per-transaction tax groups, tender type/amount, gift-card loads | Tax is transaction-rounded; gift-load differs from GIFT tender. Preserve signed refunds and split tender details. |
| Shift/EOD report | Store/date/shift, reported cash/tenders/departments/tax/totals | Summary coverage exceeds TLOG. EOD Oct 4 and Oct 6 disagree with detailed records in different ways. |
| Catalog snapshot/change outcome | Store, item code + variant, description/price/tax/dept/active; change ID/item result/errors | Snapshots dated Oct 14; historical sold items absent. ACK is partial at item level. Change ID scope unclear. |
| Invoice/extraction/review | Original document, supplier/invoice values, lines, extracted candidate, verified values | Six varied docs; scan/OCR confidence and human review need provenance. Cascade arithmetic and Greenline handwritten note need review. |

## Persistence and provenance requirements implied by evidence

- Keep source-reported values separate from calculated values. Never overwrite the source EOD totals to match TLOG.
- Store money with exact decimal semantics; do not use binary floating point. Preserve original quantity precision and signed amount.
- Preserve business date separately from event timestamp and retain source offset when available. XML v2 timestamps lack a defined explicit timezone in this excerpt; timezone conversion remains open.
- Keep event duplicate key, file identity and payload hash as separate evidence. Conflicting duplicate records need to coexist for audit rather than collide into one silently selected row.
- Retain optional-field presence where format semantics might distinguish omitted from zero; JSON `accountCharges` is omitted in some files.
- Capture raw unresolved references (R9, catalog-missing item keys) and resolution state; do not invent foreign key values.
- Maintain temporal provenance for price and account status if future behavior needs “as of transaction” answers. Current snapshots alone do not establish past state.
- For invoices, preserve image/PDF and extracted draft; separate manually verified values and corrections, including who/when if such workflow is later approved.

## Candidate keys and open questions

Observed store-scoped sequence uniqueness suggests `(storeId, seq)` as a candidate event identity, but actual duplicate conflicts show this cannot be an unconditional unique constraint over raw ingestion evidence. Price items use `(storeId, itemCode, variant)` for a snapshot. Business account IDs appear unique in the one supplied CSV; cross-system scope is unproven. Change IDs recur across stores, so store-scoped identity is plausible but not confirmed by the spec. Invoice number uniqueness may be supplier-scoped; only one invoice per supplier is present.

Before schema design, obtain the complete contract and determine archival/retention needs, uniqueness scope, correction workflow, account and price effective dates, timezone handling, and file retry semantics. This document proposes concepts and constraints to validate, not tables or DDL.
