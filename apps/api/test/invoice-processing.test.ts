import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GoogleGenAI } from "@google/genai";
import { GeminiInvoiceExtractionProvider } from "../src/modules/ai/invoice-extractor.ts";
import { InvoiceService } from "../src/modules/ai/invoice.service.ts";
import { invoiceCandidateSchema, type InvoiceCandidate } from "../src/modules/ai/invoice-schema.ts";
import { invoiceCanBeVerified, verifyInvoice } from "../src/modules/ai/invoice-verification.ts";
import { parseEnvironment } from "../src/config/environment.ts";
import type { InvoiceRepository } from "../src/modules/ai/invoice.repository.ts";
import { ApiError } from "../src/utils/api-error.ts";

function field<T>(value: T | null, state: "READ" | "NOT_SHOWN" | "UNREADABLE" = value === null ? "NOT_SHOWN" : "READ") {
  return { value, confidence: value === null ? null : "HIGH" as const, state, sourceText: value === null ? null : String(value) };
}

function candidate(overrides: Partial<InvoiceCandidate> = {}): InvoiceCandidate {
  const line = {
    itemCode: field("SKU-1"), description: field("Coffee"), quantity: field("2"), unit: field("EA"), packDescription: field(""),
    unitPrice: field("10.00"), discount: field("0.00"), taxRate: field("0.00"), taxAmount: field("0.00"), lineTotal: field("20.00"),
    pageNumber: field(1), sourceLocator: field("page 1 row 1"), rawText: "Coffee 2 EA 10.00 20.00",
  };
  return {
    supplierName: field("Sample Supplier"), invoiceNumber: field("INV-1"), invoiceDate: field("2026-10-01"), dueDate: field(null),
    currencyCode: field(null), purchaseOrder: field(null), billTo: field("Brightleaf Market"), terms: field(null), subtotal: field("20.00"),
    totalDiscount: field("0.00"), totalTax: field("0.00"), totalFees: field("0.00"), totalAllowances: field("0.00"), grandTotal: field("20.00"),
    amountPaid: field(null), balanceDue: field(null), lines: [line], ...overrides,
  } as InvoiceCandidate;
}

test("invoice math uses exact decimals and identifies subtotal, tax, and grand-total mismatches", () => {
  const good = verifyInvoice({ supplierName:"Supplier",invoiceNumber:"I-1",invoiceDate:"2026-10-01",subtotal:"20.00",discount:"0.00",tax:"1.60",fees:"2.00",allowances:"0.00",total:"23.60",amountPaid:"10.00",balanceDue:"13.60" }, [
    {lineNo:1,description:"A",quantity:"2",unitPrice:"10.00",discount:"0.00",taxRate:"8.00",taxAmount:"1.60",lineTotal:"20.00"},
  ]);
  assert.ok(good.every((entry) => entry.state === "PASS"));
  const bad = verifyInvoice({ supplierName:"Supplier",invoiceNumber:"I-1",invoiceDate:"2026-10-01",subtotal:"20.00",discount:"0.00",tax:"1.50",fees:"2.00",allowances:"0.00",total:"23.60",amountPaid:null,balanceDue:null }, [
    {lineNo:1,description:"A",quantity:"2",unitPrice:"10.00",discount:"0.00",taxRate:"8.00",taxAmount:"1.60",lineTotal:"19.99"},
  ]);
  assert.ok(bad.some((entry) => entry.code === "SUBTOTAL" && entry.state === "MISMATCH"));
  assert.ok(bad.some((entry) => entry.code === "TAX_LINE_1" && entry.state === "PASS"));
  assert.ok(bad.some((entry) => entry.code === "GRAND_TOTAL" && entry.state === "MISMATCH"));
  assert.equal(invoiceCanBeVerified(bad), false);
});

test("missing invoice fields remain null and block human verification instead of becoming zero", () => {
  const checks = verifyInvoice({ supplierName:null,invoiceNumber:"I-2",invoiceDate:"2026-10-02",subtotal:"20.00",discount:null,tax:null,fees:null,allowances:null,total:"20.00",amountPaid:null,balanceDue:null }, [
    {lineNo:1,description:"A",quantity:"2",unitPrice:"10.00",discount:null,taxRate:null,taxAmount:null,lineTotal:"20.00"},
  ]);
  assert.ok(checks.some((entry) => entry.code === "GRAND_TOTAL" && entry.state === "NOT_CHECKED"));
  assert.ok(checks.some((entry) => entry.code === "TAX_TOTAL" && entry.state === "NOT_CHECKED"));
  assert.equal(invoiceCanBeVerified(checks), false);
});

test("structured invoice schema accepts nulls but rejects money supplied as numbers", () => {
  assert.equal(invoiceCandidateSchema.safeParse(candidate()).success, true);
  const invalid = { ...candidate(), subtotal: { ...field("20.00"), value: 20 } };
  assert.equal(invoiceCandidateSchema.safeParse(invalid).success, false);
});

