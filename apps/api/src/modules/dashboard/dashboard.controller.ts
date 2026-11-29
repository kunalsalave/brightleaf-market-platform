import type { RequestHandler } from "express";
import type { DashboardService } from "./dashboard.service.ts";
import { dashboardQuery } from "./dashboard.routes.ts";

export class DashboardController {
  private readonly service: DashboardService;
  constructor(service: DashboardService) { this.service = service; }

  readonly get: RequestHandler = async (request, response) => {
    const filter = dashboardQuery.parse(request.query);
    const data = await this.service.get(filter);
    response.status(200).json({ success: true, data, error: null });
  };
}
