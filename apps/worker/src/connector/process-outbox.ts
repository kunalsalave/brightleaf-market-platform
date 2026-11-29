import type { WorkerConfig } from "../config.ts";
import type { createWorkerLogger } from "../logger.ts";
import { readOutbox, type OutboxFileResult, type ReadOutboxResult } from "./outbox-reader.ts";
import type { ParsedArtifact } from "./types.ts";
import type { TlogImportFile, TlogImportReport } from "./transaction-import.types.ts";
import type { SummaryImportFile, SummaryImportReport } from "./summary-import.types.ts";
import type { ExistingArtifactProcessingState } from "./repository.ts";

type Logger = ReturnType<typeof createWorkerLogger>;
type Outcome = "DISCOVERED" | "PROCESSING" | "PROCESSED" | "NEEDS_REVIEW" | "REPEATED_FILE" | "REJECTED" | "FAILED";

export interface OutboxProcessorDependencies {
  config: WorkerConfig;
  logger: Logger;
  read?: (directory: string) => Promise<ReadOutboxResult>;
  findProcessingState: (file: OutboxFileResult) => Promise<ExistingArtifactProcessingState | null>;
  persistTlog: (file: TlogImportFile) => Promise<TlogImportReport>;
  persistSummary: (file: SummaryImportFile) => Promise<SummaryImportReport>;
  persistPriceList?: (file: OutboxFileResult) => Promise<{ status: string; message: string | null }>;
  persistPriceResponse?: (file: OutboxFileResult) => Promise<{ status: string; message: string | null }>;
  persistDeferred: (file: OutboxFileResult, status: ParsedArtifact["status"], message: string) => Promise<string | null>;
  calculateNewForArtifact: (artifactId: string) => Promise<void>;
  delay?: (milliseconds: number) => Promise<void>;
}

export interface OutboxCycleReport {
  discovered: number;
  selected: number;
  processed: number;
  needsReview: number;
  repeated: number;
  rejected: number;
  failed: number;
  deferred: number;
  pending: number;
}

