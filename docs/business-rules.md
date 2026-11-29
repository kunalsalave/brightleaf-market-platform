# Business rules and observed calculations

## Evidence labels

- **Spec rule** means stated in the available revision 2.1-r7 exchange-format excerpt.
- **Observed** means directly present in inspected source records.
- **Derived** means recomputed from records using the stated rule.
- **Open** means the source/spec excerpt does not define a complete answer. The excerpt says some sections are summarized.

## Sales, refunds, voids and non-sale events

**Spec rule:** Use transaction event type and status. Completed SALE lines contribute to sales; CANCELLED sales are not completed sales. REFUND lines/amounts are negative and retain their original transaction reference where supplied. Lines marked VOID are excluded. CASH_DROP and NO_SALE are operational events, not retail sales. Net sales are before tax. Deposit and bag-fee lines are ordinary sale lines when present; gift-card load is separately accounted for and nontaxable.

**Observed:** Among distinct TLOG `(store, seq)` keys: 1,807 SALE/COMPLETED, 12 REFUND/COMPLETED, 10 SALE/CANCELLED, 29 CASH_DROP and 14 NO_SALE. There are 78 voided lines with $222.93 combined line value excluded. Twelve completed refunds have -$46.87 in refund item lines. Eighteen gift card load records total $1,100 in the available TLOG. Data coverage is limited to BL01 Oct 1–9.

**Derived treatment:** Sum nonvoid signed line amounts for completed sale/refund events; retain signed refund amounts. Do not count cancelled-sale rows, cash drops or no-sale events as net sales. A `GIFT` tender settles a purchase and is distinct from a gift-card load.

## Amounts and rounding

**Spec rule:** A line amount is quantity multiplied by unit price and rounded half-up to cents. Tax is grouped by transaction and tax group and rounded half-up. T0 is 0%, T1 8%, T2 9.5% in supplied price lists. Gift-card loads are not taxable. Totals distinguish net, tax, loads and total; tenders may be split and refund tender amounts are negative.

**Observed validation:** Every TLOG line amount equals rounded quantity × unit price. Tax group totals match the listed rates and transaction-level half-up rounding with zero mismatches. Completed transactions' recorded total and tenders balance. Example: TLOG sequence 100005 has T2 base $9.00; $0.855 rounds half-up to $0.86. Use exact decimal arithmetic. Applying a tax rate once to a day-level aggregated base can differ from summing transaction-rounded taxes; compare the actual transaction-rounded result.

**Open:** The excerpt does not fully specify tax-inclusive prices, discount allocation, treatment of any absent line amount, or every precision limit beyond quantity up to three decimals. No tax lines occur on the six scanned supplier invoices; invoice tax treatment must not be inferred from POS tax rules.

## Grand total and reconciliation

**Spec rule:** Gift card loads are separated from merchandise net sales and included in transaction/day total. Tender totals are available for comparison. **Derived formula used for audit:** grand total = net sales + tax + gift-card loads. Compare this to tender sum and preserve discrepancies rather than forcing balance.

**Observed:** EOD Oct 4 `Totals.grandTotal` is $3,109.59 while source-derived grand total and that EOD's own tender components total $3,099.59 (a $10 inconsistency). On Oct 6 EOD net and grand are each $6.49 above TLOG-derived values while tenders match. Oct 9 TLOG coverage is incomplete relative to EOD (86 fewer events; $1,187.01 lower grand). Other available BL01 days match after event sequence deduplication. Detailed values are in `data-audit.md`.

## Shift cash

**Spec rule:** Shift summary includes opening float and counted cash; cash drops report amount and status. Compare expected with counted cash. For this dataset, the validated calculation is opening float + net cash tenders − cash drops whose status is `OK`; CANCELLED drops are not completed cash removals. Preserve source components and computed expected/count difference. The excerpt does not name a variance-sign convention or tolerance.

**Observed:** Available shift cash reconciles after deduplicating repeated TLOG sequences and counting only `OK` drops. Raw duplicate Oct 5 records falsely produce a $140.29 first-shift difference; de-duplicated expected/count cash is $359.42 for each. Do not rely on un-deduplicated transaction batches.