test("Gemini extraction sends PDF inline and requests structured JSON output", async () => {
  let captured: unknown;
  const client = { models: { generateContent: async (input: unknown) => { captured = input; return { text: JSON.stringify(candidate()) }; } } } as unknown as Pick<GoogleGenAI, "models">;
  const provider = new GeminiInvoiceExtractionProvider("unit-test-key", "gemini-3.8-flash", client);
  const result = await provider.extract({ fileName:"invoice.pdf",mediaType:"application/pdf",bytes:Buffer.from("%PDF-test") });
  assert.equal(result.invoiceNumber.value, "INV-1");
  const request = captured as { contents: Array<{ parts: Array<Record<string, unknown>> }>; config: { responseMimeType: string; responseJsonSchema: unknown } };
  assert.deepEqual(request.contents[0]?.parts[0]?.inlineData, { mimeType: "application/pdf", data: Buffer.from("%PDF-test").toString("base64") });
  assert.equal(request.config.responseMimeType, "application/json");
  assert.ok(request.config.responseJsonSchema);
});

test("Gemini extraction sends image input and rejects malformed structured output", async () => {
  const imageClient = { models: { generateContent: async (input: { contents: Array<{ parts: Array<Record<string, unknown>> }> }) => {
    assert.deepEqual(input.contents[0]?.parts[0]?.inlineData, { mimeType: "image/jpeg", data: Buffer.from([0xff,0xd8,0xff]).toString("base64") });
    return { text: JSON.stringify(candidate()) };
  } } } as unknown as Pick<GoogleGenAI, "models">;
  await new GeminiInvoiceExtractionProvider("unit-test-key", "gemini-3.8-flash", imageClient).extract({ fileName:"invoice.jpg",mediaType:"image/jpeg",bytes:Buffer.from([0xff,0xd8,0xff]) });
  const invalidClient = { models: { generateContent: async () => ({ text: "{not json" }) } } as unknown as Pick<GoogleGenAI, "models">;
  await assert.rejects(() => new GeminiInvoiceExtractionProvider("unit-test-key", "gemini-3.8-flash", invalidClient).extract({ fileName:"invoice.pdf",mediaType:"application/pdf",bytes:Buffer.from("%PDF") }),
    (error: unknown) => error instanceof ApiError && error.code === "INVALID_GEMINI_RESPONSE");
});

test("missing Gemini configuration returns a clear server-side error without calling the API", async () => {
  const provider = new GeminiInvoiceExtractionProvider(undefined, "gemini-3.8-flash");
  await assert.rejects(() => provider.extract({ fileName:"invoice.pdf",mediaType:"application/pdf",bytes:Buffer.from("%PDF") }),
    (error: unknown) => error instanceof ApiError && error.code === "GEMINI_NOT_CONFIGURED" && !error.message.includes("API key"));
});

test("invoice upload verifies signatures, stores a unique safe copy, and deduplicates by SHA-256", async () => {
  const directory = await mkdtemp(join(tmpdir(), "brightleaf-invoice-"));
  const projectRoot = join(directory, "project");
  const uploadDirectory = join(projectRoot, "data", "runtime", "invoices");
  await mkdir(uploadDirectory, { recursive: true });
  const bytes = Buffer.from("%PDF-1.4 invoice bytes");
  const tempFile = join(directory, "upload.tmp"); await writeFile(tempFile, bytes);
  let existingHash: Buffer | null = null;
  const repository = {
    findByHash: async (hash: Buffer) => existingHash && existingHash.equals(hash) ? { id:"1",status:"UPLOADED",originalFileName:"invoice.pdf" } : null,
    createUploaded: async (_file: unknown) => { existingHash = createHash("sha256").update(bytes).digest(); return "1"; },
    detail: async (id: string) => ({ id, status:"UPLOADED" }),
  } as unknown as InvoiceRepository;
  const config = { projectRoot, invoiceUploadDirectory: uploadDirectory, geminiApiKey:undefined, geminiModel:"gemini-3.8-flash" } as ReturnType<typeof parseEnvironment>;
  const service = new InvoiceService(repository, { extract: async () => candidate() }, config);
  try {
    const first = await service.upload({ path:tempFile,originalname:"..\\invoice.pdf",mimetype:"application/pdf",size:bytes.length });
    assert.equal(first.duplicate, false);
    const names = await readdir(uploadDirectory);
    assert.equal(names.length, 1);
    assert.match(names[0]!, /^[0-9a-f-]{36}\.pdf$/i);
    assert.deepEqual(await readFile(join(uploadDirectory,names[0]!)), bytes);
    assert.equal(first.invoice?.status, "UPLOADED");
    const replayFile = join(directory, "replay.tmp"); await writeFile(replayFile, bytes);
    const replay = await service.upload({ path:replayFile,originalname:"invoice-copy.pdf",mimetype:"application/pdf",size:bytes.length });
    assert.equal(replay.duplicate, true);
    assert.equal((await readdir(uploadDirectory)).length, 1);
    const invalidFile = join(directory, "not-a-pdf.tmp"); await writeFile(invalidFile, Buffer.from("not a PDF"));
    await assert.rejects(() => service.upload({ path:invalidFile,originalname:"bad.pdf",mimetype:"application/pdf",size:9 }),
      (error: unknown) => error instanceof ApiError && error.code === "INVALID_INVOICE_CONTENT");
  } finally { await rm(directory,{recursive:true,force:true}); }
});

