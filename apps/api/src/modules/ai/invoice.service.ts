import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, extname, relative, resolve, sep } from "node:path";
import type { AppConfig } from "../../config/environment.ts";
import { ApiError } from "../../utils/api-error.ts";
import { InvoiceRepository } from "./invoice.repository.ts";
import type { InvoiceExtractionProvider } from "./invoice-extractor.ts";
import type { InvoiceReviewInput } from "./invoice-schema.ts";
import { verifyInvoice } from "./invoice-verification.ts";

export interface IncomingInvoiceFile { path: string; originalname: string; mimetype: string; size: number }

function detectType(bytes: Buffer): "application/pdf" | "image/jpeg" | "image/png" | null {
  if (bytes.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return "image/png";
  return null;
}

function safeDisplayName(input: string): string {
  const name = basename(input.replaceAll("\\", "/")).replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 240);
  return name || "invoice";
}

function checkDate(value: string | null, label: string) {
  if (value === null) return;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new ApiError(502, "INVALID_GEMINI_RESPONSE", `The extracted ${label} is not a valid calendar date. Review the source document.`);
  }
}

export class InvoiceService {
  private readonly repository: InvoiceRepository;
  private readonly provider: InvoiceExtractionProvider;
  private readonly config: AppConfig;

  constructor(repository: InvoiceRepository, provider: InvoiceExtractionProvider, config: AppConfig) {
    this.repository = repository;
    this.provider = provider;
    this.config = config;
  }

  async upload(input: IncomingInvoiceFile | undefined) {
    if (!input) throw new ApiError(400, "INVOICE_FILE_REQUIRED", "Choose an invoice file to upload.");
    const temporaryPath = resolve(input.path);
    let permanentPath: string | undefined;
    try {
      const bytes = await readFile(temporaryPath);
      if (bytes.length === 0) throw new ApiError(400, "EMPTY_INVOICE_FILE", "The selected invoice file is empty.");
      if (bytes.length > 20 * 1024 * 1024) throw new ApiError(413, "INVOICE_FILE_TOO_LARGE", "Invoice files must be 20 MB or smaller.");
      const mediaType = detectType(bytes);
      const extension = extname(input.originalname).toLowerCase();
      const matchingExtension = mediaType === "application/pdf" ? extension === ".pdf"
        : mediaType === "image/jpeg" ? [".jpg", ".jpeg"].includes(extension)
          : mediaType === "image/png" ? extension === ".png" : false;
      if (!mediaType || !matchingExtension || mediaType !== input.mimetype.toLowerCase()) {
        throw new ApiError(415, "INVALID_INVOICE_CONTENT", "The file content does not match its PDF, JPG, JPEG, or PNG file type.");
      }
      const sha256 = createHash("sha256").update(bytes).digest();
      const duplicate = await this.repository.findByHash(sha256);
      if (duplicate) return { invoice: await this.repository.detail(duplicate.id), duplicate: true };

      const storedName = `${randomUUID()}${extension}`;
      await mkdir(this.config.invoiceUploadDirectory, { recursive: true });
      permanentPath = resolve(this.config.invoiceUploadDirectory, storedName);
      await copyFile(temporaryPath, permanentPath, constants.COPYFILE_EXCL);
      const storedFilePath = relative(this.config.projectRoot, permanentPath).split(sep).join("/");
      const invoiceId = await this.repository.createUploaded({
        originalFileName: safeDisplayName(input.originalname), storedFilePath, mediaType,
        byteLength: bytes.length, sha256, categoryFormat: mediaType === "application/pdf" ? "PDF" : mediaType === "image/jpeg" ? "JPEG" : "PNG",
      });
      return { invoice: await this.repository.detail(invoiceId), duplicate: false };
    } catch (error) {
      if (permanentPath) await unlink(permanentPath).catch(() => undefined);
      if (isUniqueViolation(error)) {
        const bytes = await readFile(temporaryPath).catch(() => Buffer.alloc(0));
        if (bytes.length) {
          const duplicate = await this.repository.findByHash(createHash("sha256").update(bytes).digest());
          if (duplicate) return { invoice: await this.repository.detail(duplicate.id), duplicate: true };
        }
      }
      throw error;
    } finally {
      await unlink(temporaryPath).catch(() => undefined);
    }
  }

  async list() { return this.repository.list(); }

  async detail(invoiceId: string) {
    const detail = await this.repository.detail(invoiceId);
    if (!detail) throw new ApiError(404, "INVOICE_NOT_FOUND", "Invoice was not found.");
    const { storedFilePath: _privatePath, ...safeDetail } = detail;
    return safeDetail;
  }

