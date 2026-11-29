import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Pool, PoolClient } from "pg";
import type { Logger } from "../../utils/logger.ts";

const migrationLockId = "72431099120260701";
const migrationPattern = /^(\d{3,})_([a-z0-9_-]+)\.sql$/i;

export interface MigrationFile {
  version: string;
  name: string;
  filePath: string;
}

export interface MigrationSummary {
  applied: number;
  pending: string[];
}

export async function discoverMigrations(directory: string): Promise<MigrationFile[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile() && entry.name.endsWith(".sql"));
  const migrations = files.map((file) => {
    const match = migrationPattern.exec(file.name);
    if (!match) throw new Error(`Invalid migration filename: ${file.name}`);
    return { version: match[1], name: match[2], filePath: join(directory, file.name) };
  }).sort((left, right) => left.version.localeCompare(right.version));

  for (let index = 1; index < migrations.length; index += 1) {
    if (migrations[index - 1].version === migrations[index].version) {
      throw new Error(`Duplicate migration version: ${migrations[index].version}`);
    }
  }

  return migrations;
}

interface AppliedMigration {
  version: string;
  name: string;
  checksum: string;
}

async function ensureMigrationTable(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS brightleaf_schema_migrations (
      version TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      checksum CHAR(64) NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
}

export async function runMigrations(pool: Pool, directory: string, logger: Logger): Promise<MigrationSummary> {
  const migrations = await discoverMigrations(directory);
  const client = await pool.connect();
  let appliedCount = 0;

  try {
    await client.query("SELECT pg_advisory_lock($1::bigint)", [migrationLockId]);
    await ensureMigrationTable(client);
    const result = await client.query<AppliedMigration>(
      "SELECT version, name, checksum FROM brightleaf_schema_migrations ORDER BY version",
    );
    const appliedByVersion = new Map(result.rows.map((row) => [row.version, row]));

    for (const migration of migrations) {
      const sql = await readFile(migration.filePath, "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const existing = appliedByVersion.get(migration.version);

      if (existing) {
        if (existing.name !== migration.name || existing.checksum.trim() !== checksum) {
          throw new Error(`Applied migration ${migration.version} differs from the file on disk.`);
        }
        continue;
      }

      logger.info("Applying database migration.", { version: migration.version, name: migration.name });
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(
          "INSERT INTO brightleaf_schema_migrations (version, name, checksum) VALUES ($1, $2, $3)",
          [migration.version, migration.name, checksum],
        );
        await client.query("COMMIT");
        appliedCount += 1;
        appliedByVersion.set(migration.version, { version: migration.version, name: migration.name, checksum });
        logger.info("Database migration applied.", { version: migration.version, name: migration.name });
      } catch (error) {
        await client.query("ROLLBACK");
        const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "MIGRATION_FAILED";
        logger.error("Database migration failed and was rolled back.", { version: migration.version, name: migration.name, code });
        throw new Error(`Migration ${migration.version} failed (database code ${code}).`);
      }
    }

    const pending = migrations.filter((migration) => !appliedByVersion.has(migration.version)).map((migration) => migration.version);
    logger.info("Database migrations are up to date.", { applied: appliedCount, pending: 0 });
    return { applied: appliedCount, pending };
  } finally {
    try {
      await client.query("SELECT pg_advisory_unlock($1::bigint)", [migrationLockId]);
    } catch {
      logger.warn("Could not release database migration lock cleanly.");
    }
    client.release();
  }
}

export async function getMigrationStatus(pool: Pool, directory: string): Promise<MigrationSummary> {
  const migrations = await discoverMigrations(directory);
  const client = await pool.connect();
  try {
    const table = await client.query<{ exists: boolean }>("SELECT to_regclass('brightleaf_schema_migrations') IS NOT NULL AS exists");
    if (!table.rows[0]?.exists) return { applied: 0, pending: migrations.map((migration) => migration.version) };
    const result = await client.query<{ version: string }>("SELECT version FROM brightleaf_schema_migrations");
    const applied = new Set(result.rows.map((row) => row.version));
    return { applied: applied.size, pending: migrations.filter((migration) => !applied.has(migration.version)).map((migration) => migration.version) };
  } finally {
    client.release();
  }
}
