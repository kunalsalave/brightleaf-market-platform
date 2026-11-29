import type { SystemRepositoryContract } from "../repositories/system.repository.ts";
import type { Logger } from "../utils/logger.ts";

export class SystemService {
  private readonly repository: SystemRepositoryContract;
  private readonly logger: Logger;

  constructor(repository: SystemRepositoryContract, logger: Logger) {
    this.repository = repository;
    this.logger = logger;
  }

  async isDatabaseConnected(): Promise<boolean> {
    try {
      await this.repository.checkDatabaseConnection();
      return true;
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "DATABASE_UNAVAILABLE";
      this.logger.warn("Database health check failed.", { code });
      return false;
    }
  }
}
