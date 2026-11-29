export type TransactionCalculationStatus =
  | "CALCULATED"
  | "NEEDS_REVIEW"
  | "EXCLUDED_CANCELLED"
  | "EXCLUDED_NON_SALE"
  | "EXCLUDED_IDENTICAL_REPLAY"
  | "EXCLUDED_CONFLICT";

export interface CalculationLineInput {
  lineNo: number;
  departmentCode: string | null;
  quantity: string;
  unitPrice: string;
  lineAmount: string;
  taxGroupCode: string | null;
  lineStatus: string | null;
}

export interface CalculationTaxInput {
  taxGroupCode: string;
  taxableAmount: string;
  taxAmount: string;
}

export interface CalculationTenderInput {
  tenderNo: number;
  tenderType: string;
  amount: string;
}

export interface CalculationGiftCardLoadInput {
  loadNo: number;
  amount: string;
}

export interface CalculationSourceIssueInput {
  issueId: string;
  issueType: "REJECTED" | "NEEDS_REVIEW";
  reason: string;
}

export interface TransactionCalculationInput {
  observationId: string;
  rawStoreId: string;
  sourceSeq: string;
  eventType: "SALE" | "REFUND" | "NO_SALE" | "CASH_DROP";
  eventStatus: "COMPLETED" | "CANCELLED";
  duplicateStatus: "FIRST_SEEN" | "IDENTICAL_REPLAY" | "CONFLICTING_PAYLOAD";
  reportedNetAmount: string | null;
  reportedTaxAmount: string | null;
  reportedGiftCardLoadAmount: string | null;
  reportedTotalAmount: string | null;
  lines: CalculationLineInput[];
  taxes: CalculationTaxInput[];
  tenders: CalculationTenderInput[];
  giftCardLoads: CalculationGiftCardLoadInput[];
  sourceIssues: CalculationSourceIssueInput[];
}

export interface CalculationIssue {
  code: string;
  key: string;
  severity: "WARNING" | "ERROR";
  message: string;
}

export interface TaxGroupCalculation {
  taxGroupCode: string;
  taxableBase: string;
  taxRate: string;
  calculatedTax: string;
  reportedTaxableAmount: string | null;
  reportedTaxAmount: string | null;
  taxDifference: string | null;
}

export interface TransactionCalculationResult {
  observationId: string;
  calculationStatus: TransactionCalculationStatus;
  includedInSales: boolean;
  netSales: string | null;
  taxTotal: string | null;
  giftCardLoadTotal: string | null;
  grandTotal: string | null;
  tenderTotal: string | null;
  tenderDifference: string | null;
  taxGroups: TaxGroupCalculation[];
  issues: CalculationIssue[];
}

export const TRANSACTION_CALCULATION_VERSION = "tlog-rules-v1";

const taxRates: Record<string, { numerator: bigint; denominator: bigint; decimal: string }> = {
  T0: { numerator: 0n, denominator: 1n, decimal: "0.000000" },
  T1: { numerator: 8n, denominator: 100n, decimal: "0.080000" },
  T2: { numerator: 95n, denominator: 1000n, decimal: "0.095000" },
};

function toMinorUnits(value: string, scale: number): bigint {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) throw new Error(`Invalid exact decimal value: ${value}.`);
  const fraction = match[3] ?? "";
  if (fraction.length > scale) throw new Error(`Decimal value exceeds ${scale} fractional digits.`);
  const factor = 10n ** BigInt(scale);
  const magnitude = BigInt(match[2]!) * factor + BigInt((fraction + "0".repeat(scale)).slice(0, scale) || "0");
  return match[1] === "-" ? -magnitude : magnitude;
}

