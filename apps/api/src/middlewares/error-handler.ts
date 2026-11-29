import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { ApiError } from "../utils/api-error.ts";
import type { Logger } from "../utils/logger.ts";

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, request, response, _next) => {
    if (response.headersSent) return;

    if (error instanceof ZodError) {
      response.status(400).json({ success: false, data: null, error: { code: "INVALID_REQUEST", message: "The request contains invalid values." } });
      return;
    }

    const apiError = error instanceof ApiError ? error : null;
    const statusCode = apiError?.statusCode ?? 500;
    const code = apiError?.code ?? "INTERNAL_SERVER_ERROR";
    const message = apiError?.message ?? "An unexpected error occurred.";

    logger[statusCode >= 500 ? "error" : "warn"]("API request failed.", {
      method: request.method,
      statusCode,
      code,
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    response.status(statusCode).json({ success: false, data: null, error: { code, message } });
  };
}
