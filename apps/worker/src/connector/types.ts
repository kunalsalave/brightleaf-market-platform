export type FileCategory = "TLOG" | "SHIFT" | "EOD" | "ACK" | "REJ" | "PRICELIST" | "UNSUPPORTED";
export type ArtifactStatus = "READ_SUCCESSFULLY" | "NEEDS_REVIEW" | "REJECTED";

export interface FileMetadata {
  category: FileCategory;
  format: "XML" | "JSON" | "UNKNOWN";
  schemaVersion: string | null;
  rawStoreId: string | null;
  businessDate: string | null;
  batchSequence: string | null;
}

export interface ParsedArtifact {
  metadata: FileMetadata;
  status: ArtifactStatus;
  message: string | null;
  transactionReferences: Array<{ storeId: string; deviceId: string | null; staffId: string | null; sequence: string; payload: string }>;
  transactions?: ParsedTlogTransaction[];
  transactionIssues?: ParsedTlogIssue[];
  summary?: ParsedSummary;
  priceList?: ParsedPriceList;
  changeResponse?: ParsedPriceChangeResponse;
}

export interface ParsedPriceListDepartment {
  code: string;
  name: string;
  defaultTaxGroup: string;
  minAge: number;
  sourcePayload: SourceXmlNode;
}

export interface ParsedPriceListTaxGroup {
  code: string;
  /** Exact decimal rate (for example, 0.080000 for an 8% rate). */
  rate: string;
  description: string;
  sourcePayload: SourceXmlNode;
}

export interface ParsedPriceListItem {
  code: string;
  variant: string;
  description: string;
  departmentCode: string;
  price: string;
  taxGroupCode: string;
  minAge: number;
  unit: string;
  containers: string;
  active: boolean;
  sourcePayload: SourceXmlNode;
}

export interface ParsedPriceList {
  storeId: string;
  exportedAtSource: string;
  schemaVersion: string;
  departments: ParsedPriceListDepartment[];
  taxGroups: ParsedPriceListTaxGroup[];
  items: ParsedPriceListItem[];
  sourcePayload: SourceXmlNode;
}

export interface ParsedPriceChangeItemResult {
  code: string;
  variant: string;
  action: "update" | "add" | "deactivate";
  result: "APPLIED" | "REJECTED";
  errorCode: string | null;
  message: string | null;
  sourcePayload: SourceXmlNode;
}

export interface ParsedPriceChangeResponse {
  type: "ACK" | "REJ";
  storeId: string;
  changeId: string;
  processedAtSource: string;
  result: "APPLIED" | "PARTIAL" | "REJECTED" | "ALREADY_APPLIED" | null;
  errorCode: string | null;
  message: string | null;
  items: ParsedPriceChangeItemResult[];
  sourcePayload: SourceXmlNode;
}

export interface ParsedSummaryPayment {
  ordinal: number;
  method: string;
  count: string | null;
  amount: string;
  sourcePayload: unknown;
}

export interface ParsedSummaryAccountCharge {
  ordinal: number;
  accountId: string;
  sequenceNo: string | null;
  amount: string;
  sourcePayload: unknown;
}

export interface ParsedSummaryDepartment {
  ordinal: number;
  code: string;
  name: string | null;
  quantity: string;
  amount: string;
  sourcePayload: unknown;
}

export interface ParsedSummaryTax {
  ordinal: number;
  code: string;
  taxableAmount: string;
  amount: string;
  sourcePayload: unknown;
}

export interface ParsedSummary {
  category: "SHIFT" | "EOD";
  rawStoreId: string;
  businessDate: string;
  shiftNo: string | null;
  closedAtSource: string;
  closedAtLocal: string | null;
  closedAtWithOffset: string | null;
  rawDeviceId: string | null;
  rawStaffId: string | null;
  openingFloat: string | null;
  countedCash: string | null;
  paymentTotals: ParsedSummaryPayment[];
  giftCardLoadCount: string | null;
  giftCardLoadAmount: string | null;
  cashDropCount: string | null;
  cashDropAmount: string | null;
  cashDropCancelledCount: string | null;
  exceptionValues: Record<string, string | null>;
  accountChargesPresent: boolean;
  accountCharges: ParsedSummaryAccountCharge[];
  departments: ParsedSummaryDepartment[];
  taxes: ParsedSummaryTax[];
  transactionCount: string | null;
  netSales: string | null;
  taxTotal: string | null;
  giftCardLoadTotal: string | null;
  grandTotal: string | null;
  sourcePayload: unknown;
}

export interface SourceXmlNode {
  name: string;
  attributes: Record<string, string>;
  text: string;
  children: SourceXmlNode[];
}

export interface ParsedTlogLine {
  lineNo: number;
  itemCode: string | null;
  variant: string | null;
  description: string | null;
  departmentCode: string | null;
  quantity: string;
  unitPrice: string;
  lineAmount: string;
  taxGroupCode: string | null;
  lineStatus: string | null;
  sourcePayload: SourceXmlNode;
}

export interface ParsedTlogTax {
  taxGroupCode: string;
  taxableAmount: string;
  taxAmount: string;
  sourcePayload: SourceXmlNode;
}

export interface ParsedTlogTender {
  tenderNo: number;
  tenderType: string;
  amount: string;
  rawAccountId: string | null;
  sourcePayload: SourceXmlNode;
}

export interface ParsedGiftCardLoad {
  loadNo: number;
  action: string;
  cardLast4: string | null;
  amount: string;
  sourcePayload: SourceXmlNode;
}

export interface ParsedTlogCashDrop {
  amount: string;
  status: "OK" | "CANCELLED";
  envelope: string | null;
  sourcePayload: SourceXmlNode;
}

export interface ParsedTlogTransaction {
  recordLocator: string;
  sourceSeq: string;
  eventType: "SALE" | "REFUND" | "NO_SALE" | "CASH_DROP";
  eventStatus: "COMPLETED" | "CANCELLED";
  rawStoreId: string;
  rawDeviceId: string;
  rawStaffId: string;
  shiftNo: string;
  startedAtLocal: string | null;
  endedAtLocal: string | null;
  originalSourceSeq: string | null;
  netAmount: string | null;
  taxAmount: string | null;
  giftCardLoadAmount: string | null;
  totalAmount: string | null;
  payloadSha256: Buffer;
  sourcePayload: SourceXmlNode;
  lines: ParsedTlogLine[];
  taxes: ParsedTlogTax[];
  tenders: ParsedTlogTender[];
  giftCardLoads: ParsedGiftCardLoad[];
  cashDrop: ParsedTlogCashDrop | null;
}

export interface ParsedTlogIssue {
  recordLocator: string;
  rawStoreId: string | null;
  rawSourceSeq: string | null;
  reason: string;
  payloadSha256: Buffer;
  sourcePayload: SourceXmlNode;
}

export interface XmlNode {
  name: string;
  attributes: Record<string, string>;
  children: XmlNode[];
  text: string;
}
