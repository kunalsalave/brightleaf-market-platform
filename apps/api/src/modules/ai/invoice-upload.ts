import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import multer, { MulterError } from "multer";
import type { RequestHandler } from "express";
import { ApiError } from "../../utils/api-error.ts";

const maxInvoiceBytes = 20 * 1024 * 1024;
const acceptedTypes = new Map<string, string[]>([
  [".pdf", ["application/pdf"]],
  [".jpg", ["image/jpeg"]],
  [".jpeg", ["image/jpeg"]],
  [".png", ["image/png"]],
]);

export function createInvoiceUploadMiddleware(uploadDirectory: string): RequestHandler {
  const stagingDirectory = resolve(uploadDirectory, ".staging");
  const upload = multer({
    storage: multer.diskStorage({
      destination: (_request, _file, callback) => {
        void mkdir(stagingDirectory, { recursive: true }).then(
          () => callback(null, stagingDirectory),
          (error: Error) => callback(error, stagingDirectory),
        );
      },
      filename: (_request, _file, callback) => callback(null, `${randomUUID()}.upload`),
    }),
    limits: { fileSize: maxInvoiceBytes, files: 1, fields: 0, parts: 1 },
    fileFilter: (_request, file, callback) => {
      const types = acceptedTypes.get(file.originalname.slice(file.originalname.lastIndexOf(".")).toLowerCase());
      if (!types || !types.includes(file.mimetype.toLowerCase())) {
        callback(new ApiError(415, "UNSUPPORTED_INVOICE_FILE", "Upload a PDF, JPG, JPEG, or PNG invoice file."));
        return;
      }
      callback(null, true);
    },
  }).single("file");

  return (request, response, next) => upload(request, response, (error: unknown) => {
    if (error instanceof MulterError && error.code === "LIMIT_FILE_SIZE") {
      next(new ApiError(413, "INVOICE_FILE_TOO_LARGE", "Invoice files must be 20 MB or smaller."));
      return;
    }
    if (error instanceof MulterError) {
      next(new ApiError(400, "INVALID_INVOICE_UPLOAD", "Choose one invoice file and try again."));
      return;
    }
    next(error);
  });
}
