import type { RequestHandler } from "express";
import { ApiError } from "../utils/api-error.ts";

export function corsMiddleware(allowedOrigins: string[]): RequestHandler {
  return (request, response, next) => {
    const origin = request.header("origin");
    if (!origin) return next();
    if (!allowedOrigins.includes(origin)) return next(new ApiError(403, "CORS_ORIGIN_DENIED", "This request origin is not allowed."));

    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
    response.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (request.method === "OPTIONS") return response.status(204).end();
    next();
  };
}
