import { createHash } from "node:crypto";
import { SaxesParser } from "saxes";
import { classifyFile } from "./classify.ts";
import type { ParsedArtifact, ParsedPriceChangeResponse, ParsedPriceList, ParsedPriceListDepartment, ParsedPriceListItem, ParsedPriceListTaxGroup, ParsedSummary, ParsedSummaryAccountCharge, ParsedSummaryDepartment, ParsedSummaryPayment, ParsedSummaryTax, ParsedTlogIssue, ParsedTlogTransaction, SourceXmlNode, XmlNode } from "./types.ts";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const child = (node: XmlNode, name: string) => node.children.filter((entry) => entry.name === name);
const required = (value: string | undefined, field: string) => {
  if (value === undefined || value.trim() === "") throw new Error(`Required ${field} is missing.`);
  return value;
};
function requireChildren(node: XmlNode, names: string[]): void {
  const missing = names.filter((name) => !node.children.some((childNode) => childNode.name === name));
  if (missing.length) throw new Error(`Required XML section(s) missing: ${missing.join(", ")}.`);
}
function validBusinessDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseXml(bytes: Buffer): XmlNode {
  const parser = new SaxesParser({ xmlns: false, fragment: false });
  const stack: XmlNode[] = [];
  let root: XmlNode | undefined;
  parser.on("doctype", () => { throw new Error("Document type declarations are not supported."); });
  parser.on("opentag", (tag) => {
    if (stack.length >= 64) throw new Error("XML nesting is deeper than the supported safety limit.");
    const node: XmlNode = { name: tag.name, attributes: Object.fromEntries(Object.entries(tag.attributes).map(([key, value]) => [key, String(value)])), children: [], text: "" };
    if (stack.length) stack.at(-1)!.children.push(node);
    else if (root) throw new Error("XML contains more than one root element.");
    else root = node;
    stack.push(node);
  });
  parser.on("text", (text) => { if (stack.length) stack.at(-1)!.text += text; });
  parser.on("closetag", () => { stack.pop(); });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  parser.write(decoder.decode(bytes)).close();
  if (!root) throw new Error("XML root element is missing.");
  return root;
}

function stringifyNode(node: XmlNode): string {
  return JSON.stringify(canonicalNode(node));
}

function canonicalNode(node: XmlNode): unknown[] {
  return [node.name, Object.entries(node.attributes).sort(([a], [b]) => a.localeCompare(b)), node.text.trim(), node.children.map(canonicalNode)];
}

function sourceNode(node: XmlNode): SourceXmlNode {
  return {
    name: node.name,
    attributes: { ...node.attributes },
    text: node.text.trim(),
    children: node.children.map(sourceNode),
  };
}

function integer(value: string | undefined, field: string, min = 0, max = 2_147_483_647): number {
  const raw = required(value, field);
  if (!/^\d+$/.test(raw)) throw new Error(`${field} must be a whole number.`);
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) throw new Error(`${field} is outside the supported whole-number range.`);
  return parsed;
}

function bigintText(value: string | undefined, field: string, positive = false): string {
  const raw = required(value, field);
  if (!/^\d+$/.test(raw)) throw new Error(`${field} must be a non-negative whole number.`);
  const parsed = BigInt(raw);
  if (parsed > 9_223_372_036_854_775_807n || (positive && parsed === 0n)) throw new Error(`${field} is outside the supported database integer range.`);
  return raw;
}

function decimal(value: string | undefined, field: string, scale: number): string {
  const raw = required(value, field);
  const expression = scale === 3 ? /^-?\d{1,11}(?:\.\d{1,3})?$/ : /^-?\d{1,12}(?:\.\d{1,2})?$/;
  if (!expression.test(raw)) throw new Error(`${field} must be an exact decimal with no more than ${scale} fractional digits.`);
  return raw;
}

function localTimestamp(value: string | undefined, field: string): string | null {
  if (value === undefined || value === "") return null;
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(value);
  if (!match || !validBusinessDate(match[1]!) || Number(match[2]) > 23 || Number(match[3]) > 59 || Number(match[4]) > 59) {
    throw new Error(`${field} must use the observed local YYYY-MM-DD HH:mm:ss format.`);
  }
  return value;
}

function optionalXmlDecimal(value: string | undefined, field: string, scale = 2): string | null {
  return value === undefined ? null : decimal(value, field, scale);
}

function xmlChildren(node: XmlNode, parent: string, name: string): XmlNode[] {
  const container = child(node, parent)[0];
  return container ? child(container, name) : [];
}

function xmlSummaryPayments(root: XmlNode): ParsedSummaryPayment[] {
  return xmlChildren(root, "Tenders", "Tender").map((entry, index) => ({
    ordinal: index + 1,
    method: required(entry.attributes.type, "tender type"),
    count: entry.attributes.count === undefined ? null : String(integer(entry.attributes.count, "tender count")),
    amount: decimal(entry.attributes.amount, "tender amount", 2),
    sourcePayload: sourceNode(entry),
  }));
}

