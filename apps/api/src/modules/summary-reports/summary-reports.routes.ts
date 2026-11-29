import { Router } from "express";
import { z } from "zod";
import { validateRequest } from "../../middlewares/validate-request.ts";
import type { SummaryReportsController } from "./summary-reports.controller.ts";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Business date must be a valid calendar date.");
const filters = z.object({
  storeId: z.string().trim().min(1).max(32).optional(),
  businessDate: day.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict();
const details = z.object({ reportId: z.string().regex(/^[1-9]\d{0,18}$/).refine((value) => /^\d+$/.test(value) && BigInt(value) <= 9_223_372_036_854_775_807n) }).strict();

export function createSummaryReportsRouter(controller: SummaryReportsController): Router {
  const router = Router();
  router.get("/shifts", validateRequest(filters, "query"), controller.listShifts);
  router.get("/shifts/:reportId", validateRequest(details, "params"), controller.shiftDetails);
  router.get("/eod", validateRequest(filters, "query"), controller.listEod);
  router.get("/eod/:reportId", validateRequest(details, "params"), controller.eodDetails);
  return router;
}