## Price and account handling

**Spec rule:** Price-list key is item code + variant; `000` denotes base variant. The change acknowledgment can be item-level partial: only APPLIED items are confirmed applied; REJECTED items preserve error code/message. Whole-file REJ means no changes applied. E410 prohibits maintenance of accounts, staff, devices and departments through the price-change channel.

**Observed:** The two ACKs for change ID `CHG-20261008-0001` report APPLIED at both stores for item 200000001025 variants 000/001. The Oct 14 list prices are $4.45/$5.15 at both stores; BL01 transactions show prior $4.25/$4.95 through Oct 7 and new prices Oct 8–9. BL02 transaction confirmation is unavailable. A second BL01 ACK is PARTIAL (one item applied, two rejected). E410 rejects an account-maintenance file. The TLOG charge against suspended BA-0006 needs status-effective-date context before business disposition.

## Duplicate, timing and completeness rules

**Spec rule:** `seq` is unique per store. BatchSeq increments each output, but a batch may repeat after outage recovery. Transaction businessDate is authoritative. Sender temp-file + atomic rename and hub polling/processed behavior are described.

**Observed:** Four sequence values repeat across two batches. Direct inspection of the actual source XML for this implementation found identical payloads for all four pairs (101023–101026); an earlier Phase 02 note said 101026 differed, but that conflict was not reproduced. Preserve each physical occurrence and do not deduplicate by amount. Future differing payloads for the same store/sequence remain conflicts for review. `TLOG_BL01_000035.xml` is created 9h22m after its latest event; other late candidates and header/event overlaps are in the audit. The spec has no late threshold. Summary coverage with missing transactions is incomplete, not zero activity.

## Implemented transaction calculations

The derived calculation implementation stores a versioned result separately from source observations. It uses signed integer minor units (`BigInt`) for money and rounds half-up to cents. Completed SALE and REFUND observations may contribute; cancelled, non-sale, exact replay, and conflicting observations are excluded. VOID lines are excluded. Gift-card loads are reported separately and excluded from net sales and taxable bases; a GIFT tender remains an ordinary tender for balance checking. Department 50/51 lines remain eligible sale lines. Tax is computed per transaction and tax group at observed rates T0=0%, T1=8%, and T2=9.5%. Unknown groups and incomplete inputs are surfaced for review rather than guessed. Reported values and computed values are retained separately.

The development dataset run produced 1,799 calculated results, 20 needing review, 10 cancelled exclusions, 43 non-sale exclusions, and 4 identical-replay exclusions; no actual conflicting payloads were present. Totals for included observations were net sales $21,620.95, tax $1,361.08, gift-card loads $1,100.00, and grand total $24,082.03. Tender total matched at $24,082.03. These are observed implementation results, not general expected totals.

## Reference interpretation

Master CSVs define stores, devices and staff. All event stores and staff resolve. Device R9 appears in two events but has no master row. Current price lists lack two historically sold item keys. These relationships are unresolved references to report, not values to guess or rewrite. BA-0006 is suspended in the current account snapshot but has a dated charge; without effective-date history, no definitive retroactive eligibility rule can be applied.

## Persisted SHIFT/EOD source reports (Phase 11)

SHIFT and EOD values are persisted as hub-reported observations, separately from TLOG transaction records and derived transaction calculations. Their source payloads, file digests and source-artifact references are retained. Monetary values use exact PostgreSQL `NUMERIC`; missing optional fields remain null rather than being treated as zero. EOD department, tax and tender rows and SHIFT/EOD account-charge rows retain their source ordinals so repeated entry types are not collapsed.

The summary cash-drop counts and amounts are report-level aggregates. They do not represent additional TLOG `cash_drop_detail` rows and must not be added to the transaction-level drop total without a defined reconciliation rule. This phase calculates no expected cash, sales variance, or reconciliation result. When a business-account reference is not in the currently loaded master, its raw ID and amount remain stored, the resolved account reference remains null, and the source artifact is marked for review. The verified local import had 43 unresolved account-charge rows for SHIFT and 43 for EOD; this reflects missing account master data and is not evidence that the charges are invalid.
