import pg from "pg";
import type { AppConfig } from "../config/environment.ts";
import type { Logger } from "../utils/logger.ts";

const { Pool } = pg;

export function createDatabasePool(config: AppConfig, logger: Logger) {
  const pool = new Pool({
    connectionString: config.databaseUrl,
    application_name: "brightleaf-market-api",
    max: 10,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
  });

  pool.on("error", (error: NodeJS.ErrnoException) => {
    logger.error("Unexpected idle database connection error.", {
      code: error.code ?? "DATABASE_POOL_ERROR",
      errorType: error.name,
    });
  });

  return pool;
}

export async function verifyDatabaseConnection(pool: Pick<pg.Pool, "query">): Promise<void> {
  await pool.query("SELECT 1");
}
