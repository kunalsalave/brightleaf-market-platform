import type { RequestHandler } from "express";
import type { Logger } from "../utils/logger.ts";

export function requestLogger(logger: Logger): RequestHandler {
  return (request, response, next) => {
    const startedAt = performance.now();
    response.once("finish", () => {
      logger.info("HTTP request completed.", {
        method: request.method,
        statusCode: response.statusCode,
        durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
      });
    });
    next();
  };
}