  async extract(invoiceId: string) {
    if (!this.config.geminiApiKey) throw new ApiError(503, "GEMINI_NOT_CONFIGURED", "Invoice extraction is unavailable. Configure GEMINI_API_KEY in the local .env file, then restart the API.");
    const attempt = await this.repository.beginExtraction(invoiceId, this.config.geminiModel);
    if (!attempt) throw new ApiError(404, "INVOICE_NOT_FOUND", "Invoice was not found.");
    const filePath = resolve(this.config.projectRoot, attempt.storedFilePath);
    const rel = relative(this.config.invoiceUploadDirectory, filePath);
    if (!rel || rel === ".." || rel.startsWith(`..${sep}`)) {
      await this.repository.failExtraction(invoiceId, attempt.extractionId, "INVALID_FILE_REFERENCE", "Stored invoice path is outside the invoice runtime directory.");
      throw new ApiError(500, "INVALID_FILE_REFERENCE", "Stored invoice file could not be accessed safely.");
    }
    try {
      const bytes = await readFile(filePath);
      const candidate = await this.provider.extract({ fileName: attempt.fileName, mediaType: attempt.mediaType, bytes });
      checkDate(candidate.invoiceDate.value, "invoice date");
      checkDate(candidate.dueDate.value, "due date");
      const checks = verifyInvoice({
        supplierName: candidate.supplierName.value,
        invoiceNumber: candidate.invoiceNumber.value,
        invoiceDate: candidate.invoiceDate.value,
        subtotal: candidate.subtotal.value,
        discount: candidate.totalDiscount.value,
        tax: candidate.totalTax.value,
        fees: candidate.totalFees.value,
        allowances: candidate.totalAllowances.value,
        total: candidate.grandTotal.value,
        amountPaid: candidate.amountPaid.value,
        balanceDue: candidate.balanceDue.value,
      }, candidate.lines.map((line, index) => ({
        lineNo: index + 1,
        description: line.description.value,
        quantity: line.quantity.value,
        unitPrice: line.unitPrice.value,
        discount: line.discount.value,
        taxRate: line.taxRate.value,
        taxAmount: line.taxAmount.value,
        lineTotal: line.lineTotal.value,
      })));

      const duplicateInvoice = await this.repository.findDuplicateInvoiceNumber(invoiceId, candidate.supplierName.value, candidate.invoiceNumber.value);
      if (duplicateInvoice) {
        checks.push({
          code: "DUPLICATE_INVOICE_NUMBER",
          label: "Duplicate invoice check",
          state: "MISMATCH",
          expected: "unique",
          actual: `duplicate of invoice #${duplicateInvoice.id}`,
          message: `Supplier "${candidate.supplierName.value}" invoice #${candidate.invoiceNumber.value} already exists on invoice #${duplicateInvoice.id} (${duplicateInvoice.fileName}).`,
        });
      } else if (candidate.supplierName.value && candidate.invoiceNumber.value) {
        checks.push({
          code: "DUPLICATE_INVOICE_NUMBER",
          label: "Duplicate invoice check",
          state: "PASS",
          expected: "unique",
          actual: "unique",
          message: "No other active invoice was found with the same supplier name and invoice number.",
        });
      } else {
        checks.push({
          code: "DUPLICATE_INVOICE_NUMBER",
          label: "Duplicate invoice check",
          state: "NOT_CHECKED",
          expected: "unique",
          actual: null,
          message: "Supplier name or invoice number is missing, so duplicate detection cannot be completed.",
        });
      }

      const status = await this.repository.saveExtraction(invoiceId, attempt.extractionId, candidate, checks, this.config.geminiModel);
      return this.detail(invoiceId).then((invoice) => ({ invoice, status }));
    } catch (error) {
      const apiError = error instanceof ApiError ? error : new ApiError(502, "INVOICE_EXTRACTION_FAILED", "The extraction service could not read this invoice. Retry later or review the document manually.");
      await this.repository.failExtraction(invoiceId, attempt.extractionId, apiError.code, apiError.message);
      throw apiError;
    }
  }

  async saveReview(invoiceId: string, input: InvoiceReviewInput) {
    const detail = await this.repository.saveReview(invoiceId, input);
    if (!detail) throw new ApiError(404, "INVOICE_NOT_FOUND", "Invoice was not found.");
    return this.detail(invoiceId);
  }

  async verifyReview(invoiceId: string) {
    const result = await this.repository.verifyReview(invoiceId);
    if (!result) throw new ApiError(404, "INVOICE_NOT_FOUND", "Invoice was not found.");
    return result;
  }

  async reject(invoiceId: string, reason?: string | null) {
    const detail = await this.repository.reject(invoiceId, reason);
    if (!detail) throw new ApiError(404, "INVOICE_NOT_FOUND", "Invoice was not found.");
    return detail;
  }

  async file(invoiceId: string) {
    const reference = await this.repository.fileReference(invoiceId);
    if (!reference) throw new ApiError(404, "INVOICE_NOT_FOUND", "Invoice was not found.");
    const fileName = basename(reference.path);
    const path = resolve(this.config.invoiceUploadDirectory, fileName);
    const rel = relative(this.config.invoiceUploadDirectory, path);
    if (rel !== fileName || rel.startsWith(`..${sep}`)) throw new ApiError(500, "INVALID_FILE_REFERENCE", "Stored invoice file could not be accessed safely.");
    try { return { bytes: await readFile(path), mediaType: reference.mediaType as string, fileName: reference.fileName as string }; }
    catch { throw new ApiError(404, "INVOICE_FILE_NOT_FOUND", "The stored invoice file could not be found."); }
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === "23505";
}
