# Invoice and natural-language analysis requirements

## Source evidence and confidence

Six supplier invoices were inspected: four PDFs and two scanned image files. Three PDFs have readable text content; Sunrise Bakery is a rasterized PDF. Greenline is a skewed scan with a handwritten receiving note, and Valley Fresh is a low-contrast photograph. No OCR engine was used; raster values below were manually read, so they require human verification. The source documents contain invoice data, not labeled examples or model evaluation data. No AI integration is implemented by this analysis.

## Invoice observations

| Supplier / invoice | Store / terms | Amount and arithmetic | Items and caveats |
| --- | --- | --- | --- |
| Cascade Beverage Co. CBC-55190, 2026-10-06 | Old Town; due Nov 5; Net 30; PO OT-2291 | 10 lines subtotal $309.60; container deposit shown as 240 × $0.10 = $24.00; printed total $343.60. Line subtotal + deposit is $333.60, a $10.00 discrepancy. | Product codes present. Mixed cases and pack units; verify supplier total before posting. |
| Harbor Coffee Roasters HCR-24117, 2026-10-02 | Riverside; due Nov 1; Net 30; PO BL-PO-1182 | Subtotal $734.00 + delivery $9.50 = total $743.50. | Six lines, no product codes printed. Pack/case quantities vary (including 6/CS and 1000/CS). |
| Pacific Snack Distributors PSD-883201, 2026-10-03 | Riverside; due Oct 17; Net 14 | Subtotal $434.80 + delivery $4.95 − promo allowance $12.00 = $427.75. | 12 lines; product codes present. |
| Sunrise Bakery Wholesale SBW-1029, 2026-10-10 | Riverside; due same date; COD | Subtotal and total $232.70. Raster PDF manually inspected. | Nine lines, no product codes. Several abbreviated descriptions; case/each packs differ. |
| Greenline Household Supply GHS-30418, 2026-10-09 | Old Town; due Nov 8; Net 30; PO OT-2302 | Printed subtotal/total $381.00. | Nine lines, codes present. AA Batteries line prints 4 cases × $25.20 = $100.80; handwritten “3 rec’d” implies a possible one-case ($25.20) receiving shortage, subject to verification. |
| Valley Fresh Dairy VFD-7741, 2026-10-07 | Riverside; due Oct 21; Net 14 | Printed total $279.30; visual transcription of 8 lines. | No product codes. Low-contrast image, quantity/case abbreviations; verify transcription. |

All six invoices have no visible tax line/amount; this does not establish tax-exempt treatment. Supplier master data is not supplied. Some invoice descriptions have no matchable product code. No normalization or product mapping should be guessed from description alone.

## Deterministic extraction and review requirements

For a future invoice workflow, preserve source document and page/line provenance. Capture supplier, invoice number/date/due date, store/ship-to, terms, PO, currency if present, line description/code, quantity, UOM/pack, unit cost, line extension, allowances/fees/deposits, tax and printed totals. Retain raw text alongside normalized candidate fields. Check multiplication and document arithmetic deterministically, but do not “correct” printed totals silently. Present conflicts and low-confidence text for human review. A handwritten receipt count is a receiving observation, not automatically an invoice adjustment or credit.

Observed arithmetic checks: Cascade's displayed components do not reach its printed total by $10; Harbor and Pacific component arithmetic agrees; Greenline's displayed rows sum to $381; Sunrise and Valley transcription totals are visually consistent with their printed totals but raster quality limits independent machine verification. Exact invoice currency is not explicitly printed in the observed samples; dollar notation is used in this document for the displayed `$` amounts, not a newly inferred currency guarantee.

## Natural-language questions grounded in supplied data

The account CSV has six accounts and can support direct attribute lookup. For example, BA-0006 Harbor View Architects is BL01 with a $400 limit, Net 30 and current status SUSPENDED. Historical transaction questions must include dates and data coverage: a $58.20 BA-0006 charge occurs on Oct 7, but no status history proves whether it was eligible at that time. Questions about Oct 9 sales need a warning that TLOG is short versus EOD, and questions about BL02 transaction detail or Oct 10–14 transaction detail cannot be answered from TLOG.

Answers should cite their underlying file/record, distinguish printed/recorded values from calculated values, show reconciliation differences, and avoid filling gaps with plausible values. The assignment/spec does not define an AI confidence threshold, language model, evidence citation format, approval workflow, or invoice posting behavior. These are explicit limitations and decisions for a later phase; no autonomous action should be inferred here.
