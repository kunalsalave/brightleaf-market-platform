import type { RequestHandler } from "express";
import { businessQuestionBodySchema } from "./business-question.schema.ts";
import type { BusinessQuestionService } from "./business-question.service.ts";

export class BusinessQuestionController {
  private readonly service: BusinessQuestionService;
  constructor(service: BusinessQuestionService) { this.service = service; }
  readonly ask: RequestHandler = async (request, response) => {
    const body = businessQuestionBodySchema.parse(request.body);
    response.status(200).json({ success: true, data: await this.service.ask(body), error: null });
  };
}
