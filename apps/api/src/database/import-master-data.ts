import { resolve } from "node:path";
import { createDatabasePool } from "./pool.ts";
import { parseEnvironment } from "../config/environment.ts";
import { MasterDataImportRepository } from "../modules/connector/master-data-import.repository.ts";
import { MasterDataImportService } from "../modules/connector/master-data-import.service.ts";
import { createLogger } from "../utils/logger.ts";

async function importMasterDataCommand(): Promise<void> {
  const config = parseEnvironment();
  const logger = createLogger(config.logLevel);
  const pool = createDatabasePool(config, logger);
  const directory = resolve(process.env.MASTER_CSV_DIRECTORY ?? "../../data/source/master");
  try {
    const report = await new MasterDataImportService(new MasterDataImportRepository(pool)).importDirectory(directory);
    logger.info("Master CSV import completed.");
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "MASTER_IMPORT_FAILED";
    logger.error("Master CSV import failed and its transaction was rolled back.", { code, errorType: error instanceof Error ? error.name : "UnknownError" });
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

void importMasterDataCommand();
