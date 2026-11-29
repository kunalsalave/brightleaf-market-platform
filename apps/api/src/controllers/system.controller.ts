import type { RequestHandler } from "express";
import { apiVersion, applicationName } from "../constants/application.ts";
import type { SystemService } from "../services/system.service.ts";

export class SystemController {
  private readonly service: SystemService;

  constructor(service: SystemService) {
    this.service = service;
  }

  readonly health: RequestHandler = async (_request, response) => {
    const connected = await this.service.isDatabaseConnected();
    const data = {
      apiStatus: connected ? "ok" : "degraded",
      databaseConnectivity: connected ? "connected" : "unavailable",
      serverTimestamp: new Date().toISOString(),
    };
    response.status(connected ? 200 : 503).json({
      success: connected,
      data,
      error: connected ? null : { code: "DATABASE_UNAVAILABLE", message: "The database connection is unavailable." },
    });
  };

  readonly version: RequestHandler = (_request, response) => {
    response.status(200).json({
      success: true,
      data: { applicationName, apiVersion },
      error: null,
    });
  };
}
