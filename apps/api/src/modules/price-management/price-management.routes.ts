import { Router } from "express";
import { z } from "zod";
import { validateRequest } from "../../middlewares/validate-request.ts";
import type { PriceManagementController } from "./price-management.controller.ts";

const storeId = z.enum(["BL01", "BL02"]);
const status = z.enum(["DRAFT", "SUBMITTED", "PENDING", "APPLIED", "REJECTED", "NEEDS_REVIEW"]);
export const priceListQuery = z.object({ storeId: storeId.optional(), status: status.optional() }).strict();
export const catalogQuery = z.object({ storeId }).strict();
export const batchParams = z.object({ batchId: z.string().regex(/^\d+$/) }).strict();
export const draftBody = z.object({
  storeId,
  itemCode: z.string().min(1).max(64),
  variant: z.string().min(1).max(32),
  proposedPrice: z.string().regex(/^(?:0|[1-9]\d{0,2})\.\d{2}$/),
}).strict();

export function createPriceManagementRouter(controller: PriceManagementController): Router {
  const router = Router();
  router.get("/", validateRequest(priceListQuery, "query"), controller.list);
  router.get("/catalog", validateRequest(catalogQuery, "query"), controller.catalog);
  router.get("/:batchId", validateRequest(batchParams, "params"), controller.details);
  router.post("/drafts", validateRequest(draftBody), controller.createDraft);
  router.post("/:batchId/submit", validateRequest(batchParams, "params"), controller.submitDraft);
  return router;
}
