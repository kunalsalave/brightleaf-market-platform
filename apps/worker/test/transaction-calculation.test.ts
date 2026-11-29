import test from "node:test";
import assert from "node:assert/strict";
import { calculateTransaction, type TransactionCalculationInput, type TransactionCalculationResult } from "@brightleaf/shared";
import { TransactionCalculationService, type TransactionCalculationRepositoryPort, type TransactionCalculationUnitOfWork } from "../src/connector/transaction-calculation.service.ts";

function transaction(overrides: Partial<TransactionCalculationInput> = {}): TransactionCalculationInput {
  return {
    observationId: "1",
    rawStoreId: "BL01",
    sourceSeq: "100005",
    eventType: "SALE",
    eventStatus: "COMPLETED",
    duplicateStatus: "FIRST_SEEN",
    reportedNetAmount: "9.00",
    reportedTaxAmount: "0.86",
    reportedGiftCardLoadAmount: "0.00",
    reportedTotalAmount: "9.86",
    lines: [{ lineNo: 1, departmentCode: "11", quantity: "1.000", unitPrice: "9.00", lineAmount: "9.00", taxGroupCode: "T2", lineStatus: null }],
    taxes: [{ taxGroupCode: "T2", taxableAmount: "9.00", taxAmount: "0.86" }],
    tenders: [{ tenderNo: 1, tenderType: "CASH", amount: "9.86" }],
    giftCardLoads: [],
    sourceIssues: [],
    ...overrides,
  };
}

test("calculates completed sales from non-void lines and includes departments 50 and 51", () => {
  const result = calculateTransaction(transaction({
    lines: [
      { lineNo: 1, departmentCode: "11", quantity: "1.000", unitPrice: "9.00", lineAmount: "9.00", taxGroupCode: "T2", lineStatus: null },
      { lineNo: 2, departmentCode: "50", quantity: "1.000", unitPrice: "0.05", lineAmount: "0.05", taxGroupCode: "T0", lineStatus: null },
      { lineNo: 3, departmentCode: "51", quantity: "1.000", unitPrice: "0.25", lineAmount: "0.25", taxGroupCode: "T0", lineStatus: null },
      { lineNo: 4, departmentCode: "11", quantity: "1.000", unitPrice: "99.00", lineAmount: "99.00", taxGroupCode: "T2", lineStatus: "VOID" },
    ],
    taxes: [
      { taxGroupCode: "T2", taxableAmount: "9.00", taxAmount: "0.86" },
      { taxGroupCode: "T0", taxableAmount: "0.30", taxAmount: "0.00" },
    ],
    reportedNetAmount: "9.30",
    reportedTaxAmount: "0.86",
    reportedTotalAmount: "10.16",
    tenders: [{ tenderNo: 1, tenderType: "CASH", amount: "10.16" }],
  }));
  assert.equal(result.calculationStatus, "CALCULATED");
  assert.equal(result.netSales, "9.30");
  assert.equal(result.taxTotal, "0.86");
  assert.equal(result.grandTotal, "10.16");
  assert.equal(result.includedInSales, true);
});

test("calculates refunds as negative amounts and applies the transaction tax rate", () => {
  const result = calculateTransaction(transaction({
    eventType: "REFUND",
    reportedNetAmount: "-5.00",
    reportedTaxAmount: "-0.40",
    reportedTotalAmount: "-5.40",
    lines: [{ lineNo: 1, departmentCode: "11", quantity: "-1.000", unitPrice: "5.00", lineAmount: "-5.00", taxGroupCode: "T1", lineStatus: null }],
    taxes: [{ taxGroupCode: "T1", taxableAmount: "-5.00", taxAmount: "-0.40" }],
    tenders: [{ tenderNo: 1, tenderType: "CARD", amount: "-5.40" }],
  }));
  assert.equal(result.netSales, "-5.00");
  assert.equal(result.taxTotal, "-0.40");
  assert.equal(result.grandTotal, "-5.40");
  assert.equal(result.tenderDifference, "0.00");
});

