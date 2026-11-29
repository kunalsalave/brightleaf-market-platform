import pg from "pg";
import { parseWorkerConfig } from "../config.ts";
import { createWorkerLogger } from "../logger.ts";
import { TransactionCalculationSqlRepository } from "./transaction-calculation.repository.ts";
import { TransactionCalculationService } from "./transaction-calculation.service.ts";

async function runTransactionCalculations(): Promise<void> {
  const config = parseWorkerConfig();
  const logger = createWorkerLogger(config.logLevel);
  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    application_name: "brightleaf-tlog-calculation",
    max: 1,
    connectionTimeoutMillis: 5_000,
  });
  try {
    const report = await new TransactionCalculationService(new TransactionCalculationSqlRepository(pool)).recalculateAll();
    logger.info("TLOG transaction calculations completed.", {
      calculationVersion: report.calculationVersion,
      observations: report.observations,
      calculated: report.calculated,
      needsReview: report.needsReview,
      excludedCancelled: report.excludedCancelled,
      excludedNonSale: report.excludedNonSale,
      excludedIdenticalReplay: report.excludedIdenticalReplay,
      excludedConflicts: report.excludedConflicts,
      issues: report.issues,
    });
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    logger.error("TLOG transaction calculation failed and was rolled back.", {
      code: typeof error === "object" && error !== null && "code" in error ? String(error.code) : "TRANSACTION_CALCULATION_FAILED",
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

void runTransactionCalculations();
