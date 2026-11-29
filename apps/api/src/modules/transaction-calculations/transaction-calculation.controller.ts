import type { RequestHandler } from "express";
import type { TransactionCalculationReadService } from "./transaction-calculation.service.ts";

export class TransactionCalculationController {
  private readonly service: TransactionCalculationReadService;
  constructor(service: TransactionCalculationReadService) { this.service = service; }

  readonly details: RequestHandler = async (request, response) => {
    const result = await this.service.findByObservationId(String(request.params.observationId));
    if (!result) {
      response.status(404).json({ success: false, data: null, error: { code: "TRANSACTION_NOT_FOUND", message: "The requested transaction was not found." } });
      return;
    }
    response.status(200).json({ success: true, data: result, error: null });
  };
}
