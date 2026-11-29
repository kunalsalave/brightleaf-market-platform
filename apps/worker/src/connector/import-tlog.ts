import pg from "pg";
import { resolve } from "node:path";
import { parseWorkerConfig } from "../config.ts";
import { createWorkerLogger } from "../logger.ts";
import { readOutbox } from "./outbox-reader.ts";
import { parseArtifact } from "./parsers.ts";
import { TransactionImportRepository } from "./transaction-import.repository.ts";
import { TlogTransactionImportService } from "./transaction-import.service.ts";
import type { TlogImportFile } from "./transaction-import.types.ts";

async function runTlogImport(): Promise<void> {
  const config = parseWorkerConfig();
  const logger = createWorkerLogger(config.logLevel);
  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    application_name: "brightleaf-tlog-import",
    max: 1,
    connectionTimeoutMillis: 5_000,
  });
  const bytesByFileName = new Map<string, Buffer>();
  try {
    const outbox = await readOutbox({
      directory: resolve(config.outboxDirectory),
      parse: (fileName, bytes) => {
        if (/^TLOG_[A-Z0-9-]+_[0-9]+\.xml$/i.test(fileName)) bytesByFileName.set(fileName, bytes);
        return parseArtifact(fileName, bytes);
      },
    });
    if (outbox.directoryError) throw new Error(`OUTBOX could not be read: ${outbox.directoryError.code}.`);
    const tlogFiles = outbox.files.filter((file) => /^TLOG_[A-Z0-9-]+_[0-9]+\.xml$/i.test(file.fileName));
    const unreadable = tlogFiles.filter((file) => file.state !== "PARSED" || !file.sha256 || !file.parsed || !bytesByFileName.has(file.fileName));
    if (unreadable.length) throw new Error(`${unreadable.length} TLOG file(s) could not be read as stable snapshots.`);

    const files: TlogImportFile[] = tlogFiles.map((file) => {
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
    });

    const service = new TlogTransactionImportService(new TransactionImportRepository(pool));
    const report = await service.importFiles(files);
    logger.info("TLOG transaction import completed.", {
      files: files.length,
      inserted: report.transactions.inserted,
      unchanged: report.transactions.unchanged,
      rejected: report.transactions.rejected,
      conflicting: report.transactions.conflicting,
      observationsInserted: report.observationsInserted,
    });
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "TLOG_IMPORT_FAILED";
    const diagnostic = typeof error === "object" && error !== null ? error as Record<string, unknown> : {};
    logger.error("TLOG transaction import failed and the database transaction was rolled back.", {
      code,
      errorType: error instanceof Error ? error.name : "UnknownError",
      ...(typeof diagnostic.table === "string" ? { table: diagnostic.table } : {}),
      ...(typeof diagnostic.column === "string" ? { column: diagnostic.column } : {}),
      ...(typeof diagnostic.constraint === "string" ? { constraint: diagnostic.constraint } : {}),
    });
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

void runTlogImport();
