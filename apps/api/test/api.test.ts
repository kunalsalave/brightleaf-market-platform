import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { Pool } from "pg";
import { createApp } from "../src/app.ts";
import { parseEnvironment } from "../src/config/environment.ts";
import { apiVersion, applicationName } from "../src/constants/application.ts";
import { errorHandler } from "../src/middlewares/error-handler.ts";
import { createLogger } from "../src/utils/logger.ts";
import { ConnectorRepository } from "../src/modules/connector/connector.repository.ts";
import type { Request, Response } from "express";

const config = parseEnvironment({ NODE_ENV: "test", TEST_DATABASE_URL: "postgresql://localhost/brightleaf_test" });

async function withApi(query: (sql: string) => Promise<unknown>, run: (baseUrl: string) => Promise<void>): Promise<void> {
  const pool = { query: (sql: string) => query(sql) } as unknown as Pick<Pool, "query">;
  const server: Server = createServer(createApp(config, pool, createLogger("error")));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test API failed to bind a TCP port.");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test("health endpoint reports API and database state with a timestamp", async () => {
  await withApi(async () => ({ rows: [{ result: 1 }] }), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`);
    const body = await response.json() as { success: boolean; data: { apiStatus: string; databaseConnectivity: string; serverTimestamp: string } };
    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.apiStatus, "ok");
    assert.equal(body.data.databaseConnectivity, "connected");
    assert.ok(Number.isFinite(Date.parse(body.data.serverTimestamp)));
  });
});

test("health endpoint reports unavailable database using 503 and a safe response", async () => {
  await withApi(async () => { throw Object.assign(new Error("password must not be returned"), { code: "ECONNREFUSED" }); }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`);
    const body = await response.text();
    assert.equal(response.status, 503);
    assert.match(body, /DATABASE_UNAVAILABLE/);
    assert.doesNotMatch(body, /password must not be returned/);
  });
});

test("version endpoint returns the application name and API version", async () => {
  await withApi(async () => ({ rows: [] }), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/version`);
    const body = await response.json() as { success: boolean; data: { applicationName: string; apiVersion: string } };
    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.deepEqual(body.data, { applicationName, apiVersion });
  });
});

test("Connector files endpoint returns a paginated data envelope", async () => {
  await withApi(async () => ({ rows: [] }), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/connector/files?limit=10&offset=0`);
    const body = await response.json() as { success: boolean; data: { files: unknown[]; pagination: { total: number; limit: number; offset: number } } };
    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.deepEqual(body.data.files, []);
    assert.deepEqual(body.data.pagination, { total: 0, limit: 10, offset: 0 });
  });
});

test("Connector queries include only store-hub file categories, not supplier invoices", async () => {
  const statements: string[] = [];
  const repository = new ConnectorRepository({
    query: async (sql: string) => { statements.push(sql); return { rows: [] }; },
  } as unknown as Pick<Pool, "query">);

  await repository.list({ limit: 10, offset: 0 });
  await repository.findById("1");

  assert.equal(statements.length, 4);
  assert.ok(statements.every((sql) => sql.includes("a.category = ANY(")));
  assert.ok(statements.every((sql) => !sql.includes("NOT LIKE 'MASTER_%'")));
});

test("Connector files endpoint rejects unsupported status filters", async () => {
  await withApi(async () => ({ rows: [] }), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/connector/files?status=APPLIED`);
    assert.equal(response.status, 400);
    assert.equal((await response.json() as { error: { code: string } }).error.code, "INVALID_REQUEST");
  });
});

test("transaction calculation endpoint returns persisted decimal results and validation issues", async () => {
  await withApi(async (sql) => {
    if (sql.includes("FROM transaction_observation o")) return { rows: [{
      observationId: "42", storeId: "BL01", sourceSequence: "100005", eventType: "SALE", eventStatus: "COMPLETED",
      duplicateStatus: "FIRST_SEEN", calculationId: "9", calculationVersion: "tlog-rules-v1", calculationStatus: "CALCULATED",
      includedInSales: true, netSales: "9.00", taxTotal: "0.86", giftCardLoadTotal: "0.00", grandTotal: "9.86",
      tenderTotal: "9.86", tenderDifference: "0.00", calculatedAt: "2026-11-26T10:00:00.000Z",
    }] };
    if (sql.includes("transaction_tax_calculation")) return { rows: [{ taxGroupCode: "T2", taxableBase: "9.00", taxRate: "0.095000", calculatedTax: "0.86", reportedTaxableAmount: "9.00", reportedTaxAmount: "0.86", taxDifference: "0.00" }] };
    if (sql.includes("transaction_calculation_issue")) return { rows: [] };
    if (sql.includes("transaction_import_issue")) return { rows: [] };
    return { rows: [] };
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/transactions/42/calculation`);
    const body = await response.json() as { success: boolean; data: { calculation: { netSales: string; grandTotal: string }; taxGroups: Array<{ calculatedTax: string }> } };
    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.calculation.netSales, "9.00");
    assert.equal(body.data.calculation.grandTotal, "9.86");
    assert.equal(body.data.taxGroups[0]?.calculatedTax, "0.86");
  });
});

test("transaction calculation endpoint validates IDs and reports unknown observations", async () => {
  await withApi(async (sql) => sql.includes("FROM transaction_observation o") ? { rows: [] } : { rows: [] }, async (baseUrl) => {
    const invalid = await fetch(`${baseUrl}/api/transactions/not-an-id/calculation`);
    assert.equal(invalid.status, 400);
    const missing = await fetch(`${baseUrl}/api/transactions/42/calculation`);
    assert.equal(missing.status, 404);
    assert.equal((await missing.json() as { error: { code: string } }).error.code, "TRANSACTION_NOT_FOUND");
  });
});

