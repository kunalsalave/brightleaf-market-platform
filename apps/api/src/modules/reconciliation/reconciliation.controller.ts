import type { RequestHandler } from "express";
import type { ReconciliationService } from "./reconciliation.service.ts";
import { reconciliationQuery } from "./reconciliation.routes.ts";

export class ReconciliationController {
  private readonly service: ReconciliationService;
  constructor(service: ReconciliationService) { this.service = service; }
  readonly get: RequestHandler = async (request, response) => {
    const filters = reconciliationQuery.parse(request.query);
    const data = await this.service.get(filters);
    response.status(200).json({ success: true, data, error: null });
  };
}
