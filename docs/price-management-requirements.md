# Price management analysis

## Observed catalog shape

Two store PRICELIST exports exist: BL01 and BL02, both created 2026-10-14 22:00:05. Each has 88 unique `(itemCode, variant)` keys, 14 departments and tax groups T0/T1/T2. Fields observed include code, variant, description, department, price, tax group, minimum age, unit, containers and active state. Variants observed are `000` (base) and `001`. T0/T1/T2 rates are 0%, 8% and 9.5%. Both stores' exports show item 200000001025 variant 000 at $4.45 and 001 at $5.15.

## ACK/REJ evidence

- BL01 and BL02 each have an APPLIED ACK for `CHG-20261008-0001`, containing two APPLIED variants for item 200000001025.
- BL01 TLOG shows the corresponding variants at $4.25/$4.95 through Oct 7 and $4.45/$5.15 on Oct 8–9. This corroborates the BL01 change outcome and effective observed prices. BL02 has no TLOG to independently verify its change.
- `CHG-20261008-0002` is PARTIAL: 200000001056 rejected E312 (variant required; base variant should be `000`), 085612000303 rejected E315 (description longer than 24 characters), and 200000002084 applied.
- `REJ_BL01_CHG-20261009-0001` is whole-file E410 for account maintenance through the hub channel. No item changes were applied.
- The Oct 14 lists include item 200000002084 variant 000 at $2.25, consistent with it being present in the resulting catalog, although no prior list or submitted request is available to establish its change history.

## Specification rules and implications

The revision 2.1-r7 excerpt describes update/add/deactivate item actions; item identity is code + variant, and `000` means the base variant. Price is >$0 and <=$999.99 to exactly two decimal places. Descriptions are limited to 24 characters; missing variant, unknown department, unknown tax group and invalid add/update/deactivate state produce per-item errors. Store mismatch and malformed XML reject a whole file. Account, staff, device and department maintenance is not accepted through this channel (E410). Preserve file-level result and every item outcome: a PARTIAL result must not be shown as all-success. A repeated changeId may report ALREADY_APPLIED.

ACKs are authoritative evidence of requested change outcomes; a current price export is a snapshot, not effective-dated history. Retain raw request, ACK/REJ and subsequent snapshots to establish provenance. In this dataset, the empty inbox means exact request content, requested price, sender timestamp and item action cannot be checked.

## Catalog/data-quality findings

Available TLOG contains 79 lines for item `200000001513/000` (Hot Apple Cider 12oz) and 54 lines for `200000001506/000` (Pumpkin Spice Latte), but neither key occurs in either Oct 14 PRICELIST. These may be discontinued/seasonal historical items; the data do not prove an error. Mark as absent from current snapshot rather than rewrite transaction history.

There is no earlier PRICELIST snapshot, no inbox request, no effective-date field observed in the catalog and no full formal schema in the summarized spec. Therefore complete price history, the exact update-effective time, and the BL02 sales impact cannot be reconstructed. Do not infer these values.

## Open policy questions

The excerpt does not fully define approval/authorization, future effective dates, simultaneous edits, retries beyond ALREADY_APPLIED, or operational treatment of a partial file. These remain open questions for the full hub contract and production rollout.

## Phase 15 implementation notes

Each observed PRICELIST XML is imported as an immutable catalog snapshot tied to its `source_artifact`. The importer maps observed `TaxGroups/TaxGroup`, `Departments/Department`, and `Items/Item` elements and stores source decimal strings in PostgreSQL `NUMERIC` columns. The source `exported` timestamp is kept as text because revision 2.1-r7 does not settle its timezone; `imported_at` is an observation timestamp and is not an effective date.

Price changes are one-item `update` drafts. The UI/API use supported ChangeFile fields only: `changeId`, `storeId`, `created`, and item `action`, `code`, `variant`, and `price`. Reason is omitted because the exchange format does not define it. The API writes to configurable `BRIGHTLEAF_INBOX_DIR` (default `data/runtime/inbox`), never `data/source`. It stages a temporary file and publishes without overwriting an existing path. A generated file results in `SUBMITTED`, never `APPLIED`.

ACK/REJ processing uses the observed root identifiers `storeId` and `changeId`, ACK `result` and per-item `code`, `variant`, `action`, `result`, `errorCode`, `message`, or whole-file REJ `errorCode` and `message`. A matched response updates item and batch status. A historical ACK/REJ without a submitted request is retained as a response-only batch marked `NEEDS_REVIEW`; actual item outcomes and response payload remain available while request values remain null. Conflicting subsequent responses move the batch to review without replacing the first response evidence. Identical replays are idempotent.

The generated filename convention `CHANGE_<storeId>_<changeId>.xml` is an implementation choice because the available excerpt specifies the XML payload but not the inbound filename. The generated `created` value uses UTC formatted as `YYYY-MM-DD HH:mm:ss` because timezone semantics are unspecified. Confirm both conventions with the hub operator before production use. The current UI supports one-item `update` drafts; add/deactivate and multi-item authoring are not exposed.
