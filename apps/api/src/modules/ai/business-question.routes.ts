import { Router } from "express";
import type { BusinessQuestionController } from "./business-question.controller.ts";

export function createBusinessQuestionRouter(controller: BusinessQuestionController) {
  const router = Router();
  router.get("/status", controller.status);
  router.post("/", controller.ask);
  return router;
}
