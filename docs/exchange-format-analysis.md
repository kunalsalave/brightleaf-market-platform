# Exchange format analysis

## Source and evidence

The complete available `data/source/spec/exchange-format.md` was read. It identifies itself as revision **2.1-r7** and as a partner excerpt with some sections summarized. The observed outbox contains 150 files (123 XML, 27 JSON): 60 TLOG, 56 SHIFT, 28 EOD, 3 ACK, 1 REJ and 2 PRICELIST. All XML and JSON parse; all TLOG `recordCount` values match direct child event counts. No inbox request files are present; `inbox/` is empty.

## Spec-described exchange contract

These are specification statements, not new implementation decisions:

- The hub writes `outbox/`; the integrated application reads it. Outbox files must not be deleted, moved, renamed or locked. The hub polls `inbox/` every 30 seconds, ignores `.tmp`, and the sender writes a temporary file then atomically renames it when complete. After processing, the hub moves accepted/processed input into `inbox/processed/` and emits a result to outbox.
- TLOG examples use store and batch sequence in filenames (`TLOG_<store>_<batchSeq>.xml/json`). Hub produces batches about every two hours/open and at close. `batchSeq` increments per hub output; batch records may repeat after outage recovery. Event `seq` is unique per store. Summary filenames encode store, business date and shift where applicable; transaction `businessDate` is authoritative rather than file date/time.
- TLOG v2 XML represents SALE, REFUND, NO_SALE and CASH_DROP, with COMPLETED/CANCELLED status. Transactions include sequence, device, staff, shift, start/end and optional original sequence for refunds. Line amount is quantity × unit price rounded half-up; void lines are excluded. Refund lines/amounts are negative. Gift card loads are nontaxable. Tax is recorded by tax group and transaction. Tenders include CASH, CARD, MOBILE, GIFT and ACCOUNT; split tender is supported and refunds have negative tender amounts.
- TLOG v3 JSON appears for SHIFT and EOD summaries in the sample set, with schemas `shift/3.0` and `endofday/3.0`, ISO timestamps with offsets, integer minor-unit money and three-character department strings. The observed JSON summary names/shapes differ from XML; `accountCharges` may be omitted when absent.
- SHIFT includes reported tender/gift-card/drop totals and cash opening float/counted cash. EOD includes departments, taxes, account charges and totals. PRICELIST XML carries tax groups, departments and store item records. Item key is code plus variant; `000` is the base variant. Containers/unit can be used for deposits.
- Change files are v2 XML with changeId, storeId, created and item actions (update/add/deactivate). Whole-file failures include store mismatch E301, malformed XML E302, and prohibited account/staff/device/department maintenance E410. Item failures include missing variant E312, long description E315, nonexistent department E320, missing tax group E321, update/deactivate of nonexistent item E330/E331, and adding an existing item E330 (confirm precise code/action mapping in full partner contract). Price must be greater than 0 and at most 999.99 with two decimals. Item-level failures can yield PARTIAL; overall and per-item APPLIED/REJECTED outcomes are retained. Whole-file rejection applies no item changes. Repeated changeId can yield `ALREADY_APPLIED`.

## Observed file patterns and notable variations

- TLOG filenames `TLOG_BL01_000001.xml` through `...000060.xml`; header batch sequence is contiguous 1–60. All TLOG is BL01.
- SHIFT/EOD filenames cover BL01 and BL02 for each date Oct 1–14, 2026.
- ACK/REJ names encode store/change ID. Both stores have ACK for `CHG-20261008-0001`; BL01 also has `CHG-20261008-0002`, and the rejection is `CHG-20261009-0001`.
- PRICELIST exports are store-specific and both dated Oct 14, 2026 22:00:05. Each has 88 items, 14 departments and tax groups T0/T1/T2. No duplicate item keys appear within either list.
- JSON summary optionality is observed: some files omit `accountCharges` when there are none. This is a real shape variation; consumers must follow the actual schema/contract instead of assuming the property always exists.
- Four TLOG sequence IDs repeat in batches 32/33. An earlier Phase 02 analysis reported different payloads for 101026; direct reinspection during transaction implementation found matching payloads for all four repeated pairs. Keep physical occurrences auditable and treat any future differing payload as a conflict, not as an ordinary file replay.
- No XML/JSON syntax failures were found. The dataset does not demonstrate malformed-file recovery behavior.

## ACK/REJ findings

`ACK_BL01_CHG-20261008-0001` and `ACK_BL02_CHG-20261008-0001` report APPLIED, each for two item variants of item 200000001025. `ACK_BL01_CHG-20261008-0002` is PARTIAL: item 200000001056 is rejected E312 because variant is required; 085612000303 is rejected E315 for description exceeding 24 characters; 200000002084 is applied. `REJ_BL01_CHG-20261009-0001` is whole-file E410 because account maintenance is not accepted through this channel. The inbox is empty, so the originating request payloads and requested values cannot be verified against results.

## Data completeness and protocol gaps

No TLOG exists for BL02 or BL01 dates Oct 10–14 despite full SHIFT/EOD coverage. This is a dataset coverage gap, not a file parser issue. Three late-write candidates are detailed in `data-audit.md`; 18 batch headers precede embedded transaction end times. The spec permits outage recovery but defines no numeric late threshold.

Although the excerpt gives useful operational rules and examples, it does not provide complete formal XSD/JSON schemas in the available text. Summarized sections leave gaps around allowed enum values, all optionality/cardinality, timestamp timezone for XML v2, `changeId` uniqueness scope, retry/backoff and malformed/partial-file recovery. The same changeId appears for two stores; uniqueness scope cannot be inferred. No inbox examples exist. These are documented limitations; do not invent requirements or infer unobserved behavior.