const defaultDelay = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
const retryableCodes = new Set(["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "EIO", "EBUSY", "EAGAIN", "ENFILE", "EMFILE", "57P01", "57P02", "57P03", "53300", "40001", "40P01"]);

function getErrorCode(error: unknown): string | null {
  return typeof error === "object" && error !== null && "code" in error ? String(error.code) : null;
}

export function isTransientConnectorError(error: unknown): boolean {
  const code = getErrorCode(error);
  return code !== null && (retryableCodes.has(code) || code.startsWith("08"));
}

function context(file: OutboxFileResult, additional: Record<string, string | number> = {}): Record<string, string | number> {
  return {
    fileName: file.fileName,
    relativePath: file.relativePath,
    fileType: file.parsed?.metadata.category ?? "UNKNOWN",
    ...(file.parsed?.metadata.rawStoreId ? { storeId: file.parsed.metadata.rawStoreId } : {}),
    ...additional,
  };
}

function toTlogImportFile(file: OutboxFileResult): TlogImportFile {
  const parsed = file.parsed!;
  return {
    relativePath: `outbox/${file.relativePath}`,
    fileName: file.fileName,
    sha256: Buffer.from(file.sha256!, "hex"),
    byteLength: file.byteLength!,
    parsed: {
      metadata: {
        category: "TLOG",
        format: "XML",
        schemaVersion: parsed.metadata.schemaVersion,
        rawStoreId: parsed.metadata.rawStoreId,
        businessDate: parsed.metadata.businessDate,
        batchSequence: parsed.metadata.batchSequence,
      },
      status: parsed.status,
      message: parsed.message,
      transactions: parsed.transactions ?? [],
      transactionIssues: parsed.transactionIssues ?? [],
    },
  };
}

function toSummaryImportFile(file: OutboxFileResult): SummaryImportFile {
  return {
    relativePath: `outbox/${file.relativePath}`,
    fileName: file.fileName,
    sha256: Buffer.from(file.sha256!, "hex"),
    byteLength: file.byteLength!,
    parsed: file.parsed!,
  };
}

function outcomeFromStatus(status: string | undefined): Outcome | null {
  if (status === "REJECTED") return "REJECTED";
  if (status === "NEEDS_REVIEW") return "NEEDS_REVIEW";
  if (status === "REPEATED_FILE") return "REPEATED_FILE";
  return null;
}

function isSupported(file: OutboxFileResult): boolean {
  const metadata = file.parsed?.metadata;
  if (!metadata) return false;
  if (metadata.category === "TLOG") return metadata.format === "XML";
  if (metadata.category === "PRICELIST" || metadata.category === "ACK" || metadata.category === "REJ") return metadata.format === "XML";
  return (metadata.category === "SHIFT" || metadata.category === "EOD")
    && (metadata.format === "XML" || metadata.format === "JSON");
}

export class OutboxProcessor {
  private readonly dependencies: OutboxProcessorDependencies;
  private readonly read: (directory: string) => Promise<ReadOutboxResult>;
  private readonly delay: (milliseconds: number) => Promise<void>;
  private activeCycle: Promise<OutboxCycleReport> | undefined;
  private readonly loggedReplays = new Set<string>();
  private stopping = false;

  constructor(dependencies: OutboxProcessorDependencies) {
    this.dependencies = dependencies;
    this.read = dependencies.read ?? ((directory) => readOutbox({ directory }));
    this.delay = dependencies.delay ?? defaultDelay;
  }

  runCycle(): Promise<OutboxCycleReport> {
    if (this.stopping) return Promise.resolve({ discovered: 0, selected: 0, processed: 0, needsReview: 0, repeated: 0, rejected: 0, failed: 0, deferred: 0, pending: 0 });
    if (this.activeCycle) return this.activeCycle;
    this.activeCycle = this.runCycleInternal().finally(() => { this.activeCycle = undefined; });
    return this.activeCycle;
  }

  stopAccepting(): void { this.stopping = true; }

  private async runCycleInternal(): Promise<OutboxCycleReport> {
    const { config, logger } = this.dependencies;
    const report: OutboxCycleReport = { discovered: 0, selected: 0, processed: 0, needsReview: 0, repeated: 0, rejected: 0, failed: 0, deferred: 0, pending: 0 };
    logger.info("OUTBOX polling cycle started.");
    let snapshot = await this.read(config.outboxDirectory);
    if (snapshot.directoryError) {
      logger.error("OUTBOX directory could not be read.", { code: snapshot.directoryError.code, outcome: "FAILED" });
      report.failed += 1;
      return report;
    }
    report.discovered = snapshot.files.length;
    logger.info("OUTBOX files discovered.", { files: snapshot.files.length, skipped: snapshot.skipped.length });
    for (const skipped of snapshot.skipped) logger.debug("OUTBOX entry skipped.", { relativePath: skipped.relativePath, reason: skipped.reason });

    const stableFiles: OutboxFileResult[] = [];
    for (const initial of snapshot.files) {
      let candidate = initial;
      for (let retry = 1; candidate.state !== "PARSED" && retry <= config.maxRetryAttempts; retry += 1) {
        logger.warn("OUTBOX file read needs a retry.", context(candidate, { attempt: retry, code: candidate.filesystemError?.code ?? "UNSTABLE" }));
        await this.delay(config.retryDelayMs * retry);
        const reread = await this.read(config.outboxDirectory);
        if (reread.directoryError) continue;
        const next = reread.files.find((entry) => entry.relativePath === initial.relativePath);
        if (!next) break;
        candidate = next;
      }
      if (candidate.state !== "PARSED" || !candidate.sha256 || !candidate.parsed || candidate.byteLength === null) {
        report.failed += 1;
        logger.error("OUTBOX file could not be read as a stable snapshot; it will be retried on a later poll.", context(candidate, { outcome: "FAILED", code: candidate.filesystemError?.code ?? "UNSTABLE" }));
        continue;
      }
      stableFiles.push(candidate);
    }

    const pending: OutboxFileResult[] = [];
    for (const file of stableFiles) {
      try {
        const state = await this.dependencies.findProcessingState(file);
        if (state?.hasPersistedOutcome && !state.hasUncalculatedTransactions) {
          const key = `${file.relativePath}:${file.sha256}`;
          if (!this.loggedReplays.has(key)) {
            logger.info("Previously completed OUTBOX file found; replay is unchanged.", context(file, { artifactId: state.artifactId, outcome: "REPEATED_FILE" }));
            this.loggedReplays.add(key);
          }
          report.repeated += 1;
        } else pending.push(file);
      } catch (error) {
        report.failed += 1;
        logger.error("Could not check persisted OUTBOX processing state.", context(file, { outcome: "FAILED", code: getErrorCode(error) ?? "STATE_LOOKUP_FAILED" }));
      }
    }
    report.pending = pending.length;
    const selected = pending.slice(0, config.batchProcessingLimit);
    report.selected = selected.length;
    for (const file of selected) {
      if (this.stopping) break;
      logger.info("OUTBOX file discovered for processing.", context(file, { outcome: "DISCOVERED" }));
      await this.processOne(file, report);
    }
    logger.info("OUTBOX polling cycle completed.", { ...report });
    return report;
  }

  private async processOne(file: OutboxFileResult, report: OutboxCycleReport): Promise<void> {
    const { config, logger } = this.dependencies;
    const parsed = file.parsed!;
    const startedAt = Date.now();
    logger.info("OUTBOX file processing started.", context(file, { outcome: "PROCESSING" }));
    let attempt = 0;
    while (true) {
      try {
        let artifactId: string | null = null;
        let finalOutcome: Outcome;
        if (parsed.metadata.category === "TLOG" && parsed.metadata.format === "XML") {
          const result = await this.dependencies.persistTlog(toTlogImportFile(file));
          const state = await this.dependencies.findProcessingState(file);
          artifactId = state?.artifactId ?? null;
          if (!artifactId) throw new Error("TLOG import completed without a resolvable source artifact.");
          await this.dependencies.calculateNewForArtifact(artifactId);
          const issueCount = result.reviewIssues + result.rejectedIssues + result.conflicts.length;
          finalOutcome = result.transactions.rejected > 0 ? "REJECTED"
            : result.transactions.conflicting > 0 || issueCount > 0 || outcomeFromStatus(state?.status) === "NEEDS_REVIEW" ? "NEEDS_REVIEW"
            : result.transactions.inserted === 0 && result.transactions.unchanged > 0 ? "REPEATED_FILE" : "PROCESSED";
        } else if ((parsed.metadata.category === "SHIFT" || parsed.metadata.category === "EOD")
          && (parsed.metadata.format === "XML" || parsed.metadata.format === "JSON")) {
          const result = await this.dependencies.persistSummary(toSummaryImportFile(file));
          const counts = parsed.metadata.category === "SHIFT" ? result.shift : result.eod;
          const state = await this.dependencies.findProcessingState(file);
          artifactId = state?.artifactId ?? null;
          if (!artifactId) throw new Error("Summary import completed without a resolvable source artifact.");
          finalOutcome = counts.rejected > 0 ? "REJECTED"
            : counts.conflicting > 0 || outcomeFromStatus(state?.status) === "NEEDS_REVIEW" ? "NEEDS_REVIEW"
            : counts.inserted === 0 && counts.unchanged > 0 ? "REPEATED_FILE" : "PROCESSED";
        } else if (parsed.metadata.category === "PRICELIST" && parsed.metadata.format === "XML" && this.dependencies.persistPriceList) {
          const result = await this.dependencies.persistPriceList(file);
          const state = await this.dependencies.findProcessingState(file);
          artifactId = state?.artifactId ?? null;
          if (result.status === "REJECTED") finalOutcome = "REJECTED";
          else if (result.status === "NEEDS_REVIEW") finalOutcome = "NEEDS_REVIEW";
          else if (result.status === "REPEATED_FILE" || outcomeFromStatus(state?.status) === "REPEATED_FILE") finalOutcome = "REPEATED_FILE";
          else finalOutcome = "PROCESSED";
        } else if ((parsed.metadata.category === "ACK" || parsed.metadata.category === "REJ") && parsed.metadata.format === "XML" && this.dependencies.persistPriceResponse) {
          const result = await this.dependencies.persistPriceResponse(file);
          const state = await this.dependencies.findProcessingState(file);
          artifactId = state?.artifactId ?? null;
          if (result.status === "REJECTED") finalOutcome = "REJECTED";
          else if (result.status === "NEEDS_REVIEW") finalOutcome = "NEEDS_REVIEW";
          else if (result.status === "REPEATED_FILE" || outcomeFromStatus(state?.status) === "REPEATED_FILE") finalOutcome = "REPEATED_FILE";
          else finalOutcome = "PROCESSED";
        } else {
          const message = parsed.status === "REJECTED"
            ? parsed.message ?? "The file did not pass format validation."
            : `Phase 12 deferred: ${parsed.metadata.category} file processing is not enabled in this phase.`;
          const status = parsed.status === "REJECTED" ? "REJECTED" : "NEEDS_REVIEW";
          artifactId = await this.dependencies.persistDeferred(file, status, message);
          if (status === "REJECTED") finalOutcome = "REJECTED";
          else { finalOutcome = "NEEDS_REVIEW"; report.deferred += 1; }
        }
        const elapsedMs = Date.now() - startedAt;
        if (finalOutcome === "PROCESSED") report.processed += 1;
        else if (finalOutcome === "NEEDS_REVIEW") report.needsReview += 1;
        else if (finalOutcome === "REPEATED_FILE") report.repeated += 1;
        else if (finalOutcome === "REJECTED") report.rejected += 1;
        logger.info("OUTBOX file processing completed.", context(file, { ...(artifactId ? { artifactId } : {}), outcome: finalOutcome, durationMs: elapsedMs }));
        return;
      } catch (error) {
        const code = getErrorCode(error);
        if (attempt < config.maxRetryAttempts && isTransientConnectorError(error)) {
          attempt += 1;
          logger.warn("OUTBOX file processing will retry after a transient failure.", context(file, { attempt, code: code ?? "TRANSIENT_ERROR", outcome: "PROCESSING" }));
          await this.delay(config.retryDelayMs * attempt);
          continue;
        }
        report.failed += 1;
        logger.error("OUTBOX file processing failed; the source remains available for a later recovery scan.", context(file, { ...(code ? { code } : {}), attempt: attempt + 1, outcome: "FAILED", durationMs: Date.now() - startedAt }));
        return;
      }
    }
  }
}

export function isSupportedOutboxFile(file: OutboxFileResult): boolean { return isSupported(file); }
