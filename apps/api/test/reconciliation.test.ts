import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { Pool } from "pg";
import { createApp } from "../src/app.ts";
import { parseEnvironment } from "../src/config/environment.ts";
import { createLogger } from "../src/utils/logger.ts";

const config = parseEnvironment({ NODE_ENV: "test", TEST_DATABASE_URL: "postgresql://localhost/brightleaf_test" });

async function withApi(query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }>, run: (baseUrl: string) => Promise<void>) {
  const pool = { query } as unknown as Pick<Pool, "query">;
  const server: Server = createServer(createApp(config, pool, createLogger("error")));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test API failed to bind a TCP port.");
  try { await run(`http://127.0.0.1:${address.port}`); }
  finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

function fixture(sql: string, values?: unknown[]) {
  const date = values?.[1];
  if (sql.includes("WITH selected AS")) return [{
    storeId: "BL01", storeName: "BL01 Riverside", tlogFileCount: date === "2026-10-14" ? "0" : "1", tlogReadCount: "1", tlogReviewFileCount: "0", tlogFiles: date === "2026-10-14" ? [] : ["TLOG.xml"],
    shiftFileCount: "1", eodFileCount: "1", transactionCount: "1", reviewCount: "0", replayCount: "0", transactionConflictCount: "0",
    netSales: date === "2026-10-14" ? null : "0.10", taxTotal: date === "2026-10-14" ? null : "0.00", giftCardLoadTotal: date === "2026-10-14" ? null : "0.00", grandTotal: date === "2026-10-14" ? null : "0.10", tenderTotal: date === "2026-10-14" ? null : "0.10",
    eodReportCount: "1", eodConflictCount: "0", eodReplayCount: "0", eodTransactionCount: "1", eodNetSales: "0.10",
    eodTaxTotal: "0.00", eodGiftCardLoadTotal: "0.00", eodGrandTotal: "0.10", eodFiles: ["EOD.json"],
  }];
  if (sql.includes("SELECT r.shift_report_id")) return [{ reportId: "7", storeId: "BL01", storeName: "BL01 Riverside", shiftNo: "1", openingFloat: "0.10", countedCash: "0.26", observationState: "FIRST_SEEN", fileName: "SHIFT.xml", sourceReference: "inbox/SHIFT.xml" }];
  if (sql.includes("FROM transaction_observation o JOIN transaction_calculation") && sql.includes("transaction_tender")) return date === "2026-10-14" ? [] : [{ storeId: "BL01", shiftNo: "1", tenderType: "CASH", amount: "0.20", tenderRecords: "1" }];
  if (sql.includes("FROM shift_report_observation r JOIN shift_tender_total")) return [{ storeId: "BL01", shiftNo: "1", tenderType: "CASH", amount: "0.20", tenderRecords: "1" }];
  if (sql.includes("FROM eod_report_observation r JOIN eod_tender_total")) return [{ storeId: "BL01", tenderType: "CASH", amount: "0.20" }];
  if (sql.includes("FROM transaction_observation o JOIN cash_drop_detail")) return date === "2026-10-14" ? [] : [{ storeId: "BL01", shiftNo: "1", amount: "0.05", count: "1" }];
  return [];
}

test("reconciliation endpoint calculates the cash difference in exact cents and exposes source comparisons", async () => {
  const calls: Array<{ sql: string; values?: unknown[] }> = [];
  await withApi(async (sql, values) => { calls.push({ sql, values }); return { rows: fixture(sql, values) }; }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/reconciliation?storeId=BL01&businessDate=2026-10-05`);
    const body = await response.json() as { success: boolean; data: { status: string; stores: Array<{ cashReconciliation: Array<{ expectedCash: string; difference: string; status: string }>; tlogVsShift: { comparisons: Array<{ label: string; status: string }> }; comparisons: Array<{ label: string; difference: string | null }> }> } };
    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.status, "MISMATCH");
    assert.equal(body.data.stores[0]?.cashReconciliation[0]?.expectedCash, "0.25");
    assert.equal(body.data.stores[0]?.cashReconciliation[0]?.difference, "0.01");
    assert.equal(body.data.stores[0]?.cashReconciliation[0]?.status, "MISMATCH");
    assert.ok(body.data.stores[0]?.tlogVsShift.comparisons.some((item) => item.status === "MATCHED"));
    assert.equal(body.data.stores[0]?.comparisons.find((item) => item.label === "Net sales")?.difference, "0.00");
    assert.equal(calls.length, 11);
    assert.ok(calls.every((call) => call.values?.[0] === "BL01" && call.values?.[1] === "2026-10-05"));
    assert.ok(calls.every((call) => /^\s*(WITH|SELECT)/i.test(call.sql)));
    assert.ok(calls.some((call) => call.sql.includes("cash_drop_detail") && call.sql.includes("IDENTICAL_REPLAY")));
    assert.ok(body.data.stores[0]?.tlogVsShift.comparisons.some((item) => item.label === "Sales" && item.status === "NOT_AVAILABLE"));
  });
});

test("missing TLOG data remains unavailable instead of becoming a zero-value comparison", async () => {
  await withApi(async (sql, values) => ({ rows: fixture(sql, values) }), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/reconciliation?storeId=BL01&businessDate=2026-10-14`);
    const body = await response.json() as { data: { stores: Array<{ comparisons: Array<{ label: string; status: string; difference: string | null }>; cashReconciliation: Array<{ expectedCash: string | null; status: string }> }> } };
    const store = body.data.stores[0]!;
    const netSales = store.comparisons.find((item) => item.label === "Net sales")!;
    assert.equal(netSales.status, "NOT_AVAILABLE");
    assert.equal(netSales.difference, null);
    assert.equal(store.cashReconciliation[0]?.expectedCash, null);
    assert.equal(store.cashReconciliation[0]?.status, "NOT_AVAILABLE");
  });
});

test("reconciliation validates store and calendar date before querying", async () => {
  let queryCount = 0;
  await withApi(async () => { queryCount += 1; return { rows: [] }; }, async (baseUrl) => {
    assert.equal((await fetch(`${baseUrl}/api/reconciliation?businessDate=2026-02-31`)).status, 400);
    assert.equal((await fetch(`${baseUrl}/api/reconciliation?businessDate=2026-10-14&storeId=BL03`)).status, 400);
    assert.equal(queryCount, 0);
  });
});
