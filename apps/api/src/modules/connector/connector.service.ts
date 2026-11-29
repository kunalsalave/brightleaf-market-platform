import type { ConnectorFileFilter, ConnectorRepository } from "./connector.repository.ts";

export class ConnectorService {
  private readonly repository: ConnectorRepository;
  constructor(repository: ConnectorRepository) { this.repository = repository; }

  async list(filter: ConnectorFileFilter) {
    const result = await this.repository.list(filter);
    return {
      files: result.rows,
      pagination: { total: result.total, limit: filter.limit, offset: filter.offset },
      summary: result.summary.reduce<Record<string, number>>((summary, row) => {
        summary[row.status] = Number(row.count);
        return summary;
      }, {}),
    };
  }

  async details(id: string) {
    return this.repository.findById(id);
  }
}
