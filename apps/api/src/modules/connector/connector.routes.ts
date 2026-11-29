import { Router } from "express";
import { z } from "zod";
import type { ConnectorController } from "./connector.controller.ts";
import { validateRequest } from "../../middlewares/validate-request.ts";

export const connectorListQuery = z.object({
  storeId: z.string().trim().min(1).max(32).optional(),
  status: z.enum(["READ_SUCCESSFULLY", "NEEDS_REVIEW", "REPEATED_FILE", "REJECTED"]).optional(),
  category: z.enum(["TLOG", "SHIFT", "EOD", "ACK", "REJ", "PRICELIST", "UNSUPPORTED"]).optional(),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict();
const detailsParams = z.object({ artifactId: z.string().regex(/^\d+$/) }).strict();

export function createConnectorRouter(controller: ConnectorController): Router {
  const router = Router();
  router.get("/files", validateRequest(connectorListQuery, "query"), controller.list);
  router.get("/files/:artifactId", validateRequest(detailsParams, "params"), controller.details);
  return router;
}
