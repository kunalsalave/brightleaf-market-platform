import type { SummaryReportFilter, SummaryReportsRepository } from "./summary-reports.repository.ts";

export class SummaryReportsService {
  private readonly repository: SummaryReportsRepository;
  constructor(repository: SummaryReportsRepository) { this.repository = repository; }
  async listShifts(filter: SummaryReportFilter) { return this.repository.listShifts(filter); }
  async shiftDetails(reportId: string) { return this.repository.findShift(reportId); }
  async listEod(filter: SummaryReportFilter) { return this.repository.listEod(filter); }
  async eodDetails(reportId: string) { return this.repository.findEod(reportId); }
}