test("excludes cancelled transactions and operational events", () => {
  assert.equal(calculateTransaction(transaction({ eventStatus: "CANCELLED" })).calculationStatus, "EXCLUDED_CANCELLED");
  assert.equal(calculateTransaction(transaction({ eventType: "NO_SALE" })).calculationStatus, "EXCLUDED_NON_SALE");
  assert.equal(calculateTransaction(transaction({ eventType: "CASH_DROP" })).includedInSales, false);
});

test("aggregates tax by transaction and group before half-up rounding", () => {
  const result = calculateTransaction(transaction({
    lines: [1, 2].map((lineNo) => ({ lineNo, departmentCode: "11", quantity: "1.000", unitPrice: "0.05", lineAmount: "0.05", taxGroupCode: "T2", lineStatus: null })),
    taxes: [{ taxGroupCode: "T2", taxableAmount: "0.10", taxAmount: "0.01" }],
    reportedNetAmount: "0.10",
    reportedTaxAmount: "0.01",
    reportedTotalAmount: "0.11",
    tenders: [{ tenderNo: 1, tenderType: "CARD", amount: "0.11" }],
  }));
  assert.equal(result.taxGroups[0]?.calculatedTax, "0.01");
  assert.equal(result.taxTotal, "0.01");
});

test("gift-card loads are separate from sales and a GIFT tender remains payment", () => {
  const result = calculateTransaction(transaction({
    lines: [{ lineNo: 1, departmentCode: "11", quantity: "1.000", unitPrice: "5.00", lineAmount: "5.00", taxGroupCode: "T0", lineStatus: null }],
    taxes: [{ taxGroupCode: "T0", taxableAmount: "5.00", taxAmount: "0.00" }],
    giftCardLoads: [{ loadNo: 1, amount: "10.00" }],
    reportedNetAmount: "5.00",
    reportedTaxAmount: "0.00",
    reportedGiftCardLoadAmount: "10.00",
    reportedTotalAmount: "15.00",
    tenders: [{ tenderNo: 1, tenderType: "GIFT", amount: "15.00" }],
  }));
  assert.equal(result.netSales, "5.00");
  assert.equal(result.taxTotal, "0.00");
  assert.equal(result.giftCardLoadTotal, "10.00");
  assert.equal(result.grandTotal, "15.00");
  assert.equal(result.tenderTotal, "15.00");
  assert.equal(result.calculationStatus, "CALCULATED");
});

test("treats a source-confirmed gift-card-only sale as zero net and zero tax", () => {
  const result = calculateTransaction(transaction({
    lines: [],
    taxes: [],
    giftCardLoads: [{ loadNo: 1, amount: "25.00" }],
    reportedNetAmount: "0.00",
    reportedTaxAmount: "0.00",
    reportedGiftCardLoadAmount: "25.00",
    reportedTotalAmount: "25.00",
    tenders: [{ tenderNo: 1, tenderType: "GIFT", amount: "25.00" }],
  }));
  assert.equal(result.calculationStatus, "CALCULATED");
  assert.equal(result.netSales, "0.00");
  assert.equal(result.taxTotal, "0.00");
  assert.equal(result.grandTotal, "25.00");
});

test("reports tender differences without changing reported values", () => {
  const result = calculateTransaction(transaction({ tenders: [{ tenderNo: 1, tenderType: "CASH", amount: "9.85" }] }));
  assert.equal(result.grandTotal, "9.86");
  assert.equal(result.tenderTotal, "9.85");
  assert.equal(result.tenderDifference, "0.01");
  assert.ok(result.issues.some((issue) => issue.code === "TENDER_TOTAL_MISMATCH"));
});