test("SHIFT and EOD list endpoints apply store and business-date filters", async () => {
  await withApi(async (sql) => {
    if (sql.includes("count(*)::text total FROM shift_report_observation")) return { rows: [{ total: "1" }] };
    if (sql.includes("FROM shift_report_observation r")) return { rows: [{ reportId: "7", storeId: "BL01", businessDate: "2026-10-10", shiftNo: "1" }] };
    if (sql.includes("count(*)::text total FROM eod_report_observation")) return { rows: [{ total: "1" }] };
    if (sql.includes("FROM eod_report_observation r")) return { rows: [{ reportId: "8", storeId: "BL01", businessDate: "2026-10-10", grandTotal: "3232.88" }] };
    return { rows: [] };
  }, async (baseUrl) => {
    const shift = await fetch(`${baseUrl}/api/connector/shifts?storeId=BL01&businessDate=2026-10-10`);
    const shiftBody = await shift.json() as { success: boolean; data: { reports: Array<{ shiftNo: string }>; pagination: { total: number } } };
    assert.equal(shift.status, 200);
    assert.equal(shiftBody.data.reports[0]?.shiftNo, "1");
    assert.equal(shiftBody.data.pagination.total, 1);
    const eod = await fetch(`${baseUrl}/api/connector/eod?storeId=BL01&businessDate=2026-10-10`);
    const eodBody = await eod.json() as { success: boolean; data: { reports: Array<{ grandTotal: string }> } };
    assert.equal(eod.status, 200);
    assert.equal(eodBody.data.reports[0]?.grandTotal, "3232.88");
  });
});

test("summary detail endpoints return child rows and validate identifiers and dates", async () => {
  await withApi(async (sql) => {
    if (sql.includes("FROM shift_report_observation r")) return { rows: [{ reportId: "7", sourcePayload: { storeId: "BL01" }, accountChargesPresent: false }] };
    if (sql.includes("FROM eod_report_observation r")) return { rows: [{ reportId: "8", sourcePayload: { store: "BL01" } }] };
    if (sql.includes("shift_tender_total")) return { rows: [{ method: "cash", amount: "346.18" }] };
    if (sql.includes("shift_account_charge")) return { rows: [] };
    if (sql.includes("eod_department_total")) return { rows: [{ code: "010", amount: "417.60" }] };
    if (sql.includes("eod_tax_total")) return { rows: [{ code: "T2", amount: "113.59" }] };
    if (sql.includes("eod_tender_total")) return { rows: [{ method: "cash", amount: "629.75" }] };
    if (sql.includes("eod_account_charge")) return { rows: [] };
    return { rows: [] };
  }, async (baseUrl) => {
    const shift = await fetch(`${baseUrl}/api/connector/shifts/7`);
    const shiftBody = await shift.json() as { success: boolean; data: { payments: Array<{ amount: string }>; sourcePayload: unknown } };
    assert.equal(shift.status, 200);
    assert.equal(shiftBody.data.payments[0]?.amount, "346.18");
    const eod = await fetch(`${baseUrl}/api/connector/eod/8`);
    const eodBody = await eod.json() as { success: boolean; data: { departments: Array<{ code: string }>; taxes: Array<{ code: string }> } };
    assert.equal(eod.status, 200);
    assert.equal(eodBody.data.departments[0]?.code, "010");
    assert.equal(eodBody.data.taxes[0]?.code, "T2");
    assert.equal((await fetch(`${baseUrl}/api/connector/eod/not-an-id`)).status, 400);
    assert.equal((await fetch(`${baseUrl}/api/connector/shifts?businessDate=2026-02-31`)).status, 400);
  });
});

test("API query validation and not-found middleware return consistent errors", async () => {
  await withApi(async () => ({ rows: [] }), async (baseUrl) => {
    const invalid = await fetch(`${baseUrl}/api/version?unsupported=true`);
    assert.equal(invalid.status, 400);
    assert.deepEqual((await invalid.json() as { error: { code: string } }).error.code, "INVALID_REQUEST");
    const missing = await fetch(`${baseUrl}/api/unknown`);
    assert.equal(missing.status, 404);
    assert.equal((await missing.json() as { error: { code: string } }).error.code, "ROUTE_NOT_FOUND");
  });
});

test("CORS middleware allows configured origins and denies unconfigured origins", async () => {
  await withApi(async () => ({ rows: [] }), async (baseUrl) => {
    const allowed = await fetch(`${baseUrl}/api/version`, { headers: { Origin: "http://localhost:5173" } });
    assert.equal(allowed.headers.get("access-control-allow-origin"), "http://localhost:5173");
    const denied = await fetch(`${baseUrl}/api/version`, { headers: { Origin: "https://not-allowed.example" } });
    assert.equal(denied.status, 403);
  });
});

test("central error handler does not expose unexpected error messages", () => {
  let result: unknown;
  let statusCode = 0;
  const response = {
    headersSent: false,
    status(code: number) { statusCode = code; return this; },
    json(body: unknown) { result = body; return this; },
  } as unknown as Response;
  const request = { method: "GET", path: "/api/private" } as Request;
  errorHandler(createLogger("error"))(new Error("private-password-value"), request, response, () => undefined);
  assert.equal(statusCode, 500);
  assert.doesNotMatch(JSON.stringify(result), /private-password-value/);
});
