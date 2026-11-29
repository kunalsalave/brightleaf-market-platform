import type { DashboardFilter, DashboardRepository } from "./dashboard.repository.ts";

export class DashboardService {
  private readonly repository: DashboardRepository;
  constructor(repository: DashboardRepository) { this.repository = repository; }
  get(filter: DashboardFilter) { return this.repository.load(filter); }
}