test("uses exact decimal arithmetic for line and half-cent rounding", () => {
  const result = calculateTransaction(transaction({
    lines: [{ lineNo: 1, departmentCode: "50", quantity: "0.005", unitPrice: "1.00", lineAmount: "0.01", taxGroupCode: "T0", lineStatus: null }],
    taxes: [{ taxGroupCode: "T0", taxableAmount: "0.01", taxAmount: "0.00" }],
    reportedNetAmount: "0.01",
    reportedTaxAmount: "0.00",
    reportedTotalAmount: "0.01",
    tenders: [{ tenderNo: 1, tenderType: "CASH", amount: "0.01" }],
  }));
  assert.equal(result.netSales, "0.01");
  assert.equal(result.calculationStatus, "CALCULATED");
});

test("does not guess unknown tax groups or calculate incomplete sales", () => {
  const unknown = calculateTransaction(transaction({ lines: [{ lineNo: 1, departmentCode: "11", quantity: "1.000", unitPrice: "2.00", lineAmount: "2.00", taxGroupCode: "T9", lineStatus: null }] }));
  assert.equal(unknown.netSales, "2.00");
  assert.equal(unknown.taxTotal, null);
  assert.equal(unknown.grandTotal, null);
  assert.ok(unknown.issues.some((issue) => issue.code === "UNKNOWN_TAX_GROUP"));
  const empty = calculateTransaction(transaction({ lines: [] }));
  assert.equal(empty.netSales, null);
  assert.equal(empty.calculationStatus, "NEEDS_REVIEW");
});

test("keeps repeated and conflicting observations out of calculated totals", () => {
  const replay = calculateTransaction(transaction({ duplicateStatus: "IDENTICAL_REPLAY" }));
  const conflict = calculateTransaction(transaction({ duplicateStatus: "CONFLICTING_PAYLOAD" }));
  assert.equal(replay.grandTotal, null);
  assert.equal(replay.calculationStatus, "EXCLUDED_IDENTICAL_REPLAY");
  assert.equal(conflict.grandTotal, null);
  assert.equal(conflict.calculationStatus, "EXCLUDED_CONFLICT");
});

test("recalculation upserts one stable calculation per observation and version", async () => {
  const saved = new Map<string, TransactionCalculationResult>();
  const input = [transaction()];
  const unitOfWork: TransactionCalculationUnitOfWork = {
    async loadTransactions() { return input; },
    async saveCalculations(version, results) { for (const result of results) saved.set(`${version}/${result.observationId}`, result); },
  };
  const repository: TransactionCalculationRepositoryPort = { async withTransaction(operation) { return operation(unitOfWork); } };
  const service = new TransactionCalculationService(repository);
  const first = await service.recalculateAll();
  const second = await service.recalculateAll();
  assert.equal(first.observations, 1);
  assert.equal(second.calculated, 1);
  assert.equal(saved.size, 1);
  assert.equal([...saved.values()][0]?.grandTotal, "9.86");
});

test("worker calculation saves only missing results and preserves existing calculations", async () => {
  const saved = new Map<string, TransactionCalculationResult>();
  const filters: Array<{ artifactIds?: string[]; missingVersion?: string } | undefined> = [];
  const input = [transaction()];
  const unitOfWork: TransactionCalculationUnitOfWork = {
    async loadTransactions(filter) {
      filters.push(filter);
      if (filter?.missingVersion && saved.has(`${filter.missingVersion}/1`)) return [];
      return input;
    },
    async saveCalculations(version, results, overwriteExisting = true) {
      for (const result of results) {
        const key = `${version}/${result.observationId}`;
        if (!overwriteExisting && saved.has(key)) continue;
        saved.set(key, result);
      }
    },
  };
  const repository: TransactionCalculationRepositoryPort = { async withTransaction(operation) { return operation(unitOfWork); } };
  const service = new TransactionCalculationService(repository);
  const first = await service.calculateUncalculatedForArtifacts(["11"]);
  const original = saved.get(`${first.calculationVersion}/1`);
  const replay = await service.calculateUncalculatedForArtifacts(["11"]);
  assert.equal(first.observations, 1);
  assert.equal(replay.observations, 0);
  assert.equal(saved.get(`${first.calculationVersion}/1`), original);
  assert.deepEqual(filters[0], { artifactIds: ["11"], missingVersion: first.calculationVersion });
});
