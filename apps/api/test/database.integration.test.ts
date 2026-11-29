import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { createDatabasePool, verifyDatabaseConnection } from "../src/database/pool.ts";
import { runMigrations } from "../src/database/migrations/runner.ts";
import { createLogger } from "../src/utils/logger.ts";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { Pool } = pg;
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const skipReason = testDatabaseUrl ? false : "Set TEST_DATABASE_URL to a dedicated database to run PostgreSQL integration tests.";
const logger = createLogger("error");
const migrationDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "../migrations");

async function inIsolatedSchema(run: (pool: pg.Pool, schema: string) => Promise<void>): Promise<void> {
  if (!testDatabaseUrl) throw new Error("TEST_DATABASE_URL is required for PostgreSQL integration tests.");
  const adminPool = new Pool({ connectionString: testDatabaseUrl, application_name: "brightleaf-test-setup" });
  const schema = `brightleaf_test_${process.pid}_${Date.now()}`;
  const safeSchema = `"${schema}"`;
  await adminPool.query(`CREATE SCHEMA ${safeSchema}`);
  const isolatedPool = new Pool({
    connectionString: testDatabaseUrl,
    application_name: "brightleaf-test",
    options: `-c search_path=${schema}`,
  });
  try {
    await run(isolatedPool, schema);
  } finally {
    await isolatedPool.end();
    await adminPool.query(`DROP SCHEMA ${safeSchema} CASCADE`);
    await adminPool.end();
  }
}

test("PostgreSQL connection can execute a validation query", { skip: skipReason }, async () => {
  if (!testDatabaseUrl) return;
  const config = {
    nodeEnv: "test" as const,
    port: 4000,
    databaseUrl: testDatabaseUrl,
    corsOrigins: [],
    logLevel: "error" as const,
    inboxDirectory: resolve(dirname(fileURLToPath(import.meta.url)), "../../data/runtime/inbox"),
    projectRoot: resolve(dirname(fileURLToPath(import.meta.url)), "../../.."),
    invoiceUploadDirectory: resolve(dirname(fileURLToPath(import.meta.url)), "../../data/runtime/invoices"),
    geminiModel: "gemini-3.8-flash",
  };
  const pool = createDatabasePool(config, logger);
  try {
    await verifyDatabaseConnection(pool);
  } finally {
    await pool.end();
  }
});

test("database migration creates the foundation and master-data tables", { skip: skipReason }, async () => {
  await inIsolatedSchema(async (pool) => {
    const result = await runMigrations(pool, migrationDirectory, logger);
    assert.equal(result.applied, 7);
    assert.deepEqual(result.pending, []);
    const tables = await pool.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = ANY($1::text[])",
      [["brightleaf_schema_migrations", "source_artifact", "store", "device", "staff", "business_account", "price_list_snapshot", "catalog_department", "catalog_tax_group", "catalog_item", "price_change_batch", "price_change_item", "invoice", "invoice_extraction", "invoice_extracted_line", "invoice_verification", "invoice_review", "invoice_header_review", "invoice_line_review"]],
    );
    assert.equal(tables.rowCount, 19);
  });
});

test("running migrations twice is idempotent and preserves one tracking entry", { skip: skipReason }, async () => {
  await inIsolatedSchema(async (pool) => {
    const first = await runMigrations(pool, migrationDirectory, logger);
    const second = await runMigrations(pool, migrationDirectory, logger);
    const count = await pool.query<{ count: string }>("SELECT count(*)::text AS count FROM brightleaf_schema_migrations");
    assert.equal(first.applied, 7);
    assert.equal(second.applied, 0);
    assert.deepEqual(second.pending, []);
    assert.equal(count.rows[0]?.count, "7");
  });
});
