import type { RequestHandler } from "express";
import type { ConnectorService } from "./connector.service.ts";
import { connectorListQuery } from "./connector.routes.ts";

export class ConnectorController {
  private readonly service: ConnectorService;
  constructor(service: ConnectorService) { this.service = service; }

  readonly list: RequestHandler = async (request, response) => {
    const query = connectorListQuery.parse(request.query);
    const data = await this.service.list(query);
    response.status(200).json({ success: true, data, error: null });
  };

  readonly details: RequestHandler = async (request, response) => {
    const file = await this.service.details(String(request.params.artifactId));
    if (!file) {
      response.status(404).json({ success: false, data: null, error: { code: "CONNECTOR_FILE_NOT_FOUND", message: "The requested file record was not found." } });
      return;
    }
    response.status(200).json({ success: true, data: file, error: null });
  };
}
