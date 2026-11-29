import { z } from "zod";

const confidence = z.enum(["HIGH", "MEDIUM", "LOW"]);
const fieldState = z.enum(["READ", "NOT_SHOWN", "UNREADABLE"]);
const field = <T extends z.ZodTypeAny>(value: T) => z.object({
  value: value.nullable(),
  confidence: confidence.nullable(),
  state: fieldState,
  sourceText: z.string().nullable(),
});

const money = z.string().regex(/^-?(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/);
const quantity = z.string().regex(/^(?:0|[1-9]\d{0,10})(?:\.\d{1,3})?$/);
const percent = z.string().regex(/^(?:0|[1-9]\d{0,2})(?:\.\d{1,6})?$/);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const invoiceCandidateSchema = z.object({
  supplierName: field(z.string()),
  invoiceNumber: field(z.string()),
  invoiceDate: field(date),
  dueDate: field(date),
  currencyCode: field(z.string().regex(/^[A-Z]{3}$/)),
  purchaseOrder: field(z.string()),
  billTo: field(z.string()),
  terms: field(z.string()),
  subtotal: field(money),
  totalDiscount: field(money),
  totalTax: field(money),
  totalFees: field(money),
  totalAllowances: field(money),
  grandTotal: field(money),
  amountPaid: field(money),
  balanceDue: field(money),
  lines: z.array(z.object({
    itemCode: field(z.string()),
    description: field(z.string()),
    quantity: field(quantity),
    unit: field(z.string()),
    packDescription: field(z.string()),
    unitPrice: field(money),
    discount: field(money),
    taxRate: field(percent),
    taxAmount: field(money),
    lineTotal: field(money),
    pageNumber: field(z.number().int().positive()),
    sourceLocator: field(z.string()),
    rawText: z.string().nullable(),
  })),
}).strict();

export type InvoiceCandidate = z.infer<typeof invoiceCandidateSchema>;

const nullableString = z.string().trim().max(500).nullable();
const reviewMoney = z.string().regex(/^-?(?:0|[1-9]\d{0,11})\.\d{2}$/).nullable();
const reviewQuantity = z.string().regex(/^(?:0|[1-9]\d{0,10})(?:\.\d{1,3})?$/).nullable();
const reviewTaxRate = z.string().regex(/^(?:0|[1-9]\d{0,2})(?:\.\d{1,6})?$/).nullable();

export const invoiceReviewSchema = z.object({
  reviewerRef: z.string().trim().max(120).nullable().optional(),
  reviewNotes: z.string().trim().max(2000).nullable().optional(),
  header: z.object({
    supplierName: nullableString,
    invoiceNumber: nullableString,
    storeId: z.enum(["BL01", "BL02"]).nullable(),
    invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    terms: nullableString,
    purchaseOrder: nullableString,
    currencyCode: z.string().regex(/^[A-Z]{3}$/).nullable(),
    subtotal: reviewMoney,
    discount: reviewMoney,
    tax: reviewMoney,
    fees: reviewMoney,
    allowances: reviewMoney,
    total: reviewMoney,
    amountPaid: reviewMoney,
    balanceDue: reviewMoney,
  }).strict(),
  lines: z.array(z.object({
    extractedLineId: z.string().regex(/^\d+$/),
    itemCode: nullableString,
    description: nullableString,
    quantity: reviewQuantity,
    unit: nullableString,
    packDescription: nullableString,
    unitPrice: reviewMoney,
    discount: reviewMoney,
    taxRate: reviewTaxRate,
    taxAmount: reviewMoney,
    lineTotal: reviewMoney,
    reviewNote: z.string().trim().max(1000).nullable().optional(),
  }).strict()).max(500),
}).strict();

export type InvoiceReviewInput = z.infer<typeof invoiceReviewSchema>;
