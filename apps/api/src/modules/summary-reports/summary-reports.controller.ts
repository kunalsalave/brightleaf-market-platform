import type { RequestHandler } from "express";
import type { SummaryReportsService } from "./summary-reports.service.ts";
import { summaryReportFilters } from "./summary-reports.validation.ts";

export class SummaryReportsController {
  private readonly service: SummaryReportsService;
  constructor(service: SummaryReportsService) { this.service = service; }

  readonly listShifts: RequestHandler = async (request, response) => {
    const filter = summaryReportFilters.parse(request.query);
    const data = await this.service.listShifts(filter);
    response.status(200).json({ success: true, data: { reports: data.rows, pagination: { total: data.total, limit: filter.limit, offset: filter.offset } }, error: null });
  };

  readonly shiftDetails: RequestHandler = async (request, response) => {
    const data = await this.service.shiftDetails(String(request.params.reportId));
    if (!data) { response.status(404).json({ success: false, data: null, error: { code: "SHIFT_REPORT_NOT_FOUND", message: "The requested shift report was not found." } }); return; }
    response.status(200).json({ success: true, data, error: null });
  };

  readonly listEod: RequestHandler = async (request, response) => {
    const filter = summaryReportFilters.parse(request.query);
    const data = await this.service.listEod(filter);
    response.status(200).json({ success: true, data: { reports: data.rows, pagination: { total: data.total, limit: filter.limit, offset: filter.offset } }, error: null });
  };

  readonly eodDetails: RequestHandler = async (request, response) => {
    const data = await this.service.eodDetails(String(request.params.reportId));
    if (!data) { response.status(404).json({ success: false, data: null, error: { code: "EOD_REPORT_NOT_FOUND", message: "The requested end-of-day report was not found." } }); return; }
    response.status(200).json({ success: true, data, error: null });
  };
}
