export type WorkerLogLevel = "debug" | "info" | "warn" | "error";

export interface WorkerConfig {
  environment: "development" | "test" | "production";
  name: string;
  logLevel: WorkerLogLevel;
  databaseUrl: string;
  outboxDirectory: string;
  masterDirectory: string;
  pollIntervalMs: number;
  maxRetryAttempts: number;
  retryDelayMs: number;
  batchProcessingLimit: number;
  shutdownTimeoutMs: number;
}

export function parseWorkerConfig(source: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const environment = source.NODE_ENV ?? "development";
  const name = source.WORKER_NAME ?? "brightleaf-worker";
  const logLevel = source.LOG_LEVEL ?? "info";
  const databaseUrl = environment === "test" ? source.TEST_DATABASE_URL : source.DATABASE_URL;
  const outboxDirectory = source.CONNECTOR_OUTBOX_DIRECTORY ?? "../../data/source/outbox";
  const masterDirectory = source.CONNECTOR_MASTER_DIRECTORY ?? "../../data/source/master";
  const pollIntervalMs = Number(source.CONNECTOR_POLL_INTERVAL_MS ?? "60000");
  const maxRetryAttempts = Number(source.CONNECTOR_MAX_RETRY_ATTEMPTS ?? "3");
  const retryDelayMs = Number(source.CONNECTOR_RETRY_DELAY_MS ?? "1000");
  const batchProcessingLimit = Number(source.CONNECTOR_BATCH_PROCESSING_LIMIT ?? "100");
  const shutdownTimeoutMs = Number(source.WORKER_SHUTDOWN_TIMEOUT_MS ?? "15000");
  const errors: string[] = [];
  if (!["development", "test", "production"].includes(environment)) errors.push("NODE_ENV");
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(name)) errors.push("WORKER_NAME");
  if (!["debug", "info", "warn", "error"].includes(logLevel)) errors.push("LOG_LEVEL");
  let databaseProtocol = "";
  try { databaseProtocol = databaseUrl ? new URL(databaseUrl).protocol : ""; } catch { /* reported by the safe field list below */ }
  if (!databaseUrl || !URL.canParse(databaseUrl) || !["postgres:", "postgresql:"].includes(databaseProtocol)) errors.push(environment === "test" ? "TEST_DATABASE_URL" : "DATABASE_URL");
  if (!Number.isInteger(pollIntervalMs) || pollIntervalMs < 1000 || pollIntervalMs > 86_400_000) errors.push("CONNECTOR_POLL_INTERVAL_MS");
  if (!Number.isInteger(maxRetryAttempts) || maxRetryAttempts < 0 || maxRetryAttempts > 10) errors.push("CONNECTOR_MAX_RETRY_ATTEMPTS");
  if (!Number.isInteger(retryDelayMs) || retryDelayMs < 100 || retryDelayMs > 60_000) errors.push("CONNECTOR_RETRY_DELAY_MS");
  if (!Number.isInteger(batchProcessingLimit) || batchProcessingLimit < 1 || batchProcessingLimit > 500) errors.push("CONNECTOR_BATCH_PROCESSING_LIMIT");
  if (!Number.isInteger(shutdownTimeoutMs) || shutdownTimeoutMs < 1000 || shutdownTimeoutMs > 300_000) errors.push("WORKER_SHUTDOWN_TIMEOUT_MS");
  if (errors.length > 0) throw new Error(`Invalid worker environment configuration for: ${errors.join(", ")}.`);
  return {
    environment: environment as WorkerConfig["environment"],
    name,
    logLevel: logLevel as WorkerLogLevel,
    databaseUrl: databaseUrl!,
    outboxDirectory,
    masterDirectory,
    pollIntervalMs,
    maxRetryAttempts,
    retryDelayMs,
    batchProcessingLimit,
    shutdownTimeoutMs,
  };
}
