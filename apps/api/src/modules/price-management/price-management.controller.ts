import type { RequestHandler } from "express";
import type { PriceManagementService } from "./price-management.service.ts";
import { batchParams, catalogQuery, draftBody, priceListQuery } from "./price-management.routes.ts";

export class PriceManagementController {
  private readonly service: PriceManagementService;
  constructor(service: PriceManagementService) { this.service = service; }

  readonly list: RequestHandler = async (request, response) => {
    response.status(200).json({ success: true, data: await this.service.list(priceListQuery.parse(request.query)), error: null });
  };
  readonly catalog: RequestHandler = async (request, response) => {
    response.status(200).json({ success: true, data: await this.service.catalog(catalogQuery.parse(request.query).storeId), error: null });
  };
  readonly details: RequestHandler = async (request, response) => {
    response.status(200).json({ success: true, data: await this.service.details(batchParams.parse(request.params).batchId), error: null });
  };
  readonly createDraft: RequestHandler = async (request, response) => {
    response.status(201).json({ success: true, data: await this.service.createDraft(draftBody.parse(request.body)), error: null });
  };
  readonly submitDraft: RequestHandler = async (request, response) => {
    response.status(200).json({ success: true, data: await this.service.submitDraft(batchParams.parse(request.params).batchId), error: null });
  };
}
