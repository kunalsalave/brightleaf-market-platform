import pg from "pg";
import { resolve } from "node:path";
import { realpath, stat } from "node:fs/promises";
import { parseWorkerConfig } from "./config.ts";
import { createWorkerLogger } from "./logger.ts";
import { ConnectorRepository } from "./connector/repository.ts";
import { bootstrapMasterData } from "./connector/master-data.ts";
import { OutboxProcessor, isTransientConnectorError } from "./connector/process-outbox.ts";
import { TransactionImportRepository } from "./connector/transaction-import.repository.ts";
import { TlogTransactionImportService } from "./connector/transaction-import.service.ts";
import { SummaryImportRepository } from "./connector/summary-import.repository.ts";
import { SummaryImportService } from "./connector/summary-import.service.ts";
import { TransactionCalculationSqlRepository } from "./connector/transaction-calculation.repository.ts";
import { TransactionCalculationService } from "./connector/transaction-calculation.service.ts";
import { PriceManagementImportRepository } from "./connector/price-management-import.repository.ts";
import type { OutboxFileResult } from "./connector/outbox-reader.ts";
import type { ParsedArtifact } from "./connector/types.ts";

const config = parseWorkerConfig();
const logger = createWorkerLogger(config.logLevel);
const { Pool } = pg;
const pool = new Pool({
  connectionString: config.databaseUrl,
  application_name: "brightleaf-market-worker",
  max: 4,
  connectionTimeoutMillis: 5_000,
  idleTimeoutMillis: 30_000,
  statement_timeout: config.shutdownTimeoutMs,
});
pool.on("error", (error: NodeJS.ErrnoException) => {
  logger.error("Unexpected idle database connection error.", { code: error.code ?? "DATABASE_POOL_ERROR", errorType: error.name });
});

const repository = new ConnectorRepository(pool);
const outboxDirectory = resolve(config.outboxDirectory);
const masterDirectory = resolve(config.masterDirectory);
const tlogImporter = new TlogTransactionImportService(new TransactionImportRepository(pool));
const summaryImporter = new SummaryImportService(new SummaryImportRepository(pool));
const calculationService = new TransactionCalculationService(new TransactionCalculationSqlRepository(pool));
const priceManagementImporter = new PriceManagementImportRepository(pool);

const processor = new OutboxProcessor({
  config: { ...config, outboxDirectory },
  logger,
  findProcessingState: (file) => repository.findProcessingState(`outbox/${file.relativePath}`, Buffer.from(file.sha256!, "hex")),
  persistTlog: (file) => tlogImporter.importFiles([file]),
  persistSummary: (file) => summaryImporter.importFiles([file]),
  persistPriceList: (file) => priceManagementImporter.importPriceList(file as Parameters<PriceManagementImportRepository["importPriceList"]>[0]),
  persistPriceResponse: (file) => priceManagementImporter.importResponse(file as Parameters<PriceManagementImportRepository["importResponse"]>[0]),
  persistDeferred: async (file: OutboxFileResult, status: ParsedArtifact["status"], message: string) => {
    const parsed = file.parsed!;
    const references = await repository.loadReferences();
    const rawStoreId = parsed.metadata.rawStoreId;
    await repository.saveArtifact({
      relativePath: `outbox/${file.relativePath}`,
      fileName: file.fileName,
      byteLength: file.byteLength!,
      sha256: Buffer.from(file.sha256!, "hex"),
      parsed,
      status,
      message,
      resolvedStoreId: rawStoreId && references.stores.has(rawStoreId) ? rawStoreId : null,
    });
    const state = await repository.findProcessingState(`outbox/${file.relativePath}`, Buffer.from(file.sha256!, "hex"));
    if (state && status !== "REJECTED") await repository.markDeferredArtifact(state.artifactId, message);
    return state?.artifactId ?? null;
  },
  calculateNewForArtifact: async (artifactId) => {
    const result = await calculationService.calculateUncalculatedForArtifacts([artifactId]);
    if (result.observations > 0) {
      logger.info("New TLOG calculations saved without replacing existing results.", {
        artifactId,
        observations: result.observations,
        calculated: result.calculated,
        needsReview: result.needsReview,
      });
    }
  },
});

let pollingTimer: NodeJS.Timeout | undefined;
let activePoll: Promise<void> | undefined;
let startupTask: Promise<void> | undefined;
let stopping = false;
let shutdownPromise: Promise<void> | undefined;