function xmlSummaryCharges(root: XmlNode): { present: boolean; values: ParsedSummaryAccountCharge[] } {
  const section = child(root, "AccountCharges")[0];
  return {
    present: Boolean(section),
    values: section ? child(section, "Charge").map((entry, index) => ({
      ordinal: index + 1,
      accountId: required(entry.attributes.account, "account charge account"),
      sequenceNo: entry.attributes.seq === undefined ? null : bigintText(entry.attributes.seq, "account charge sequence"),
      amount: decimal(entry.attributes.amount, "account charge amount", 2),
      sourcePayload: sourceNode(entry),
    })) : [],
  };
}

function parseXmlSummary(root: XmlNode, category: "SHIFT" | "EOD"): ParsedSummary {
  const storeId = required(root.attributes.storeId, "storeId");
  const businessDate = required(root.attributes.businessDate, "businessDate");
  if (!validBusinessDate(businessDate)) throw new Error("Business date must use a valid YYYY-MM-DD date.");
  const closedAtSource = required(root.attributes.closed, "closed");
  const closedAtLocal = localTimestamp(closedAtSource, "summary close time");
  if (!closedAtLocal) throw new Error("Summary close time is missing.");
  const giftCards = child(root, "GiftCards")[0];
  const cashDrops = child(root, "CashDrops")[0];
  const exceptions = child(root, "Exceptions")[0];
  const cash = child(root, "Cash")[0];
  const totals = child(root, "Totals")[0];
  const accountCharges = xmlSummaryCharges(root);
  const departments: ParsedSummaryDepartment[] = child(child(root, "Departments")[0] ?? { name: "", attributes: {}, children: [], text: "" }, "Department").map((entry, index) => ({
    ordinal: index + 1,
    code: required(entry.attributes.code, "department code"),
    name: entry.attributes.name ?? null,
    quantity: decimal(entry.attributes.qty, "department quantity", 3),
    amount: decimal(entry.attributes.amount, "department amount", 2),
    sourcePayload: sourceNode(entry),
  }));
  const taxes: ParsedSummaryTax[] = child(child(root, "Taxes")[0] ?? { name: "", attributes: {}, children: [], text: "" }, "Tax").map((entry, index) => ({
    ordinal: index + 1,
    code: required(entry.attributes.group, "tax group"),
    taxableAmount: decimal(entry.attributes.taxable, "taxable amount", 2),
    amount: decimal(entry.attributes.amount, "tax amount", 2),
    sourcePayload: sourceNode(entry),
  }));
  const exceptionValues: Record<string, string | null> = {
    lineVoids: exceptions?.attributes.lineVoids ?? null,
    lineVoidAmount: optionalXmlDecimal(exceptions?.attributes.lineVoidAmount, "line void amount"),
    cancelledTransactions: exceptions?.attributes.cancelledTransactions ?? null,
    cancelledAmount: optionalXmlDecimal(exceptions?.attributes.cancelledAmount, "cancelled amount"),
    refunds: exceptions?.attributes.refunds ?? null,
    refundAmount: optionalXmlDecimal(exceptions?.attributes.refundAmount, "refund amount"),
    noSales: exceptions?.attributes.noSales ?? null,
  };
  for (const key of ["lineVoids", "cancelledTransactions", "refunds", "noSales"] as const) {
    if (exceptionValues[key] !== null && !/^\d+$/.test(exceptionValues[key]!)) throw new Error(`Summary ${key} must be a non-negative whole number.`);
  }
  return {
    category,
    rawStoreId: storeId,
    businessDate,
    shiftNo: category === "SHIFT" ? required(root.attributes.shiftNo, "shiftNo") : null,
    closedAtSource,
    closedAtLocal,
    closedAtWithOffset: null,
    rawDeviceId: null,
    rawStaffId: null,
    openingFloat: optionalXmlDecimal(cash?.attributes.openingFloat, "opening float"),
    countedCash: optionalXmlDecimal(cash?.attributes.countedCash, "counted cash"),
    paymentTotals: xmlSummaryPayments(root),
    giftCardLoadCount: giftCards?.attributes.loadCount === undefined ? null : String(integer(giftCards.attributes.loadCount, "gift card load count")),
    giftCardLoadAmount: optionalXmlDecimal(giftCards?.attributes.loadAmount, "gift card load amount"),
    cashDropCount: cashDrops?.attributes.count === undefined ? null : String(integer(cashDrops.attributes.count, "cash drop count")),
    cashDropAmount: optionalXmlDecimal(cashDrops?.attributes.amount, "cash drop amount"),
    cashDropCancelledCount: cashDrops?.attributes.cancelledCount === undefined ? null : String(integer(cashDrops.attributes.cancelledCount, "cancelled cash drop count")),
    exceptionValues,
    accountChargesPresent: accountCharges.present,
    accountCharges: accountCharges.values,
    departments,
    taxes,
    transactionCount: totals?.attributes.transactions === undefined ? null : String(integer(totals.attributes.transactions, "transaction count")),
    netSales: optionalXmlDecimal(totals?.attributes.netSales, "net sales"),
    taxTotal: optionalXmlDecimal(totals?.attributes.tax, "total tax"),
    giftCardLoadTotal: optionalXmlDecimal(totals?.attributes.giftCardLoads, "gift card loads total"),
    grandTotal: optionalXmlDecimal(totals?.attributes.grandTotal, "grand total"),
    sourcePayload: sourceNode(root),
  };
}

