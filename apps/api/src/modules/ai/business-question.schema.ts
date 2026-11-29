import { z } from "zod";

const validDate = (value: string) => {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month! - 1 && date.getUTCDate() === day;
};
const businessDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(validDate);

export const businessQuestionBodySchema = z.object({
  question: z.string().trim().min(3).max(1000),
  storeId: z.enum(["all", "BL01", "BL02"]).optional(),
  businessDate: businessDateSchema.optional(),
}).strict();

export const businessQuestionIntentSchema = z.object({
  topic: z.enum(["SALES", "TENDERS", "REFUNDS", "GIFT_CARD_LOADS", "DEPARTMENTS", "TAX_GROUPS", "RECONCILIATION", "DATA_COVERAGE", "PRICE_LIST", "PRICE_CHANGES", "UNSUPPORTED"]),
  storeId: z.enum(["BL01", "BL02"]).nullable(),
  businessDate: businessDateSchema.nullable(),
  departmentCode: z.string().trim().min(1).max(20).nullable(),
  taxGroupCode: z.enum(["T0", "T1", "T2"]).nullable(),
  itemCode: z.string().trim().min(1).max(80).nullable(),
  priceStatus: z.enum(["DRAFT", "SUBMITTED", "PENDING", "APPLIED", "REJECTED", "NEEDS_REVIEW"]).nullable(),
}).strict();

export type BusinessQuestionBody = z.infer<typeof businessQuestionBodySchema>;
export type BusinessQuestionIntent = z.infer<typeof businessQuestionIntentSchema>;
