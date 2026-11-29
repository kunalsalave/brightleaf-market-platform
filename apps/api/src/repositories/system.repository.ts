import type { Pool } from "pg";

export interface SystemRepositoryContract {
  checkDatabaseConnection(): Promise<void>;
}

export class SystemRepository implements SystemRepositoryContract {
  private readonly pool: Pick<Pool, "query">;

  constructor(pool: Pick<Pool, "query">) {
    this.pool = pool;
  }

  async checkDatabaseConnection(): Promise<void> {
    await this.pool.query("SELECT 1");
  }
}
