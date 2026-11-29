import type { ReconciliationFilter, ReconciliationRepository } from "./reconciliation.repository.ts";

type RecordRow = Record<string, unknown>;
type ReconciliationStatus = "MATCHED" | "MISMATCH" | "NEEDS_REVIEW" | "NOT_AVAILABLE";

function text(value: unknown): string | null { return value === null || value === undefined ? null : String(value); }
function count(value: unknown): number { return Number(value ?? 0); }

/** Convert a PostgreSQL decimal string to integer cents. No floating-point arithmetic is used. */
function cents(value: string | null): bigint | null {
  if (value === null) return null;
  const match = /^(-?)(\d+)(?:\.(\d{1,}))?$/.exec(value);
  if (!match) throw new Error("Database returned a malformed monetary amount.");
  const fraction = (match[3] ?? "").padEnd(3, "0");
  if (fraction.length > 2 && fraction[2] !== "0") throw new Error("Database returned an amount with unsupported precision.");
  const amount = BigInt(match[2]!) * 100n + BigInt((fraction.slice(0, 2) || "00"));
  return match[1] ? -amount : amount;
}

function decimal(value: bigint | null): string | null {
  if (value === null) return null;
  const sign = value < 0n ? "-" : "";
  const absolute = value < 0n ? -value : value;
  return `${sign}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}

function add(...values: Array<string | null>): string | null {
  let total = 0n;
  for (const value of values) { const amount = cents(value); if (amount === null) return null; total += amount; }
  return decimal(total);
}

function subtract(left: string | null, right: string | null): string | null {
  const a = cents(left); const b = cents(right);
  return a === null || b === null ? null : decimal(a - b);
}

function comparison(label: string, calculated: string | null, reported: string | null, options: {
  incomplete?: boolean; review?: boolean; unavailableReason?: string;
} = {}) {
  if (calculated === null || reported === null) return {
    label, calculated, reported, difference: null, status: "NOT_AVAILABLE" as const,
    explanation: options.unavailableReason ?? "The source records do not contain both values needed for a fair comparison.",
  };
  if (options.incomplete) return {
    label, calculated, reported, difference: null, status: "NEEDS_REVIEW" as const,
    explanation: "Source coverage is incomplete, so a final difference cannot be confirmed.",
  };
  const difference = decimal(cents(calculated)! - cents(reported)!);
  const status: ReconciliationStatus = difference !== "0.00" ? "MISMATCH" : options.review ? "NEEDS_REVIEW" : "MATCHED";
  return {
    label, calculated, reported, difference, status,
    explanation: options.review ? "The values are compared, but related source records still need review." :
      status === "MATCHED" ? "The available values match." : "The calculated value differs from the hub report.",
  };
}

function overallStatus(statuses: ReconciliationStatus[]): ReconciliationStatus {
  if (statuses.includes("MISMATCH")) return "MISMATCH";
  if (statuses.includes("NEEDS_REVIEW")) return "NEEDS_REVIEW";
  if (statuses.every((status) => status === "NOT_AVAILABLE")) return "NOT_AVAILABLE";
  if (statuses.includes("NOT_AVAILABLE")) return "NEEDS_REVIEW";
  return "MATCHED";
}

function rowsFor(rows: RecordRow[], storeId: string, key: string, value: string) {
  return rows.filter((row) => String(row.storeId) === storeId && String(row[key]) === value);
}

export class ReconciliationService {
  private readonly repository: ReconciliationRepository;
  constructor(repository: ReconciliationRepository) { this.repository = repository; }

  async get(filter: ReconciliationFilter) {
    const source = await this.repository.load(filter);
    const dailyRows = source.daily as RecordRow[];
    const shifts = source.shifts as RecordRow[];
    const result = dailyRows.map((row) => {
      const storeId = String(row.storeId);
      const storeName = String(row.storeName);
      const tlogCount = count(row.tlogFileCount);
      const shiftFileCount = count(row.shiftFileCount);
      const eodFileCount = count(row.eodFileCount);
      const eodReportCount = count(row.eodReportCount);
      const transactionCount = text(row.transactionCount);
      const eodTransactionCount = text(row.eodTransactionCount);
      const coverageIncomplete = tlogCount === 0 || transactionCount === null || eodTransactionCount === null || transactionCount !== eodTransactionCount;
      const sourceConflict = count(row.transactionConflictCount) > 0 || count(row.eodConflictCount) > 0;
      const reviewCount = count(row.reviewCount);
      const sourceReview = count(row.tlogReviewFileCount) + count(row.shiftReviewFileCount) + count(row.eodReviewFileCount) + count(row.rejectedFileCount);
      const review = reviewCount > 0 || sourceReview > 0 || sourceConflict || count(row.eodReportCount) > 1;
      const tlogAvailable = tlogCount > 0 && transactionCount !== null;
      const eodAvailable = eodReportCount === 1 && row.eodNetSales !== null;
      const tlogNet = tlogAvailable ? text(row.netSales) : null;
      const tlogTax = tlogAvailable ? text(row.taxTotal) : null;
      const tlogLoads = tlogAvailable ? text(row.giftCardLoadTotal) : null;
      const tlogGrand = tlogAvailable ? text(row.grandTotal) : null;
      const eodNet = eodAvailable ? text(row.eodNetSales) : null;
      const eodTax = eodAvailable ? text(row.eodTaxTotal) : null;
      const eodLoads = eodAvailable ? text(row.eodGiftCardLoadTotal) : null;
      const eodGrand = eodAvailable ? text(row.eodGrandTotal) : null;

      const dailyComparisons = [
        comparison("Net sales", tlogNet, eodNet, { incomplete: coverageIncomplete && tlogAvailable && eodAvailable, review, unavailableReason: !tlogAvailable ? "No persisted TLOG transaction totals are available for this store and date." : undefined }),
        comparison("Tax", tlogTax, eodTax, { incomplete: coverageIncomplete && tlogAvailable && eodAvailable, review, unavailableReason: !tlogAvailable ? "No persisted TLOG tax totals are available for this store and date." : undefined }),
        comparison("Gift card loads", tlogLoads, eodLoads, { incomplete: coverageIncomplete && tlogAvailable && eodAvailable, review, unavailableReason: !tlogAvailable ? "No persisted TLOG gift-card load totals are available for this store and date." : undefined }),
        comparison("Grand total", tlogGrand, eodGrand, { incomplete: coverageIncomplete && tlogAvailable && eodAvailable, review, unavailableReason: !tlogAvailable ? "No persisted TLOG grand total is available for this store and date." : undefined }),
        comparison("Transaction count", transactionCount, eodTransactionCount, { incomplete: coverageIncomplete && tlogAvailable && eodAvailable, review, unavailableReason: !tlogAvailable ? "No persisted TLOG transaction count is available for this store and date." : undefined }),
      ];

      const storeShifts = shifts.filter((shift) => String(shift.storeId) === storeId);
      const cash = storeShifts.map((shift) => {
        const shiftNo = String(shift.shiftNo);
        const tenderRows = rowsFor(source.tlogTenders as RecordRow[], storeId, "shiftNo", shiftNo);
        const cashTender = text(tenderRows.find((item) => item.tenderType === "CASH")?.amount) ?? (tlogAvailable && !coverageIncomplete ? "0.00" : null);
        const drop = rowsFor(source.tlogDrops as RecordRow[], storeId, "shiftNo", shiftNo)[0];
        const cashDrops = drop ? text(drop.amount) ?? "0.00" : tlogAvailable ? "0.00" : null;
        const ambiguousShift = shift.observationState === "CONFLICTING_PAYLOAD";
        const opening = ambiguousShift ? null : text(shift.openingFloat);
        const countedCash = ambiguousShift ? null : text(shift.countedCash);
        const expected = subtract(add(opening, cashTender), cashDrops);
        const cashDifference = comparison("Counted cash minus expected cash", countedCash, expected, {
          incomplete: coverageIncomplete && expected !== null && countedCash !== null,
          review: review || shift.observationState !== "FIRST_SEEN",
          unavailableReason: !tlogAvailable ? "TLOG cash tender and completed cash-drop details are not available for this date." : undefined,
        });
        return {
          shiftNo, reportId: String(shift.reportId), openingFloat: opening,
          cashTenders: cashTender, completedCashDrops: cashDrops, expectedCash: expected,
          countedCash, difference: cashDifference.difference, status: cashDifference.status,
          explanation: cashDifference.explanation, observationState: shift.observationState,
          sourceReference: shift.sourceReference, fileName: shift.fileName,
        };
      });

      const tlogTenderRows = source.tlogTenders as RecordRow[];
      const shiftTenderRows = source.shiftTenders as RecordRow[];
      const shiftEodReview = count(row.eodConflictCount) > 0 || count(row.shiftReviewFileCount) > 0 || count(row.eodReviewFileCount) > 0 || storeShifts.some((shift) => shift.observationState !== "FIRST_SEEN");
      const shiftEodComparisons = tenderComparison(storeId, tlogTenderRows, shiftTenderRows, source.eodTenders as RecordRow[],
        source.shifts as RecordRow[], shiftFileCount, eodReportCount, shiftEodReview, shiftFileCount === 0 || eodReportCount !== 1);
      const tlogShiftComparisons = storeShifts.flatMap((shift) => {
        const shiftNo = String(shift.shiftNo);
        const tlog = rowsFor(tlogTenderRows, storeId, "shiftNo", shiftNo);
        const reported = rowsFor(shiftTenderRows, storeId, "shiftNo", shiftNo);
        const codes = [...new Set([...tlog, ...reported].map((entry) => String(entry.tenderType)))].sort();
        const tenderComparisons = codes.map((code) => comparison(`Shift ${shiftNo} ${code} tender`,
          text(tlog.find((entry) => entry.tenderType === code)?.amount),
          shift.observationState === "CONFLICTING_PAYLOAD" ? null : text(reported.find((entry) => entry.tenderType === code)?.amount),
          { incomplete: coverageIncomplete && tlog.length > 0, review: review || shift.observationState !== "FIRST_SEEN",
            unavailableReason: tlog.length === 0 ? "TLOG tender details are not available for this shift." : undefined }));
        return [
          ...tenderComparisons,
          { ...comparison("Sales", null, null), explanation: "SHIFT does not report a sales total that can be compared with TLOG." },
          { ...comparison("Tax", null, null), explanation: "SHIFT does not report a tax total that can be compared with TLOG." },
          { ...comparison("Transaction count", null, null), explanation: "SHIFT does not report a transaction count that can be compared with TLOG." },
        ];
      });

      const departmentComparisons = keyedComparisons(storeId, "departmentCode", "Department", source.tlogDepartments as RecordRow[], source.eodDepartments as RecordRow[], coverageIncomplete, review, "amount", "amount");
      const taxComparisons = keyedComparisons(storeId, "taxGroupCode", "Tax group", source.tlogTaxes as RecordRow[], source.eodTaxes as RecordRow[], coverageIncomplete, review, "taxAmount", "taxAmount");
      const status = overallStatus([...dailyComparisons.map((item) => item.status), ...cash.map((item) => item.status), ...shiftEodComparisons.map((item) => item.status), ...tlogShiftComparisons.map((item) => item.status)]);
      const missingData: string[] = [];
      if (!tlogAvailable) missingData.push("TLOG transaction data is not available for this store and business date.");
      else if (coverageIncomplete) missingData.push(`TLOG has ${transactionCount} eligible transactions, while the EOD report lists ${eodTransactionCount ?? "no count"}. Coverage is incomplete; no final transaction variance is shown.`);
      if (shiftFileCount === 0) missingData.push("No SHIFT report is recorded for this store and business date.");
      if (eodReportCount === 0) missingData.push("No EOD report is recorded for this store and business date.");
      if (eodReportCount > 1) missingData.push("More than one EOD report is recorded. A single report was not selected for comparison.");
      if (sourceConflict) missingData.push("Conflicting transaction or EOD payloads are present; affected results require review.");

      return {
        storeId, storeName, businessDate: filter.businessDate, status,
        sourceCoverage: {
          tlogFileCount: tlogCount, tlogReadCount: count(row.tlogReadCount), tlogReviewFileCount: count(row.tlogReviewFileCount),
          shiftFileCount, eodFileCount, shiftReviewFileCount: count(row.shiftReviewFileCount), eodReviewFileCount: count(row.eodReviewFileCount),
          rejectedFileCount: count(row.rejectedFileCount),
          tlogFiles: row.tlogFiles ?? [], eodFiles: row.eodFiles ?? [],
          tlogTransactionCount: transactionCount, eodTransactionCount,
          incomplete: coverageIncomplete, transactionReviewCount: count(row.reviewCount),
          identicalReplayCount: count(row.replayCount), conflictingTransactionCount: count(row.transactionConflictCount),
          conflictingEodCount: count(row.eodConflictCount), identicalEodReplayCount: count(row.eodReplayCount),
        },
        tlog: tlogAvailable ? { netSales: tlogNet, taxTotal: tlogTax, giftCardLoadTotal: tlogLoads, grandTotal: tlogGrand, tenderTotal: text(row.tenderTotal), transactionCount } : null,
        eod: eodAvailable ? { netSales: eodNet, taxTotal: eodTax, giftCardLoadTotal: eodLoads, grandTotal: eodGrand, transactionCount: eodTransactionCount, sourceFiles: row.eodFiles ?? [] } : null,
        comparisons: dailyComparisons,
        tlogVsShift: { comparisons: tlogShiftComparisons, shifts: storeShifts.map((shift) => ({ shiftNo: shift.shiftNo, fileName: shift.fileName, sourceReference: shift.sourceReference, observationState: shift.observationState })) },
        shiftVsEod: { tenderComparisons: shiftEodComparisons, unavailable: [
          { label: "Sales", status: "NOT_AVAILABLE", explanation: "SHIFT summaries do not contain sales totals." },
          { label: "Tax", status: "NOT_AVAILABLE", explanation: "SHIFT summaries do not contain tax totals." },
          { label: "Department totals", status: "NOT_AVAILABLE", explanation: "SHIFT summaries do not contain department totals." },
          { label: "Tax-group totals", status: "NOT_AVAILABLE", explanation: "SHIFT summaries do not contain tax-group totals." },
          { label: "Transaction count", status: "NOT_AVAILABLE", explanation: "SHIFT summaries do not contain a transaction count." },
        ] },
        cashReconciliation: cash,
        departmentComparisons, taxComparisons,
        reviewCount: count(row.reviewCount),
        needsReview: (source.reviews as RecordRow[]).filter((item) => String(item.storeId) === storeId),
        missingData,
      };
    });

    const allStatuses = result.map((item) => item.status);
    return { businessDate: filter.businessDate, selectedStore: filter.storeId ?? "all", status: overallStatus(allStatuses), stores: result };
  }
}

function tenderComparison(storeId: string, _tlog: RecordRow[], shift: RecordRow[], eod: RecordRow[], shiftRows: RecordRow[], shiftCount: number, eodCount: number, review: boolean, incomplete: boolean) {
  const shiftValues = shift.filter((row) => String(row.storeId) === storeId);
  const eodValues = eod.filter((row) => String(row.storeId) === storeId);
  const codes = [...new Set([...shiftValues, ...eodValues].map((row) => String(row.tenderType)))].sort();
  return codes.map((code) => {
    const shiftedRows = shiftValues.filter((row) => row.tenderType === code);
    const shiftConflict = shiftRows.some((row) => String(row.storeId) === storeId && row.observationState === "CONFLICTING_PAYLOAD");
    const shiftTotal = shiftConflict ? null : shiftedRows.length ? sumAmounts(shiftedRows.map((row) => text(row.amount))) : null;
    const eodTotal = eodCount === 1 ? text(eodValues.find((row) => row.tenderType === code)?.amount) : null;
    const result = comparison(`${code} tender`, shiftTotal, eodTotal, {
      incomplete: incomplete && shiftTotal !== null && eodTotal !== null,
      review: review || shiftRows.some((row) => String(row.storeId) === storeId && row.observationState !== "FIRST_SEEN"),
      unavailableReason: eodCount !== 1 ? "A single EOD report is not available for this date." : shiftCount === 0 ? "SHIFT tender totals are not available for this date." : undefined,
    });
    return { ...result, tenderType: code };
  });
}

function sumAmounts(values: Array<string | null>): string | null {
  let total = 0n;
  for (const value of values) { const amount = cents(value); if (amount === null) return null; total += amount; }
  return decimal(total);
}

function keyedComparisons(storeId: string, key: string, label: string, calculatedRows: RecordRow[], reportedRows: RecordRow[], incomplete: boolean, review: boolean, calculatedValue: string, reportedValue: string) {
  const calculated = calculatedRows.filter((row) => String(row.storeId) === storeId);
  const reported = reportedRows.filter((row) => String(row.storeId) === storeId);
  const keys = [...new Set([...calculated, ...reported].map((row) => String(row[key])))].sort();
  return keys.map((code) => comparison(`${label} ${code}`,
    text(calculated.find((row) => row[key] === code)?.[calculatedValue]),
    text(reported.find((row) => row[key] === code)?.[reportedValue]),
    { incomplete, review, unavailableReason: calculated.length === 0 ? `No TLOG ${label.toLowerCase()} totals are available.` : undefined }));
}