async function retryStartupOperation<T>(name: string, operation: () => Promise<T>): Promise<T> {
  let retry = 0;
  while (true) {
    try { return await operation(); }
    catch (error) {
      if (retry >= config.maxRetryAttempts || !isTransientConnectorError(error)) throw error;
      retry += 1;
      const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "TRANSIENT_ERROR";
      logger.warn("Worker startup operation will retry after a transient failure.", { operation: name, attempt: retry, code });
      await new Promise<void>((resolveDelay) => setTimeout(resolveDelay, config.retryDelayMs * retry));
    }
  }
}

async function poll(): Promise<void> {
  if (stopping || activePoll) return;
  activePoll = (async () => { await processor.runCycle(); })();
  try { await activePoll; }
  finally { activePoll = undefined; }
}

async function start(): Promise<void> {
  startupTask = (async () => {
    try {
      for (const directory of [outboxDirectory, masterDirectory]) {
        const details = await stat(await realpath(directory));
        if (!details.isDirectory()) throw new Error("Configured connector path is not a directory.");
      }
      const identity = await retryStartupOperation("database validation", () => pool.query("SELECT current_database() AS database, current_user AS user, inet_server_port() AS port"));
      const database = identity.rows[0] as { database: string; user: string; port: number } | undefined;
      logger.info("Worker database connection validated.", { database: database?.database ?? "unknown", user: database?.user ?? "unknown", port: database?.port ?? 0 });
      await retryStartupOperation("master-data bootstrap", () => bootstrapMasterData({ ...config, outboxDirectory, masterDirectory }, repository));
      logger.info("Store, device, and staff master references are ready.");
      if (stopping) return;
      logger.info("Brightleaf Market background worker starting.", {
        name: config.name,
        outboxDirectory,
        pollIntervalMs: config.pollIntervalMs,
        batchProcessingLimit: config.batchProcessingLimit,
        maxRetryAttempts: config.maxRetryAttempts,
      });
      await poll();
      if (stopping) return;
      pollingTimer = setInterval(() => {
        void poll().catch((error: unknown) => logger.error("OUTBOX polling cycle failed.", { errorType: error instanceof Error ? error.name : "UnknownError" }));
      }, config.pollIntervalMs);
    } catch (error) {
      logger.error("Background worker startup failed.", {
        code: typeof error === "object" && error !== null && "code" in error ? String(error.code) : "WORKER_STARTUP_FAILED",
        errorType: error instanceof Error ? error.name : "UnknownError",
      });
      process.exitCode = 1;
      stopping = true;
      processor.stopAccepting();
      if (pollingTimer) clearInterval(pollingTimer);
      await pool.end();
      logger.info("Worker stopped after startup failure.", { name: config.name });
    }
  })();
  await startupTask;
}

function stop(signal: string): Promise<void> {
  if (shutdownPromise) return shutdownPromise;
  stopping = true;
  processor.stopAccepting();
  shutdownPromise = (async () => {
    logger.info("Worker shutdown requested.", { name: config.name, signal });
    if (pollingTimer) clearInterval(pollingTimer);
    const activeWork = Promise.allSettled([startupTask, activePoll].filter((task): task is Promise<void> => Boolean(task)));
    let timeout: NodeJS.Timeout | undefined;
    const exceeded = await Promise.race([
      activeWork.then(() => false),
      new Promise<boolean>((resolveTimeout) => { timeout = setTimeout(() => resolveTimeout(true), config.shutdownTimeoutMs); }),
    ]);
    if (timeout) clearTimeout(timeout);
    if (exceeded) {
      logger.warn("Worker is still draining its current safe operation after the shutdown timeout; the database pool will remain open until it settles.", { timeoutMs: config.shutdownTimeoutMs });
      await activeWork;
    }
    await pool.end();
    logger.info("Worker stopped gracefully.", { name: config.name, signal });
  })();
  return shutdownPromise;
}

process.once("SIGINT", () => { void stop("SIGINT"); });
process.once("SIGTERM", () => { void stop("SIGTERM"); });
process.once("uncaughtException", (error) => {
  logger.error("Worker encountered an unexpected error.", { errorType: error.name });
  void stop("uncaughtException").then(() => { process.exitCode = 1; });
});
process.once("unhandledRejection", (reason) => {
  logger.error("Worker encountered an unexpected rejection.", { errorType: reason instanceof Error ? reason.name : "UnknownError" });
  void stop("unhandledRejection").then(() => { process.exitCode = 1; });
});

void start();
