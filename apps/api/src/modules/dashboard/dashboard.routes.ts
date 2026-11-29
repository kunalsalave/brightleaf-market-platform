import { Router } from "express";
import { z } from "zod";
import { validateRequest } from "../../middlewares/validate-request.ts";
import type { DashboardController } from "./dashboard.controller.ts";

const businessDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Business date must be a valid calendar date.");

export const dashboardQuery = z.object({
  storeId: z.enum(["BL01", "BL02"]).optional(),
  businessDate: businessDate,
}).strict();

export function createDashboardRouter(controller: DashboardController): Router {
  const router = Router();
  router.get("/", validateRequest(dashboardQuery, "query"), controller.get);
  return router;
}
