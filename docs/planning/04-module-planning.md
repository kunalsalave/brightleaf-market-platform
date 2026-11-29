# Mandatory Module Planning

This plan includes only the five assignment modules. Responsibilities below describe intended behavior; they are not implemented features. The supplied exchange-format document is revision 2.1-r7 and some sections are summarized, so its gaps remain explicit.

## 1. Hub File Connector

**Purpose and business problem.** Bring store hub exports into the shared platform and submit supported price changes without replacing POS or modifying hub-owned outbox files. Make file arrivals, parse failures, duplicates and references visible.

**User interaction.** Head office sees available source files and their processing/completeness state. Pricing users initiate a change through the price module; the connector writes the exchange file. No direct store-team workflow is established.

**Frontend responsibilities.** Show file category, store/date, parse/processing outcome, duplicate/conflict status and source path. Provide drill-down to evidence. Do not let the user rename/delete outbox files.

**Backend responsibilities.** The worker is the proposed file-processing process. Detect complete files, ignore `.tmp` inputs, parse XML/JSON/CSV by supported version, preserve source bytes/path/hash, record each file and record occurrence, and report parse/reference errors. Produce inbox files through a temporary name followed by atomic rename. Avoid reprocessing the same artifact unintentionally while retaining true replays as separate source occurrences.

**Database responsibilities.** `source_artifact`, `artifact_processing_attempt`, master tables and `transaction_observation`/detail rows retain provenance, parse results and raw/resolved references. Source file identity must not be conflated with transaction sequence identity.

**Inputs and outputs.** Inputs: TLOG, SHIFT, EOD, PRICELIST, ACK/REJ, master CSVs and account CSV. Output: parsed evidence and status; for supported price changes, a complete inbox change file. The supplied inbox is empty, so no original requests can be reconstructed.

**Main workflow.** Observe outbox file → record/hash the source → parse into normalized observation and preserve raw source → resolve references without rejecting unknown IDs → flag duplicates/conflicts → expose status to API/UI. For outbound price changes, accept a user-prepared batch → validate against known contract → write `.tmp` → close and atomically rename → await hub ACK/REJ.

**Important edge cases.** Outbox must never be deleted, moved, renamed or locked by the platform. Hub ignores `.tmp`; atomic completion is required for inbox writes. Event `seq` is specified unique per store but duplicates exist: 101023–101026 repeat across batches 32/33. Reinspection found all supplied pairs identical, correcting an earlier 101026 conflict claim; future differing payloads need review. Unknown device R9 must remain raw and unresolved. No XML/JSON syntax failures were observed, but the spec describes E302 for malformed change XML. Late threshold, retries, conflict authority and full schema remain unresolved.

## 2. Business Dashboard

**Purpose and business problem.** Give head office a cross-store view of available operations without mistaking summary-only or missing periods for complete transaction history.

**User interaction.** Select a store/date range and inspect sales, tax, gift-card loads, tender mix, device/staff/department views and source completeness. Open a discrepancy or unknown-reference indicator to its evidence.

**Frontend responsibilities.** Provide filters, summary cards/tables and clear status labels for complete, partial, mismatch and unverified data. Use store names and device types from master data only when resolved.

**Backend responsibilities.** Query store/date data, derive documented totals, return source-reported summaries separately from transaction-derived numbers, and attach coverage/evidence status. Never count missing TLOG as zero.

**Database responsibilities.** Read `store`, `device`, `staff`, `transaction_observation` and normalized detail, `shift_report_observation`, `eod_report_observation`, plus reconciliation results. Use store/business-date indexes described in Phase 03.

**Inputs and outputs.** Inputs: imported source records and a user's store/date filters. Output: traceable summaries and their completeness/exception state. No targets or KPI definitions are specified by the assignment.

**Main workflow.** Select BL01 or BL02 and dates → API reads observations/summaries → calculates/loads reconciliations → returns values plus input coverage → UI makes gaps and exceptions visible.

**Important edge cases.** Summaries cover both stores for Oct 1–14, but TLOG covers BL01 only Oct 1–9; 19 store-days cannot be transaction-audited. Oct 9 BL01 has 119 distinct TLOG events vs EOD 205. Oct 4 EOD grand total is $10 high; Oct 6 net/grand are $6.49 high. Repeated sequences must remain visible; the supplied 101023–101026 pairs were identical on reinspection. Device R9 is not classifiable using the master. No dashboard target, alert severity or missing-feed threshold is defined.

## 3. Reconciliation

**Purpose and business problem.** Compare transaction-derived activity and cash with hub-reported SHIFT/EOD totals and preserve discrepancies for investigation.

**User interaction.** A finance/operations user chooses store/date/shift, reviews calculated components and reported components, opens variance details and source evidence, and sees when a result cannot be verified.

**Frontend responsibilities.** Show source vs calculated values side by side, coverage status, formula components and variance. Avoid changing either reported or calculated inputs to force a match.

**Backend responsibilities.** Apply documented net sales, tax, gift-load, tender and cash rules using exact decimal arithmetic. De-duplicate for a comparison only by an explicit documented policy; retain all observations and surface conflicts. Store calculation/rule version and exact file inputs.

