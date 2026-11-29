import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnvironment } from "../config/environment.ts";
import { createDatabasePool } from "./pool.ts";
import { runMigrations } from "./migrations/runner.ts";
import { createLogger } from "../utils/logger.ts";

const directory = resolve(dirname(fileURLToPath(import.meta.url)), "../../migrations");
const config = parseEnvironment();
const logger = createLogger(config.logLevel);
const pool = createDatabasePool(config, logger);

try {
  const result = await runMigrations(pool, directory, logger);
  logger.info("Migration command completed.", { applied: result.applied, pendingCount: result.pending.length });
} catch (error) {
  const errorType = error instanceof Error ? error.name : "UnknownError";
  logger.error("Migration command failed.", { errorType });
  process.exitCode = 1;
} finally {
  await pool.end();
}