function fromMinorUnits(value: bigint, scale = 2): string {
  const negative = value < 0n;
  const magnitude = negative ? -value : value;
  const factor = 10n ** BigInt(scale);
  const whole = magnitude / factor;
  const fraction = (magnitude % factor).toString().padStart(scale, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  const sign = numerator < 0n ? -1n : 1n;
  const magnitude = numerator < 0n ? -numerator : numerator;
  const quotient = magnitude / denominator;
  const remainder = magnitude % denominator;
  return sign * (quotient + (remainder * 2n >= denominator ? 1n : 0n));
}

function addIssue(issues: CalculationIssue[], code: string, key: string, message: string, severity: CalculationIssue["severity"] = "WARNING"): void {
  if (!issues.some((issue) => issue.code === code && issue.key === key)) issues.push({ code, key, severity, message });
}

function excluded(input: TransactionCalculationInput, status: TransactionCalculationStatus, code: string, message: string): TransactionCalculationResult {
  return {
    observationId: input.observationId,
    calculationStatus: status,
    includedInSales: false,
    netSales: null,
    taxTotal: null,
    giftCardLoadTotal: null,
    grandTotal: null,
    tenderTotal: null,
    tenderDifference: null,
    taxGroups: [],
    issues: [{ code, key: input.sourceSeq, severity: "WARNING", message }],
  };
}

export function calculateTransaction(input: TransactionCalculationInput): TransactionCalculationResult {
  if (input.duplicateStatus === "CONFLICTING_PAYLOAD") {
    return excluded(input, "EXCLUDED_CONFLICT", "CONFLICTING_TRANSACTION", "This sequence has different source payloads; no version was selected for sales calculations.");
  }
  if (input.duplicateStatus === "IDENTICAL_REPLAY") {
    return excluded(input, "EXCLUDED_IDENTICAL_REPLAY", "IDENTICAL_REPLAY", "This transaction repeats an identical store sequence and is excluded from totals to prevent double counting.");
  }
  if (input.eventStatus === "CANCELLED") {
    return excluded(input, "EXCLUDED_CANCELLED", "CANCELLED_TRANSACTION", "Cancelled transactions are excluded from sales calculations.");
  }
  if (input.eventType !== "SALE" && input.eventType !== "REFUND") {
    return excluded(input, "EXCLUDED_NON_SALE", "NON_SALE_EVENT", "No-sale and cash-drop events are not retail sales.");
  }

  const issues: CalculationIssue[] = [];
  for (const sourceIssue of input.sourceIssues) {
    addIssue(issues, "SOURCE_IMPORT_ISSUE", sourceIssue.issueId, sourceIssue.reason, sourceIssue.issueType === "REJECTED" ? "ERROR" : "WARNING");
  }
  const giftCardOnlySale = input.lines.length === 0
    && input.giftCardLoads.length > 0
    && input.reportedNetAmount !== null
    && toMinorUnits(input.reportedNetAmount, 2) === 0n
    && input.reportedTaxAmount !== null
    && toMinorUnits(input.reportedTaxAmount, 2) === 0n;
  if (input.lines.length === 0 && !giftCardOnlySale) {
    addIssue(issues, "MISSING_TRANSACTION_LINES", "lines", "No item lines were available; net sales cannot be calculated.", "ERROR");
  }

  const includedLines = input.lines.filter((line) => line.lineStatus !== "VOID");
  let netCents = 0n;
  const taxableBaseByGroup = new Map<string, bigint>();
  let taxComplete = true;

  for (const line of includedLines) {
    const lineCents = toMinorUnits(line.lineAmount, 2);
    netCents += lineCents;
    const quantityMilli = toMinorUnits(line.quantity, 3);
    const unitPriceCents = toMinorUnits(line.unitPrice, 2);
    const expectedLineCents = roundHalfUp(quantityMilli * unitPriceCents, 1000n);
    if (expectedLineCents !== lineCents) {
      addIssue(issues, "LINE_AMOUNT_MISMATCH", String(line.lineNo), `Line ${line.lineNo} source amount does not match quantity multiplied by unit price rounded half up.`);
    }
    if (!line.taxGroupCode) {
      taxComplete = false;
      addIssue(issues, "MISSING_TAX_GROUP", String(line.lineNo), `Line ${line.lineNo} has no tax group; transaction tax cannot be fully calculated.`, "ERROR");
      continue;
    }
    taxableBaseByGroup.set(line.taxGroupCode, (taxableBaseByGroup.get(line.taxGroupCode) ?? 0n) + lineCents);
  }

  const reportedTaxByGroup = new Map(input.taxes.map((tax) => [tax.taxGroupCode, tax]));
  const taxGroups: TaxGroupCalculation[] = [];
  let taxCents = 0n;
  for (const [taxGroupCode, baseCents] of taxableBaseByGroup) {
    const rate = taxRates[taxGroupCode];
    if (!rate) {
      taxComplete = false;
      addIssue(issues, "UNKNOWN_TAX_GROUP", taxGroupCode, `Tax group ${taxGroupCode} has no documented rate; its tax was not guessed.`, "ERROR");
      continue;
    }
    const calculatedTaxCents = roundHalfUp(baseCents * rate.numerator, rate.denominator);
    taxCents += calculatedTaxCents;
    const reported = reportedTaxByGroup.get(taxGroupCode);
    if (reported) reportedTaxByGroup.delete(taxGroupCode);
    const reportedBaseCents = reported ? toMinorUnits(reported.taxableAmount, 2) : null;
    const reportedTaxCents = reported ? toMinorUnits(reported.taxAmount, 2) : null;
    if (reportedBaseCents !== null && reportedBaseCents !== baseCents) {
      addIssue(issues, "TAXABLE_BASE_MISMATCH", taxGroupCode, `Reported taxable base for ${taxGroupCode} differs from the non-void source lines.`);
    }
    if (!reported) addIssue(issues, "SOURCE_TAX_GROUP_MISSING", taxGroupCode, `No source tax row was available for calculated tax group ${taxGroupCode}.`);
    if (reportedTaxCents !== null && reportedTaxCents !== calculatedTaxCents) {
      addIssue(issues, "SOURCE_TAX_MISMATCH", taxGroupCode, `Reported tax for ${taxGroupCode} differs from the calculated amount.`);
    }
    taxGroups.push({
      taxGroupCode,
      taxableBase: fromMinorUnits(baseCents),
      taxRate: rate.decimal,
      calculatedTax: fromMinorUnits(calculatedTaxCents),
      reportedTaxableAmount: reported?.taxableAmount ?? null,
      reportedTaxAmount: reported?.taxAmount ?? null,
      taxDifference: reportedTaxCents === null ? null : fromMinorUnits(calculatedTaxCents - reportedTaxCents),
    });
  }
  for (const [taxGroupCode] of reportedTaxByGroup) {
    addIssue(issues, "UNMATCHED_SOURCE_TAX_GROUP", taxGroupCode, `Source tax group ${taxGroupCode} has no matching non-void item lines.`);
  }

  const loadCents = input.giftCardLoads.reduce((total, load) => total + toMinorUnits(load.amount, 2), 0n);
  const tenderCents = input.tenders.reduce((total, tender) => total + toMinorUnits(tender.amount, 2), 0n);
  if (input.tenders.length === 0) addIssue(issues, "MISSING_TENDERS", "tenders", "No tender records were available; tender balance was not calculated.");
  if (input.reportedNetAmount !== null && toMinorUnits(input.reportedNetAmount, 2) !== netCents) {
    addIssue(issues, "SOURCE_NET_MISMATCH", "net", "Reported transaction net differs from the eligible non-void item lines.");
  }
  if (input.reportedTaxAmount !== null && taxComplete && toMinorUnits(input.reportedTaxAmount, 2) !== taxCents) {
    addIssue(issues, "SOURCE_TAX_TOTAL_MISMATCH", "tax", "Reported transaction tax differs from the sum of calculated tax groups.");
  }
  if (input.reportedGiftCardLoadAmount !== null && toMinorUnits(input.reportedGiftCardLoadAmount, 2) !== loadCents) {
    addIssue(issues, "SOURCE_GIFT_CARD_LOAD_MISMATCH", "giftCardLoads", "Reported gift-card loads differ from the recorded load details.");
  }

  const grandCents = taxComplete ? netCents + taxCents + loadCents : null;
  if (grandCents !== null && input.reportedTotalAmount !== null && toMinorUnits(input.reportedTotalAmount, 2) !== grandCents) {
    addIssue(issues, "SOURCE_TOTAL_MISMATCH", "total", "Reported transaction total differs from net sales, calculated tax, and gift-card loads.");
  }
  if (grandCents !== null && input.tenders.length > 0 && grandCents !== tenderCents) {
    addIssue(issues, "TENDER_TOTAL_MISMATCH", "tenders", "Calculated grand total differs from the sum of payment tenders.");
  }
  return {
    observationId: input.observationId,
    calculationStatus: issues.some((issue) => issue.severity === "ERROR") || issues.length ? "NEEDS_REVIEW" : "CALCULATED",
    includedInSales: true,
    netSales: input.lines.length === 0 && !giftCardOnlySale ? null : fromMinorUnits(netCents),
    taxTotal: taxComplete ? fromMinorUnits(taxCents) : null,
    giftCardLoadTotal: fromMinorUnits(loadCents),
    grandTotal: grandCents === null ? null : fromMinorUnits(grandCents),
    tenderTotal: input.tenders.length ? fromMinorUnits(tenderCents) : null,
    tenderDifference: grandCents === null || input.tenders.length === 0 ? null : fromMinorUnits(grandCents - tenderCents),
    taxGroups,
    issues,
  };
}
