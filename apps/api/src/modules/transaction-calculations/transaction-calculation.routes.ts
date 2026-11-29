import { Router } from "express";
import { z } from "zod";
import { validateRequest } from "../../middlewares/validate-request.ts";
import type { TransactionCalculationController } from "./transaction-calculation.controller.ts";

const paramsSchema = z.object({
  observationId: z.string().regex(/^[1-9]\d{0,18}$/).refine((value) => /^\d+$/.test(value) && BigInt(value) <= 9_223_372_036_854_775_807n),
}).strict();

export function createTransactionCalculationRouter(controller: TransactionCalculationController): Router {
  const router = Router();
  router.get("/:observationId/calculation", validateRequest(paramsSchema, "params"), controller.details);
  return router;
}
