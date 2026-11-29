import type { RequestHandler } from "express";
import type { ZodType } from "zod";

type RequestPart = "body" | "params" | "query";

export function validateRequest(schema: ZodType, part: RequestPart = "body"): RequestHandler {
  return (request, _response, next) => {
    try {
      schema.parse(request[part]);
      next();
    } catch (error) {
      next(error);
    }
  };
}
