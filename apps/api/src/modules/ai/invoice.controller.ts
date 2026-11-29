import type { RequestHandler } from "express";
import { z } from "zod";
import type { InvoiceService } from "./invoice.service.ts";
import { invoiceReviewSchema } from "./invoice-schema.ts";

const params = z.object({ invoiceId: z.string().regex(/^\d+$/) }).strict();

export class InvoiceController {
  private readonly service: InvoiceService;
  constructor(service: InvoiceService) { this.service = service; }

  readonly upload: RequestHandler = async (request, response) => {
    const result = await this.service.upload(request.file ? {
      path: request.file.path, originalname: request.file.originalname,
      mimetype: request.file.mimetype, size: request.file.size,
    } : undefined);
    response.status(result.duplicate ? 200 : 201).json({ success: true, data: result, error: null });
  };

  readonly list: RequestHandler = async (_request, response) => {
    response.status(200).json({ success: true, data: await this.service.list(), error: null });
  };

  readonly detail: RequestHandler = async (request, response) => {
    response.status(200).json({ success: true, data: await this.service.detail(params.parse(request.params).invoiceId), error: null });
  };

  readonly extract: RequestHandler = async (request, response) => {
    const result = await this.service.extract(params.parse(request.params).invoiceId);
    response.status(200).json({ success: true, data: result, error: null });
  };

  readonly saveReview: RequestHandler = async (request, response) => {
    const result = await this.service.saveReview(params.parse(request.params).invoiceId, invoiceReviewSchema.parse(request.body));
    response.status(200).json({ success: true, data: result, error: null });
  };

  readonly verify: RequestHandler = async (request, response) => {
    const result = await this.service.verifyReview(params.parse(request.params).invoiceId);
    response.status(result.verified ? 200 : 422).json({ success: result.verified, data: result, error: result.verified ? null : {
      code: "INVOICE_REVIEW_HAS_DISCREPANCIES", message: "Invoice verification is blocked until every financial check passes.",
    } });
  };

  readonly reject: RequestHandler = async (request, response) => {
    const reason = typeof request.body?.reason === "string" ? request.body.reason.trim() : null;
    const result = await this.service.reject(params.parse(request.params).invoiceId, reason);
    response.status(200).json({ success: true, data: result, error: null });
  };

  readonly file: RequestHandler = async (request, response) => {
    const file = await this.service.file(params.parse(request.params).invoiceId);
    const asciiName = file.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\;]/g, "_");
    response.status(200).type(file.mediaType).set({
      "Content-Disposition": `inline; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    }).send(file.bytes);
  };
}
