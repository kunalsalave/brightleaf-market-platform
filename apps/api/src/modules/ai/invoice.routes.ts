import { Router } from "express";
import type { InvoiceController } from "./invoice.controller.ts";
import { createInvoiceUploadMiddleware } from "./invoice-upload.ts";
import type { AppConfig } from "../../config/environment.ts";

export function createInvoiceRouter(controller: InvoiceController, config: AppConfig): Router {
  const router = Router();
  const upload = createInvoiceUploadMiddleware(config.invoiceUploadDirectory);
  router.get("/", controller.list);
  router.post("/", upload, controller.upload);
  router.get("/:invoiceId/file", controller.file);
  router.post("/:invoiceId/extract", controller.extract);
  router.put("/:invoiceId/review", controller.saveReview);
  router.post("/:invoiceId/verify", controller.verify);
  router.post("/:invoiceId/reject", controller.reject);
  router.get("/:invoiceId", controller.detail);
  return router;
}
