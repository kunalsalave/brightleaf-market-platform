import { Router } from "express";
import { z } from "zod";
import { SystemController } from "../controllers/system.controller.ts";
import { validateRequest } from "../middlewares/validate-request.ts";

const noQueryParameters = z.object({}).strict();

export function createSystemRouter(controller: SystemController): Router {
  const router = Router();
  router.get("/health", validateRequest(noQueryParameters, "query"), controller.health);
  router.get("/version", validateRequest(noQueryParameters, "query"), controller.version);
  return router;
}
