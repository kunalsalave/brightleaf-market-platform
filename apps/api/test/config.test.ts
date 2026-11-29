import test from "node:test";
import assert from "node:assert/strict";
import { parseEnvironment } from "../src/config/environment.ts";
import { discoverMigrations } from "../src/database/migrations/runner.ts";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("environment configuration requires a database URL without exposing supplied secrets", () => {
  assert.throws(
    () => parseEnvironment({ NODE_ENV: "development", DATABASE_URL: "not-a-url" }),
    (error: unknown) => error instanceof Error && error.message.includes("DATABASE_URL") && !error.message.includes("not-a-url"),
  );
});

test("test environment selects only the dedicated test database URL", () => {
  const config = parseEnvironment({
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://dev:secret@localhost:5432/brightleaf_dev",
    TEST_DATABASE_URL: "postgresql://test:secret@localhost:5432/brightleaf_test",
  });
  assert.equal(config.databaseUrl, "postgresql://test:secret@localhost:5432/brightleaf_test");
});

test("environment configuration validates port and CORS origins", () => {
  assert.throws(() => parseEnvironment({ NODE_ENV: "development", DATABASE_URL: "postgresql://localhost/db", API_PORT: "0" }));
  assert.throws(() => parseEnvironment({ NODE_ENV: "development", DATABASE_URL: "postgresql://localhost/db", CORS_ORIGINS: "*" }));
});

test("Gemini configuration reads its key and model without including secrets in validation errors", () => {
  const config = parseEnvironment({ NODE_ENV: "test", TEST_DATABASE_URL: "postgresql://localhost/brightleaf_test", GEMINI_API_KEY: "unit-secret", GEMINI_MODEL: "gemini-test-model" });
  assert.equal(config.geminiApiKey, "unit-secret");
  assert.equal(config.geminiModel, "gemini-test-model");
  assert.throws(() => parseEnvironment({ NODE_ENV: "test", TEST_DATABASE_URL: "postgresql://localhost/brightleaf_test", GEMINI_MODEL: "" }),
    (error: unknown) => error instanceof Error && error.message.includes("GEMINI_MODEL") && !error.message.includes("unit-secret"));
});

test("migration discovery sorts versions and rejects duplicate or invalid migration names", async () => {
  const directory = await mkdtemp(join(tmpdir(), "brightleaf-migrations-"));
  try {
    await writeFile(join(directory, "002_master.sql"), "SELECT 2;");
    await writeFile(join(directory, "001_foundation.sql"), "SELECT 1;");
    assert.deepEqual((await discoverMigrations(directory)).map((migration) => migration.version), ["001", "002"]);
    await writeFile(join(directory, "001_duplicate.sql"), "SELECT 0;");
    await assert.rejects(discoverMigrations(directory), /Duplicate migration version: 001/);
    await rm(join(directory, "001_duplicate.sql"));
    await mkdir(join(directory, "nested"));
    await writeFile(join(directory, "nested", "003_nested.sql"), "SELECT 3;");
    assert.equal((await discoverMigrations(directory)).length, 2);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