**Database responsibilities.** `transaction_observation` and detail tables hold transaction facts; `shift_report_observation`/`eod_report_observation` and child totals hold source summaries; `reconciliation_run`, `reconciliation_input`, `reconciliation_variance` and `cash_reconciliation` retain repeatable comparisons.

**Inputs and outputs.** Inputs: TLOG, SHIFT/EOD observations, rates and the specified calculation rules. Output: reported/calculated values, input coverage, variance records and status. Formula: expected cash = opening float + net cash tenders − completed (`OK`) cash drops. Proposed recorded cash difference = counted − expected; sign convention is a design choice, not defined by the specification.

**Main workflow.** Choose source scope → check coverage and duplicate/reference state → calculate totals → compare to hub summaries → record every metric/result and input file → show difference and evidence.

**Important edge cases.** Refunds have negative amounts; void lines are excluded; cancelled sales excluded; gift loads are nontaxable and included separately in grand total; `GIFT` tender is not a load. Tax is rounded half-up per transaction/tax group, not once over the entire day. Three unique cash drops are CANCELLED and excluded. Missing source data is not zero. No variance tolerance, correction workflow or late-day reopening rule is supplied.

## 4. Price List Management

**Purpose and business problem.** Let pricing users review store item snapshots, prepare supported changes and see exact hub outcomes without claiming a rejected item was applied.

**User interaction.** Select a store/snapshot, edit or add/deactivate an item within the hub contract, submit a batch, and review ACK/REJ at both file and item level.

**Frontend responsibilities.** Display item code + variant, description, department, price, tax group, unit/containers and active status from a snapshot. Validate known bounds before submission; show pending, applied, partial and rejected results with error text.

**Backend responsibilities.** Validate store/item fields and supported actions, generate a valid request artifact, send it through the connector's safe inbox write path, then associate incoming ACK/REJ and subsequent snapshots. Do not invent an effective time or infer changed catalog state from a partial ACK alone.

**Database responsibilities.** `price_list_snapshot`, `catalog_department`, `catalog_tax_group`, `catalog_item`, `price_change_batch` and `price_change_item` preserve catalog snapshots, the batch and per-item responses.

**Inputs and outputs.** Inputs: store catalog snapshot and a user-prepared change. Output: outbound change file, hub ACK/REJ evidence, per-item results and later snapshot comparisons.

**Main workflow.** Choose store → prepare item actions → validate → write completed file atomically to INBOX → hub polls/reads → hub writes ACK or REJ to OUTBOX → connector records result → user reviews per-item statuses.

**Important edge cases.** Item key uses code + variant; `000` means base. Price > 0 and <= 999.99 with two decimals; description max 24 chars. E312 missing variant and E315 long description are observed item rejections. E410 rejects account maintenance as a whole file. A PARTIAL batch has both APPLIED and REJECTED rows. The same change ID appears for both stores, so uniqueness scope needs confirmation. No inbox source request, prior catalog snapshots or effective-date policy is present.

## 5. AI Features

**Purpose and business problem.** Assist with invoice field extraction and answer natural-language business questions using source-grounded evidence, reducing manual document lookup while keeping uncertain decisions with a person.

**User interaction.** A user reviews extracted invoice candidates against the source, confirms or corrects fields, and asks a question. The response shows evidence and any data-coverage limitation.

**Frontend responsibilities.** Present source document alongside candidate fields and line items; show arithmetic/quality warnings; let a human reviewer verify/correct values; display answer evidence and distinguish observed, calculated and unknown values. An auth/role system is not specified in this assignment.

**Backend responsibilities.** Preserve extraction attempts, source references and candidate values; perform line and total arithmetic deterministically; optionally call the selected AI provider from the server; ground answers in database evidence; retain citations/results if policy allows. A model must not post an invoice, create a credit or change prices automatically.

**Database responsibilities.** Use `supplier`, `invoice`, `invoice_extraction`, `invoice_extracted_line`, `invoice_review`, `invoice_header_review`, `invoice_line_review`, `assistant_query` and `assistant_evidence` from Phase 03. Keep candidate and human-verified values separately; all monetary columns remain decimal.

**Inputs and outputs.** Inputs: PDF/image invoice files, a human's review values and natural-language questions. Outputs: extracted draft fields/lines, arithmetic flags, verified record versions and evidence-backed answer text. The exact AI provider, confidence cutoff and query-retention policy are open.

**Main workflow.** Associate a source invoice → extract candidate header/lines with page/line locators → check arithmetic → flag missing/ambiguous fields → human verifies/corrects → retain review. For Q&A: interpret request → query deterministic records/calculations → assemble cited evidence and completeness state → optionally use AI to phrase the response → show answer and evidence.

**Important edge cases.** Cascade CBC-55190's displayed components are $10 below its printed total. Greenline's handwritten “3 rec'd” against four AA Battery cases is a possible receiving issue, not a credit instruction. Sunrise is a raster PDF; Greenline/Valley are scans and were manually inspected without OCR. Invoices show no tax line; do not infer zero tax. Some invoices lack product codes. For BA-0006, current suspended status does not prove status on the Oct 7 charge date. Questions on missing TLOG dates/stores must disclose incomplete evidence. No model, provider, accuracy threshold, confidence threshold or auto-posting behavior is specified.