function jsonObject(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${field} must be an object.`);
  return value as Record<string, unknown>;
}

function jsonArray(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${field} must be a list.`);
  return value;
}

function jsonString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${field} must be a non-empty string.`);
  return value;
}

function jsonCount(value: unknown, field: string): string {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error(`${field} must be a non-negative safe whole number.`);
  return String(value);
}

function minorToDecimal(value: unknown, field: string): string {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new Error(`${field} must be a safe integer number of minor units.`);
  const amount = BigInt(value);
  const negative = amount < 0n;
  const magnitude = negative ? -amount : amount;
  return `${negative ? "-" : ""}${magnitude / 100n}.${(magnitude % 100n).toString().padStart(2, "0")}`;
}

function jsonQuantity(value: unknown, field: string): string {
  if (typeof value !== "string") throw new Error(`${field} must be a decimal string.`);
  return decimal(value, field, 3);
}

function jsonTimestamp(value: unknown): { source: string; local: string | null; offset: string | null } {
  const source = jsonString(value, "closedAt");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(source) || Number.isNaN(Date.parse(source))) {
    throw new Error("closedAt must be a valid ISO timestamp with an explicit UTC offset.");
  }
  return { source, local: null, offset: source };
}

function parseJsonSummary(json: Record<string, unknown>, category: "SHIFT" | "EOD"): ParsedSummary {
  const rawStoreId = jsonString(json.store, "store");
  const businessDate = jsonString(json.businessDay, "businessDay");
  if (!validBusinessDate(businessDate)) throw new Error("Business date must use a valid YYYY-MM-DD date.");
  const closedAt = jsonTimestamp(json.closedAt);
  const payments: ParsedSummaryPayment[] = jsonArray(json.payments, "payments").map((value, index) => {
    const payment = jsonObject(value, `payments[${index}]`);
    return { ordinal: index + 1, method: jsonString(payment.method, "payment method"), count: payment.count === undefined ? null : jsonCount(payment.count, "payment count"), amount: minorToDecimal(payment.amountMinor, "payment amountMinor"), sourcePayload: payment };
  });
  const giftCards = jsonObject(json.giftCards, "giftCards");
  const cashDrops = jsonObject(json.cashDrops, "cashDrops");
  const exceptions = jsonObject(json.exceptions, "exceptions");
  const exceptionValues: Record<string, string | null> = {};
  for (const [target, source, isMoney] of [
    ["lineVoids", "lineVoids", false], ["lineVoidAmount", "lineVoidAmountMinor", true],
    ["cancelledTransactions", "cancelledTransactions", false], ["cancelledAmount", "cancelledAmountMinor", true],
    ["refunds", "refunds", false], ["refundAmount", "refundAmountMinor", true], ["noSales", "noSales", false],
  ] as const) {
    const value = exceptions[source];
    exceptionValues[target] = value === undefined ? null : isMoney ? minorToDecimal(value, `exceptions.${source}`) : jsonCount(value, `exceptions.${source}`);
  }
  const accountChargesPresent = Object.hasOwn(json, "accountCharges");
  const accountCharges: ParsedSummaryAccountCharge[] = accountChargesPresent
    ? jsonArray(json.accountCharges, "accountCharges").map((value, index) => {
      const charge = jsonObject(value, `accountCharges[${index}]`);
      return { ordinal: index + 1, accountId: jsonString(charge.accountId, "accountId"), sequenceNo: charge.sequenceNo === undefined ? null : jsonCount(charge.sequenceNo, "sequenceNo"), amount: minorToDecimal(charge.amountMinor, "account charge amountMinor"), sourcePayload: charge };
    }) : [];
  const summary: ParsedSummary = {
    category, rawStoreId, businessDate,
    shiftNo: category === "SHIFT" ? jsonCount(json.shiftNo, "shiftNo") : null,
    closedAtSource: closedAt.source, closedAtLocal: closedAt.local, closedAtWithOffset: closedAt.offset,
    rawDeviceId: null, rawStaffId: null,
    openingFloat: null, countedCash: null,
    paymentTotals: payments,
    giftCardLoadCount: jsonCount(giftCards.loads, "giftCards.loads"),
    giftCardLoadAmount: minorToDecimal(giftCards.loadAmountMinor, "giftCards.loadAmountMinor"),
    cashDropCount: jsonCount(cashDrops.count, "cashDrops.count"),
    cashDropAmount: minorToDecimal(cashDrops.amountMinor, "cashDrops.amountMinor"),
    cashDropCancelledCount: jsonCount(cashDrops.cancelled, "cashDrops.cancelled"),
    exceptionValues, accountChargesPresent, accountCharges, departments: [], taxes: [],
    transactionCount: null, netSales: null, taxTotal: null, giftCardLoadTotal: null, grandTotal: null,
    sourcePayload: json,
  };
  if (category === "SHIFT") {
    const cash = jsonObject(json.cash, "cash");
    summary.openingFloat = minorToDecimal(cash.openingFloatMinor, "cash.openingFloatMinor");
    summary.countedCash = minorToDecimal(cash.countedMinor, "cash.countedMinor");
  } else {
    summary.departments = jsonArray(json.departments, "departments").map((value, index) => {
      const department = jsonObject(value, `departments[${index}]`);
      return { ordinal: index + 1, code: jsonString(department.department, "department"), name: typeof department.name === "string" ? department.name : null, quantity: jsonQuantity(department.quantity, "department quantity"), amount: minorToDecimal(department.amountMinor, "department amountMinor"), sourcePayload: department };
    });
    summary.taxes = jsonArray(json.taxes, "taxes").map((value, index) => {
      const tax = jsonObject(value, `taxes[${index}]`);
      return { ordinal: index + 1, code: jsonString(tax.code, "tax code"), taxableAmount: minorToDecimal(tax.taxableMinor, "taxableMinor"), amount: minorToDecimal(tax.taxMinor, "taxMinor"), sourcePayload: tax };
    });
    const totals = jsonObject(json.totals, "totals");
    summary.transactionCount = jsonCount(totals.transactions, "totals.transactions");
    summary.netSales = minorToDecimal(totals.netMinor, "totals.netMinor");
    summary.taxTotal = minorToDecimal(totals.taxMinor, "totals.taxMinor");
    summary.giftCardLoadTotal = minorToDecimal(totals.giftCardLoadsMinor, "totals.giftCardLoadsMinor");
    summary.grandTotal = minorToDecimal(totals.grandMinor, "totals.grandMinor");
  }
  return summary;
}

function parseTlogTransaction(node: XmlNode, index: number, rawStoreId: string): ParsedTlogTransaction {
  const sourcePayload = sourceNode(node);
  const payloadSha256 = createHash("sha256").update(stringifyNode(node)).digest();
  const eventType = required(node.attributes.type, "transaction type");
  const eventStatus = required(node.attributes.status, "transaction status");
  if (!["SALE", "REFUND", "NO_SALE", "CASH_DROP"].includes(eventType)) throw new Error(`Unsupported transaction type: ${eventType}.`);
  if (!["COMPLETED", "CANCELLED"].includes(eventStatus)) throw new Error(`Unsupported transaction status: ${eventStatus}.`);
  const rawDeviceId = required(node.attributes.device, "transaction device");
  const rawStaffId = required(node.attributes.staff, "transaction staff");
  const shiftNo = required(node.attributes.shift, "transaction shift");
  const lines = child(node, "ItemLine").map((line) => ({
    lineNo: integer(line.attributes.line, "item line number", 1),
    itemCode: line.attributes.itemCode ?? null,
    variant: line.attributes.variant ?? null,
    description: line.attributes.desc ?? null,
    departmentCode: line.attributes.dept ?? null,
    quantity: decimal(line.attributes.qty, "item quantity", 3),
    unitPrice: decimal(line.attributes.unitPrice, "item unit price", 2),
    lineAmount: decimal(line.attributes.amount, "item amount", 2),
    taxGroupCode: line.attributes.taxGroup ?? null,
    lineStatus: line.attributes.status ?? null,
    sourcePayload: sourceNode(line),
  }));
  if (new Set(lines.map((line) => line.lineNo)).size !== lines.length) throw new Error("Item line numbers must be unique within a transaction.");
  const taxes = child(node, "Tax").map((tax) => ({
    taxGroupCode: required(tax.attributes.group, "tax group"),
    taxableAmount: decimal(tax.attributes.taxable, "taxable amount", 2),
    taxAmount: decimal(tax.attributes.amount, "tax amount", 2),
    sourcePayload: sourceNode(tax),
  }));
  if (new Set(taxes.map((tax) => tax.taxGroupCode)).size !== taxes.length) throw new Error("Tax groups must be unique within a transaction.");
  const tenders = child(node, "Tender").map((tender, tenderIndex) => ({
    tenderNo: integer(String(tenderIndex + 1), "tender number", 1, 32_767),
    tenderType: required(tender.attributes.type, "tender type"),
    amount: decimal(tender.attributes.amount, "tender amount", 2),
    rawAccountId: tender.attributes.account ?? null,
    sourcePayload: sourceNode(tender),
  }));
  const giftCardLoads = child(node, "GiftCardLine").map((gift, giftIndex) => {
    const action = required(gift.attributes.action, "gift card action");
    if (action !== "LOAD") throw new Error(`Unsupported gift card action: ${action}.`);
    return {
      loadNo: integer(gift.attributes.line ?? String(giftIndex + 1), "gift card load number", 1, 32_767),
      action,
      cardLast4: gift.attributes.cardLast4 ?? null,
      amount: decimal(gift.attributes.amount, "gift card load amount", 2),
      sourcePayload: sourceNode(gift),
    };
  });
  if (new Set(giftCardLoads.map((load) => load.loadNo)).size !== giftCardLoads.length) throw new Error("Gift card load line numbers must be unique within a transaction.");
  const cashDrops = child(node, "CashDrop");
  if (cashDrops.length > 1) throw new Error("More than one CashDrop element is not supported for a transaction.");
  const cashDrop = cashDrops[0] ? (() => {
    const status = required(cashDrops[0]!.attributes.status, "cash drop status");
    if (status !== "OK" && status !== "CANCELLED") throw new Error(`Unsupported cash drop status: ${status}.`);
    return {
      amount: decimal(cashDrops[0]!.attributes.amount, "cash drop amount", 2),
      status: status as "OK" | "CANCELLED",
      envelope: cashDrops[0]!.attributes.envelope ?? null,
      sourcePayload: sourceNode(cashDrops[0]!),
    };
  })() : null;
  if (eventType === "CASH_DROP" && !cashDrop) throw new Error("A CASH_DROP transaction must contain its CashDrop details.");
  const total = child(node, "Total")[0];
  if ((eventType === "SALE" || eventType === "REFUND") && !total) throw new Error(`${eventType} transaction is missing Total details.`);
  if (child(node, "Total").length > 1) throw new Error("A transaction cannot contain multiple Total elements.");
  if (eventType === "REFUND" && lines.some((line) => !line.lineAmount.startsWith("-"))) {
    throw new Error("Refund item amounts must be negative according to the documented business rule.");
  }
  if (eventType === "REFUND" && tenders.some((tender) => !tender.amount.startsWith("-"))) {
    throw new Error("Refund tender amounts must be negative according to the documented business rule.");
  }
  const original = node.attributes.originalSeq === undefined ? null : bigintText(node.attributes.originalSeq, "original transaction sequence", true);
  return {
    recordLocator: `Transaction[${index + 1}]`,
    sourceSeq: bigintText(node.attributes.seq, "transaction sequence", true),
    eventType: eventType as ParsedTlogTransaction["eventType"],
    eventStatus: eventStatus as ParsedTlogTransaction["eventStatus"],
    rawStoreId,
    rawDeviceId,
    rawStaffId,
    shiftNo,
    startedAtLocal: localTimestamp(node.attributes.start, "transaction start"),
    endedAtLocal: localTimestamp(node.attributes.end, "transaction end"),
    originalSourceSeq: original,
    netAmount: total ? decimal(total.attributes.net, "transaction net amount", 2) : null,
    taxAmount: total ? decimal(total.attributes.tax, "transaction tax amount", 2) : null,
    giftCardLoadAmount: total ? decimal(total.attributes.giftCardLoads, "transaction gift card load amount", 2) : null,
    totalAmount: total ? decimal(total.attributes.total, "transaction total amount", 2) : null,
    payloadSha256,
    sourcePayload,
    lines,
    taxes,
    tenders,
    giftCardLoads,
    cashDrop,
  };
}

function filenameStoreId(fileName: string): string | null {
  const baseName = fileName.slice(0, fileName.lastIndexOf("."));
  return baseName.split("_")[1] ?? null;
}

function priceListRate(value: string | undefined): string {
  const raw = required(value, "tax group ratePercent");
  if (!/^\d{1,3}\.\d{2}$/.test(raw)) throw new Error("Tax group ratePercent must use two decimal places.");
  const [whole, fraction] = raw.split(".");
  const percentBasisPoints = BigInt(whole!) * 100n + BigInt(fraction!);
  const rateUnits = percentBasisPoints * 100n;
  return `${rateUnits / 1_000_000n}.${String(rateUnits % 1_000_000n).padStart(6, "0")}`;
}

function parsePriceList(root: XmlNode): ParsedPriceList {
  const storeId = required(root.attributes.storeId, "storeId");
  const exportedAtSource = required(root.attributes.exported, "exported");
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(exportedAtSource)) throw new Error("Price list exported time must use the observed YYYY-MM-DD HH:mm:ss format.");
  const schemaVersion = required(root.attributes.formatVersion, "formatVersion");
  const departmentsNode = child(root, "Departments")[0];
  const taxesNode = child(root, "TaxGroups")[0];
  const itemsNode = child(root, "Items")[0];
  if (!departmentsNode || !taxesNode || !itemsNode) throw new Error("Price list must contain Departments, TaxGroups, and Items sections.");

  const departments: ParsedPriceListDepartment[] = child(departmentsNode, "Department").map((node) => ({
    code: required(node.attributes.code, "department code"),
    name: required(node.attributes.name, "department name"),
    defaultTaxGroup: required(node.attributes.defaultTaxGroup, "department defaultTaxGroup"),
    minAge: integer(node.attributes.minAge, "department minAge"),
    sourcePayload: sourceNode(node),
  }));
  const taxGroups: ParsedPriceListTaxGroup[] = child(taxesNode, "TaxGroup").map((node) => ({
    code: required(node.attributes.code, "tax group code"),
    rate: priceListRate(node.attributes.ratePercent),
    description: required(node.attributes.description, "tax group description"),
    sourcePayload: sourceNode(node),
  }));
  const items: ParsedPriceListItem[] = child(itemsNode, "Item").map((node) => {
    const price = required(node.attributes.price, "item price");
    if (!/^\d{1,3}\.\d{2}$/.test(price) || price === "0.00" || BigInt(price.replace(".", "")) > 99_999n) {
      throw new Error("Item price must be greater than 0 and no more than 999.99 with exactly two decimal places.");
    }
    const active = required(node.attributes.active, "item active");
    if (active !== "Y" && active !== "N") throw new Error("Item active must be Y or N.");
    return {
      code: required(node.attributes.code, "item code"),
      variant: required(node.attributes.variant, "item variant"),
      description: required(node.attributes.description, "item description"),
      departmentCode: required(node.attributes.dept, "item dept"),
      price,
      taxGroupCode: required(node.attributes.taxGroup, "item taxGroup"),
      minAge: integer(node.attributes.minAge, "item minAge"),
      unit: required(node.attributes.unit, "item unit"),
      containers: decimal(node.attributes.containers, "item containers", 3),
      active: active === "Y",
      sourcePayload: sourceNode(node),
    };
  });
  const departmentKeys = new Set<string>();
  for (const department of departments) {
    if (departmentKeys.has(department.code)) throw new Error(`Duplicate department code ${department.code} in price list.`);
    departmentKeys.add(department.code);
  }
  const taxKeys = new Set<string>();
  for (const tax of taxGroups) {
    if (taxKeys.has(tax.code)) throw new Error(`Duplicate tax group code ${tax.code} in price list.`);
    taxKeys.add(tax.code);
  }
  const itemKeys = new Set<string>();
  for (const item of items) {
    const key = `${item.code}\u0000${item.variant}`;
    if (itemKeys.has(key)) throw new Error(`Duplicate item code and variant ${item.code}/${item.variant} in price list.`);
    itemKeys.add(key);
    if (!departmentKeys.has(item.departmentCode)) throw new Error(`Item ${item.code}/${item.variant} references unknown department ${item.departmentCode}.`);
    if (!taxKeys.has(item.taxGroupCode)) throw new Error(`Item ${item.code}/${item.variant} references unknown tax group ${item.taxGroupCode}.`);
  }
  for (const department of departments) {
    if (!taxKeys.has(department.defaultTaxGroup)) throw new Error(`Department ${department.code} references unknown default tax group ${department.defaultTaxGroup}.`);
  }
  return { storeId, exportedAtSource, schemaVersion, departments, taxGroups, items, sourcePayload: sourceNode(root) };
}

function parsePriceChangeResponse(root: XmlNode, type: "ACK" | "REJ"): ParsedPriceChangeResponse {
  const storeId = required(root.attributes.storeId, "storeId");
  const changeId = required(root.attributes.changeId, "changeId");
  const processedAtSource = required(root.attributes.processed, "processed");
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(processedAtSource)) throw new Error("Hub response processed time must use the observed YYYY-MM-DD HH:mm:ss format.");
  if (type === "REJ") return {
    type, storeId, changeId, processedAtSource, result: "REJECTED",
    errorCode: required(root.attributes.errorCode, "errorCode"), message: required(root.attributes.message, "message"),
    items: [], sourcePayload: sourceNode(root),
  };
  const rawResult = required(root.attributes.result, "result");
  if (!(rawResult === "APPLIED" || rawResult === "PARTIAL" || rawResult === "REJECTED" || rawResult === "ALREADY_APPLIED")) {
    throw new Error(`Unsupported ChangeAck result ${rawResult}.`);
  }
  const items = child(root, "ItemResult").map((node) => {
    const action = required(node.attributes.action, "item result action");
    const result = required(node.attributes.result, "item result result");
    if (!(action === "update" || action === "add" || action === "deactivate")) throw new Error(`Unsupported item result action ${action}.`);
    if (!(result === "APPLIED" || result === "REJECTED")) throw new Error(`Unsupported item result result ${result}.`);
    return {
      code: required(node.attributes.code, "item result code"),
      variant: node.attributes.variant ?? "",
      action: action as "update" | "add" | "deactivate",
      result: result as "APPLIED" | "REJECTED",
      errorCode: node.attributes.errorCode ?? null,
      message: node.attributes.message ?? null,
      sourcePayload: sourceNode(node),
    };
  });
  return { type, storeId, changeId, processedAtSource, result: rawResult, errorCode: null, message: null, items, sourcePayload: sourceNode(root) };
}

function parseXmlFile(fileName: string, bytes: Buffer): ParsedArtifact {
  const metadata = classifyFile(fileName);
  const root = parseXml(bytes);
  const expectedRoots: Record<string, string> = { TLOG: "TransactionLog", SHIFT: "ShiftClose", EOD: "EndOfDay", ACK: "ChangeAck", REJ: "ChangeReject", PRICELIST: "PriceList" };
  const expected = expectedRoots[metadata.category];
  if (!expected || root.name !== expected) throw new Error(`File name and XML content do not match the supported ${metadata.category} format.`);
  metadata.rawStoreId = root.attributes.storeId ?? null;
  metadata.schemaVersion = root.attributes.formatVersion ?? null;
  metadata.businessDate = root.attributes.businessDate ?? null;
  metadata.batchSequence = root.attributes.batchSeq ?? null;
  const notes: string[] = [];
  if (metadata.rawStoreId && filenameStoreId(fileName) !== metadata.rawStoreId) notes.push("The store ID in the file name does not match the store ID inside the file.");
  if (["TLOG", "SHIFT", "EOD", "PRICELIST"].includes(metadata.category) && metadata.schemaVersion !== "2.1") notes.push("This XML format version is not present in the supplied supported sample set.");
  const references: ParsedArtifact["transactionReferences"] = [];
  const transactions: ParsedTlogTransaction[] = [];
  const transactionIssues: ParsedTlogIssue[] = [];
  let summary: ParsedSummary | undefined;
  let priceList: ParsedPriceList | undefined;
  let changeResponse: ParsedPriceChangeResponse | undefined;
  if (metadata.category === "TLOG") {
    required(root.attributes.storeId, "storeId");
    required(root.attributes.businessDate, "businessDate");
    if (!validBusinessDate(root.attributes.businessDate)) throw new Error("Business date must use a valid YYYY-MM-DD date.");
    required(root.attributes.batchSeq, "batchSeq");
    const declaredCount = Number(required(root.attributes.recordCount, "recordCount"));
    if (!Number.isInteger(declaredCount) || declaredCount < 0) throw new Error("recordCount must be a non-negative whole number.");
    const sourceTransactions = child(root, "Transaction");
    if (declaredCount !== sourceTransactions.length) throw new Error("The transaction count does not match the file header.");
    for (const [index, transaction] of sourceTransactions.entries()) {
      const rawPayload = sourceNode(transaction);
      const payloadSha256 = createHash("sha256").update(stringifyNode(transaction)).digest();
      try {
        const parsedTransaction = parseTlogTransaction(transaction, index, root.attributes.storeId!);
        references.push({ storeId: parsedTransaction.rawStoreId, deviceId: parsedTransaction.rawDeviceId, staffId: parsedTransaction.rawStaffId === "0" ? null : parsedTransaction.rawStaffId, sequence: parsedTransaction.sourceSeq, payload: stringifyNode(transaction) });
        transactions.push(parsedTransaction);
      } catch (error) {
        transactionIssues.push({
          recordLocator: `Transaction[${index + 1}]`,
          rawStoreId: root.attributes.storeId ?? null,
          rawSourceSeq: transaction.attributes.seq ?? null,
          reason: error instanceof Error ? error.message.slice(0, 1000) : "Transaction record could not be mapped.",
          payloadSha256,
          sourcePayload: rawPayload,
        });
      }
    }
    if (transactionIssues.length) notes.push(`${transactionIssues.length} transaction record(s) need review because their fields could not be mapped.`);
  } else if (metadata.category === "SHIFT" || metadata.category === "EOD") {
    required(root.attributes.storeId, "storeId");
    required(root.attributes.businessDate, "businessDate");
    if (!validBusinessDate(root.attributes.businessDate)) throw new Error("Business date must use a valid YYYY-MM-DD date.");
    required(root.attributes.closed, "closed");
    if (metadata.category === "SHIFT") {
      required(root.attributes.shiftNo, "shiftNo");
      requireChildren(root, ["Cash", "CashDrops", "Exceptions", "GiftCards", "Tenders"]);
      summary = parseXmlSummary(root, "SHIFT");
    } else {
      requireChildren(root, ["CashDrops", "Departments", "Exceptions", "GiftCards", "Taxes", "Tenders", "Totals"]);
      summary = parseXmlSummary(root, "EOD");
    }
  } else if (metadata.category === "ACK") {
    changeResponse = parsePriceChangeResponse(root, "ACK");
  } else if (metadata.category === "REJ") {
    changeResponse = parsePriceChangeResponse(root, "REJ");
  } else {
    priceList = parsePriceList(root);
  }
  return {
    metadata,
    status: notes.length ? "NEEDS_REVIEW" : "READ_SUCCESSFULLY",
    message: notes.join(" ") || null,
    transactionReferences: references,
    ...(summary ? { summary } : {}),
    ...(priceList ? { priceList } : {}),
    ...(changeResponse ? { changeResponse } : {}),
    ...(metadata.category === "TLOG" ? { transactions, transactionIssues } : {}),
  };
}

function parseJsonFile(fileName: string, bytes: Buffer): ParsedArtifact {
  const metadata = classifyFile(fileName);
  if (metadata.category === "TLOG") throw new Error("JSON transaction logs are not enabled because the supplied specification does not define their complete structure.");
  const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("JSON content must be an object.");
  const json = value as Record<string, unknown>;
  if (metadata.category === "SHIFT" && json.schema !== "shift/3.0") throw new Error("Unsupported shift summary schema.");
  if (metadata.category === "EOD" && json.schema !== "endofday/3.0") throw new Error("Unsupported end-of-day summary schema.");
  if (metadata.category !== "SHIFT" && metadata.category !== "EOD") throw new Error("This file type does not support JSON format.");
  if (typeof json.store !== "string" || typeof json.businessDay !== "string" || !validBusinessDate(json.businessDay)) throw new Error("Store or valid business date is missing from the summary.");
  const requiredFields = metadata.category === "SHIFT"
    ? ["shiftNo", "closedAt", "payments", "giftCards", "cashDrops", "exceptions", "cash"]
    : ["closedAt", "departments", "taxes", "payments", "giftCards", "cashDrops", "exceptions", "totals"];
  if (requiredFields.some((field) => !(field in json))) throw new Error("The summary is missing a required field from its documented structure.");
  const arrayFields = metadata.category === "SHIFT" ? ["payments"] : ["departments", "taxes", "payments"];
  if (arrayFields.some((field) => !Array.isArray(json[field]))) throw new Error("A summary list field has an unsupported structure.");
  const objectFields = metadata.category === "SHIFT" ? ["giftCards", "cashDrops", "exceptions", "cash"] : ["giftCards", "cashDrops", "exceptions", "totals"];
  if (objectFields.some((field) => typeof json[field] !== "object" || json[field] === null || Array.isArray(json[field]))) throw new Error("A summary total field has an unsupported structure.");
  if ("accountCharges" in json && !Array.isArray(json.accountCharges)) throw new Error("Account charges have an unsupported structure.");
  metadata.rawStoreId = json.store;
  metadata.businessDate = json.businessDay;
  metadata.schemaVersion = typeof json.schema === "string" ? json.schema : null;
  const summary = parseJsonSummary(json, metadata.category);
  const filenameStore = filenameStoreId(fileName);
  const mismatch = filenameStore !== metadata.rawStoreId;
  return {
    metadata,
    status: mismatch ? "NEEDS_REVIEW" : "READ_SUCCESSFULLY",
    message: mismatch ? "The store ID in the file name does not match the store ID inside the file." : null,
    transactionReferences: [],
    summary,
  };
}

export function parseArtifact(fileName: string, bytes: Buffer): ParsedArtifact {
  if (bytes.length > MAX_FILE_BYTES) {
    const metadata = classifyFile(fileName);
    return { metadata, status: "REJECTED", message: "File exceeds the supported 10 MB safety limit.", transactionReferences: [] };
  }
  try {
    const metadata = classifyFile(fileName);
    if (metadata.category === "UNSUPPORTED") return { metadata, status: "REJECTED", message: "File name or file type is not supported by the exchange format.", transactionReferences: [] };
    return metadata.format === "XML" ? parseXmlFile(fileName, bytes) : parseJsonFile(fileName, bytes);
  } catch (error) {
    return { metadata: classifyFile(fileName), status: "REJECTED", message: error instanceof Error ? error.message.slice(0, 1000) : "File could not be parsed.", transactionReferences: [] };
  }
}
