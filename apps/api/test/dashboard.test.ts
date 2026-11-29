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

test("dashboard endpoint returns database metrics, import status, review disclosure and source coverage", async () => {
  const calls: Array<{ sql: string; values?: unknown[] }> = [];
  await withApi(async (sql, values) => {
    calls.push({ sql, values });
    if (sql.includes("store_values")) return { rows: [
      { storeId: "BL01", storeName: "Riverside Market", tlogFileCount: "1", readableTlogFileCount: "1", reviewTlogFileCount: "0", reviewTransactionCount: "2", netSales: "120.45", transactionCount: "4", cashCollected: "75.00", salesSource: "TRANSACTION_CALCULATED", dataStatus: "NEEDS_REVIEW", isTotal: false },
      { storeId: "ALL", storeName: "All selected stores", tlogFileCount: "1", readableTlogFileCount: "1", reviewTlogFileCount: "0", reviewTransactionCount: "2", netSales: "120.45", transactionCount: "4", cashCollected: "75.00", salesSource: "TRANSACTION_CALCULATED", dataStatus: "NEEDS_REVIEW", isTotal: true },
    ] };
    if (sql.includes("successfullyProcessed")) return { rows: [{ successfullyProcessed: "43", needsReview: "17", repeatedFiles: "0", rejectedFiles: "0", deferredFiles: "6" }] };
    if (sql.includes("missing_tlog")) return { rows: [
      { id: "MISSING_TLOG", code: "MISSING_TLOG", storeId: "BL02", storeName: "Old Town", count: "1", detail: "No transaction file is recorded for this store and business date, although an end-of-day report exists.", nextStep: "Check the Store Data files for this date.", sourceReferences: ["EOD_BL02_20261014.json"] },
      { id: "DEFERRED_HUB_FILES", code: "DEFERRED_HUB_FILES", storeId: "BL01", storeName: "Riverside Market", count: "2", detail: "2 ACK, REJ, or PRICELIST files are deferred.", nextStep: "Open Store Data to review the recorded file status.", sourceReferences: ["ACK_BL01_CHG-20261008-0001.xml"] },
    ] };
    return { rows: [] };
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/dashboard?storeId=BL01&businessDate=2026-10-14`);
    const body = await response.json() as { success: boolean; data: { summary: { netSales: string; totalTransactions: number; cashCollected: string; needsReviewTransactions: number }; stores: Array<{ storeId: string }>; dataImportStatus: { deferredFiles: number }; needsAttention: Array<{ id: string; sourceReferences: string[] }> } };
    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.summary.netSales, "120.45");
    assert.equal(body.data.summary.totalTransactions, 4);
    assert.equal(body.data.summary.cashCollected, "75.00");
    assert.equal(body.data.summary.needsReviewTransactions, 2);
    assert.equal(body.data.stores[0]?.storeId, "BL01");
    assert.equal(body.data.dataImportStatus.deferredFiles, 6);
    assert.equal(body.data.needsAttention[0]?.sourceReferences[0], "EOD_BL02_20261014.json");
    assert.ok(body.data.needsAttention.some((item) => item.id === "DEFERRED_HUB_FILES:BL01"));
    assert.equal(calls.length, 3);
    assert.ok(calls.every((call) => call.values?.includes("BL01")));
  });
});

test("dashboard validates store and business date filters", async () => {
  let queryCount = 0;
  await withApi(async () => { queryCount += 1; return { rows: [] }; }, async (baseUrl) => {
    assert.equal((await fetch(`${baseUrl}/api/dashboard?businessDate=2026-02-31`)).status, 400);
    assert.equal((await fetch(`${baseUrl}/api/dashboard?businessDate=2026-10-14&storeId=BL03`)).status, 400);
    assert.equal((await fetch(`${baseUrl}/api/dashboard`)).status, 400);
    assert.equal(queryCount, 0);
  });
});
