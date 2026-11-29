import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { Pool } from "pg";
import { createApp } from "../src/app.ts";
import { parseEnvironment } from "../src/config/environment.ts";
import { createLogger } from "../src/utils/logger.ts";

const config = parseEnvironment({ NODE_ENV: "test", TEST_DATABASE_URL: "postgresql://localhost/brightleaf_test" });

async function withApi(query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }>, run: (url: string) => Promise<void>) {
  const client = { query, release: () => {} };
  const pool = { query, connect: async () => client } as unknown as Pick<Pool, "query">;
  const server: Server = createServer(createApp(config, pool, createLogger("error")));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Invoice API test server did not bind.");
  try { await run(`http://127.0.0.1:${address.port}`); }
  finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

test("invoice API lists records and reports a missing invoice with a clear 404", async () => {
  await withApi(async () => ({ rows: [] }), async (url) => {
    const list = await fetch(`${url}/api/ai/invoices`);
    const listBody = await list.json() as { success: boolean; data: unknown[] };
    assert.equal(list.status, 200);
    assert.equal(listBody.success, true);
    assert.deepEqual(listBody.data, []);
    const detail = await fetch(`${url}/api/ai/invoices/999999`);
    const detailBody = await detail.json() as { success: boolean; error: { code: string } };
    assert.equal(detail.status, 404);
    assert.equal(detailBody.error.code, "INVOICE_NOT_FOUND");
  });
});

test("invoice extraction API explains when the server key is not configured", async () => {
  await withApi(async () => ({ rows: [] }), async (url) => {
    const response = await fetch(`${url}/api/ai/invoices/1/extract`, { method: "POST" });
    const body = await response.json() as { success: boolean; error: { code: string; message: string } };
    assert.equal(response.status, 503);
    assert.equal(body.error.code, "GEMINI_NOT_CONFIGURED");
    assert.match(body.error.message, /GEMINI_API_KEY/);
  });
});

test("invoice rejection endpoint handles missing invoice safely", async () => {
  await withApi(async () => ({ rows: [] }), async (url) => {
    const response = await fetch(`${url}/api/ai/invoices/99999/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Duplicate or invalid pricing" }),
    });
    const body = await response.json() as { success: boolean; error: { code: string } };
    assert.equal(response.status, 404);
    assert.equal(body.error.code, "INVOICE_NOT_FOUND");
  });
});
