import { createServer } from "node:http";
import type { Server } from "node:http";
import { createApp } from "./app.ts";
import { parseEnvironment, type AppConfig } from "./config/environment.ts";
import { createDatabasePool, verifyDatabaseConnection } from "./database/pool.ts";
import { createLogger } from "./utils/logger.ts";

async function startApi(): Promise<void> {
  let config: AppConfig;
  try {
    config = parseEnvironment();
  } catch (error) {
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "error",
      message: error instanceof Error ? error.message : "Invalid environment configuration.",
      errorType: "EnvironmentValidationError",
    }));
    process.exitCode = 1;
    return;
  }
  const logger = createLogger(config.logLevel);
  const pool = createDatabasePool(config, logger);
  let server: Server | undefined;
  let shutdownPromise: Promise<void> | undefined;

  const shutdown = (reason: string, exitCode = 0): Promise<void> => {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      logger.info("API shutdown started.", { reason });
      if (server?.listening) await new Promise<void>((resolve) => server?.close(() => resolve()));
      await pool.end();
      process.exitCode = exitCode;
      logger.info("API shutdown completed.", { reason });
    })();
    return shutdownPromise;
  };

  process.once("SIGINT", () => { void shutdown("SIGINT"); });
  process.once("SIGTERM", () => { void shutdown("SIGTERM"); });
  process.once("uncaughtException", (error) => {
    logger.error("Uncaught application exception.", { errorType: error.name });
    void shutdown("uncaughtException", 1);
  });
  process.once("unhandledRejection", (reason) => {
    logger.error("Unhandled application rejection.", { errorType: reason instanceof Error ? reason.name : "UnknownError" });
    void shutdown("unhandledRejection", 1);
  });

  try {
    await verifyDatabaseConnection(pool);
    logger.info("Database connection validated.");
    server = createServer(createApp(config, pool, logger));
    await new Promise<void>((resolve, reject) => {
      server?.once("error", reject);
      server?.listen(config.port, "0.0.0.0", () => resolve());
    });
    logger.info("Brightleaf Market API listening.", { port: config.port, environment: config.nodeEnv });
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "API_STARTUP_FAILED";
    logger.error("API startup failed.", { code, errorType: error instanceof Error ? error.name : "UnknownError" });
    await shutdown("startupFailure", 1);
  }
}

void startApi();
