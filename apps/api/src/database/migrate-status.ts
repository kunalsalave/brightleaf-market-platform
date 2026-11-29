import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnvironment } from "../config/environment.ts";
import { createDatabasePool } from "./pool.ts";
import { getMigrationStatus } from "./migrations/runner.ts";
import { createLogger } from "../utils/logger.ts";

const directory = resolve(dirname(fileURLToPath(import.meta.url)), "../../migrations");
const config = parseEnvironment();
const logger = createLogger(config.logLevel);
const pool = createDatabasePool(config, logger);

try {
  const status = await getMigrationStatus(pool, directory);
  logger.info("Database migration status.", { applied: status.applied, pendingCount: status.pending.length, pendingVersions: status.pending.join(",") });
} catch (error) {
  const errorType = error instanceof Error ? error.name : "UnknownError";
  logger.error("Could not read database migration status.", { errorType });
  process.exitCode = 1;
} finally {
  await pool.end();
}
