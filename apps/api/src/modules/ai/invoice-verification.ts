export type CheckState = "PASS" | "MISMATCH" | "NOT_CHECKED";
export interface InvoiceCheck { code: string; label: string; state: CheckState; expected: string | null; actual: string | null; message: string }

function scaled(value: string, scale: number): bigint {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match || (match[3]?.length ?? 0) > scale) throw new Error("Invalid decimal supplied to invoice verification.");
  const fraction = (match[3] ?? "").padEnd(scale, "0");
  const amount = BigInt(match[2]!) * 10n ** BigInt(scale) + BigInt(fraction || "0");
  return match[1] === "-" ? -amount : amount;
}

function fromCents(value: bigint): string {
  const sign = value < 0n ? "-" : "";
  const absolute = value < 0n ? -value : value;
  return `${sign}${absolute / 100n}.${(absolute % 100n).toString().padStart(2, "0")}`;
}

function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  const sign = numerator < 0n ? -1n : 1n;
  const absolute = numerator < 0n ? -numerator : numerator;
  const quotient = absolute / denominator;
  const remainder = absolute % denominator;
  return sign * (quotient + (remainder * 2n >= denominator ? 1n : 0n));
}

export interface InvoiceFinancialHeader {
  supplierName: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  subtotal: string | null;
  discount: string | null;
  tax: string | null;
  fees: string | null;
  allowances: string | null;
  total: string | null;
  amountPaid: string | null;
  balanceDue: string | null;
}

export interface InvoiceFinancialLine {
  lineNo: number;
  description: string | null;
  quantity: string | null;
  unitPrice: string | null;
  discount: string | null;
  taxRate: string | null;
  taxAmount: string | null;
  lineTotal: string | null;
}

function check(code: string, label: string, expected: string | null, actual: string | null, message: string): InvoiceCheck {
  return { code, label, expected, actual, state: expected === null || actual === null ? "NOT_CHECKED" : expected === actual ? "PASS" : "MISMATCH", message };
}

export function verifyInvoice(header: InvoiceFinancialHeader, lines: InvoiceFinancialLine[]): InvoiceCheck[] {
  const checks: InvoiceCheck[] = [];
  const amountLines = lines.filter((line) => line.lineTotal !== null);
  const everyLineHasAmount = amountLines.length === lines.length && lines.length > 0;
  const lineSubtotal = everyLineHasAmount ? fromCents(amountLines.reduce((sum, line) => sum + scaled(line.lineTotal!, 2), 0n)) : null;
  checks.push(check("SUBTOTAL", "Item line amounts match the printed subtotal", header.subtotal, lineSubtotal,
    lineSubtotal === null ? "A line amount or subtotal is missing, so this check cannot be completed." : "The sum of extracted line totals is compared with the printed subtotal."));

  for (const line of lines) {
    if (line.quantity === null || line.unitPrice === null || line.lineTotal === null) {
      checks.push({ code: `LINE_${line.lineNo}`, label: `Line ${line.lineNo} quantity and price`, state: "NOT_CHECKED", expected: null, actual: line.lineTotal, message: "Quantity, unit price, or line total is missing." });
      continue;
    }
    const grossCents = roundHalfUp(scaled(line.quantity, 3) * scaled(line.unitPrice, 2), 1000n);
    const discountCents = line.discount === null ? null : scaled(line.discount, 2);
    const expectedCents = discountCents === null ? null : grossCents - discountCents;
    const actualCents = scaled(line.lineTotal, 2);
    checks.push(check(`LINE_${line.lineNo}`, `Line ${line.lineNo} quantity × price less discount`, expectedCents === null ? null : fromCents(expectedCents), fromCents(actualCents),
      expectedCents === null ? "Line discount information is missing, so the extension cannot be checked." : "Exact decimal multiplication and cent rounding were used."));
    if (line.taxRate !== null && line.taxAmount !== null) {
      const taxBase = discountCents === null ? null : grossCents - discountCents;
      const calculatedTax = taxBase === null ? null : fromCents(roundHalfUp(taxBase * scaled(line.taxRate, 6), 100n * 1_000_000n));
      checks.push(check(`TAX_LINE_${line.lineNo}`, `Line ${line.lineNo} printed tax matches its rate`, calculatedTax, line.taxAmount,
        calculatedTax === null ? "The taxable line amount is not available." : "Tax was calculated from the line amount after discount using exact decimal arithmetic."));
    }
  }

  const totalComponents = [header.subtotal, header.discount, header.tax, header.fees, header.allowances];
  const expectedTotal = totalComponents.every((value) => value !== null)
    ? fromCents(scaled(header.subtotal!, 2) - scaled(header.discount!, 2) + scaled(header.tax!, 2) + scaled(header.fees!, 2) - scaled(header.allowances!, 2))
    : null;
  checks.push(check("GRAND_TOTAL", "Subtotal, discounts, tax, fees, and allowances match the printed total", expectedTotal, header.total,
    expectedTotal === null || header.total === null ? "One or more printed total components are missing. No missing amount was assumed to be zero." : "The printed total components are compared without changing their source values."));

  const totalLineDiscount = lines.every((line) => line.discount !== null)
    ? fromCents(lines.reduce((sum, line) => sum + scaled(line.discount!, 2), 0n))
    : null;
  if (header.discount !== null && totalLineDiscount !== null) {
    checks.push(check("DISCOUNTS", "Line discounts match the printed discount total", header.discount, totalLineDiscount, "Printed discounts are compared exactly."));
  }
  const totalLineTax = lines.length > 0 && lines.every((line) => line.taxAmount !== null)
    ? fromCents(lines.reduce((sum, line) => sum + scaled(line.taxAmount!, 2), 0n))
    : null;
  if (header.tax !== null && totalLineTax !== null) {
    checks.push(check("TAX_TOTAL", "Line taxes match the printed tax total", header.tax, totalLineTax, "Printed tax amounts are compared exactly."));
  } else if (header.tax === null) {
    checks.push({ code: "TAX_TOTAL", label: "Printed tax total", state: "NOT_CHECKED", expected: null, actual: null, message: "No tax total was extracted. This does not mean the invoice is tax exempt." });
  }
  if (header.amountPaid !== null && header.balanceDue !== null && header.total !== null) {
    const expectedBalance = fromCents(scaled(header.total, 2) - scaled(header.amountPaid, 2));
    checks.push(check("BALANCE_DUE", "Total less amount paid matches the balance due", expectedBalance, header.balanceDue, "Payment and balance values are compared using exact cents."));
  }
  for (const [code, label, value] of [["SUPPLIER", "Supplier name", header.supplierName], ["INVOICE_NUMBER", "Invoice number", header.invoiceNumber], ["INVOICE_DATE", "Invoice date", header.invoiceDate], ["SUBTOTAL_FIELD", "Subtotal", header.subtotal], ["TOTAL_FIELD", "Grand total", header.total]] as const) {
    checks.push({ code, label, state: value === null || value.trim() === "" ? "NOT_CHECKED" : "PASS", expected: "present", actual: value, message: value ? "A value is available for human review." : "This required value is missing and needs human review." });
  }
  return checks;
}

export function invoiceCanBeVerified(checks: InvoiceCheck[]): boolean {
  return checks.every((entry) => entry.state === "PASS");
}
