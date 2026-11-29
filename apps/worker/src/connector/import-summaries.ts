import pg from "pg";
import { resolve } from "node:path";
import { parseWorkerConfig } from "../config.ts";
import { createWorkerLogger } from "../logger.ts";
import { readOutbox } from "./outbox-reader.ts";
import { parseArtifact } from "./parsers.ts";
import { SummaryImportRepository } from "./summary-import.repository.ts";
import { SummaryImportService } from "./summary-import.service.ts";
import type { SummaryImportFile } from "./summary-import.types.ts";

async function runSummaryImport(): Promise<void> {
  const requested = process.argv[2]?.toUpperCase();
  if (requested && requested !== "SHIFT" && requested !== "EOD") throw new Error("Choose SHIFT or EOD, or omit the argument to import both summary types.");
  const config = parseWorkerConfig();
  const logger = createWorkerLogger(config.logLevel);
  const pool = new pg.Pool({ connectionString: config.databaseUrl, application_name: "brightleaf-summary-import", max: 1, connectionTimeoutMillis: 5_000 });
  try {
    const outbox = await readOutbox({ directory: resolve(config.outboxDirectory), parse: parseArtifact });
    if (outbox.directoryError) throw new Error(`OUTBOX could not be read: ${outbox.directoryError.code}.`);
    const candidates = outbox.files.filter((file) => file.fileName.startsWith("SHIFT_") || file.fileName.startsWith("EOD_"));
    const unreadable = candidates.filter((file) => file.state !== "PARSED" || !file.sha256 || !file.parsed || file.byteLength === null);
    if (unreadable.length) throw new Error(`${unreadable.length} SHIFT/EOD file(s) could not be read as stable snapshots.`);
    const files: SummaryImportFile[] = candidates
      .filter((file) => !requested || file.parsed!.metadata.category === requested)
      .map((file) => ({
        relativePath: `outbox/${file.relativePath}`,
        fileName: file.fileName,
        sha256: Buffer.from(file.sha256!, "hex"),
        byteLength: file.byteLength!,
        parsed: file.parsed!,
      }));
    const report = await new SummaryImportService(new SummaryImportRepository(pool)).importFiles(files);
    logger.info("SHIFT/EOD summary import completed.", {
      requestedCategory: requested ?? "ALL",
      shiftInserted: report.shift.inserted,
      shiftUnchanged: report.shift.unchanged,
      shiftRejected: report.shift.rejected,
      shiftConflicting: report.shift.conflicting,
      eodInserted: report.eod.inserted,
      eodUnchanged: report.eod.unchanged,
      eodRejected: report.eod.rejected,
      eodConflicting: report.eod.conflicting,
    });
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "SUMMARY_IMPORT_FAILED";
    logger.error("SHIFT/EOD summary import failed and its transaction was rolled back.", { code, errorType: error instanceof Error ? error.name : "UnknownError" });
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

void runSummaryImport();
