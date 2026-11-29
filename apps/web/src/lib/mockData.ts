export type DemoFileStatus = "Processed" | "Flagged" | "Rejected" | "Duplicate";

export interface DemoFile {
  id: string;
  name: string;
  store: string;
  type: string;
  date: string;
  records: string;
  status: DemoFileStatus;
  note: string;
}

export const salesTrend = [
  { day: "01", value: 36 },
  { day: "02", value: 48 },
  { day: "03", value: 41 },
  { day: "04", value: 58 },
  { day: "05", value: 53 },
  { day: "06", value: 68 },
  { day: "07", value: 61 },
  { day: "08", value: 74 },
  { day: "09", value: 65 },
  { day: "10", value: 82 },
  { day: "11", value: 76 },
  { day: "12", value: 93 },
];

export const demoFiles: DemoFile[] = [
  {
    id: "f-1",
    name: "TLOG_BL01_000061.xml",
    store: "BL01 Riverside",
    type: "Transaction log",
    date: "Oct 14, 2026 · 8:42 AM",
    records: "42 records",
    status: "Processed",
    note: "All records parsed successfully.",
  },
  {
    id: "f-2",
    name: "EOD_BL01_20261014.json",
    store: "BL01 Riverside",
    type: "End of day",
    date: "Oct 14, 2026 · 8:31 AM",
    records: "1 summary",
    status: "Flagged",
    note: "Summary is awaiting transaction coverage review.",
  },
  {
    id: "f-3",
    name: "ACK_BL02_CHG-20261014-0004.xml",
    store: "BL02 Old Town",
    type: "Price acknowledgement",
    date: "Oct 14, 2026 · 8:18 AM",
    records: "3 item results",
    status: "Processed",
    note: "Two changes applied; one item was rejected.",
  },
  {
    id: "f-4",
    name: "TLOG_BL01_000060.xml",
    store: "BL01 Riverside",
    type: "Transaction log",
    date: "Oct 14, 2026 · 8:02 AM",
    records: "38 records",
    status: "Duplicate",
    note: "Repeated sequence IDs need review before comparison.",
  },
  {
    id: "f-5",
    name: "REJ_BL01_CHG-20261014-0003.xml",
    store: "BL01 Riverside",
    type: "Price rejection",
    date: "Oct 14, 2026 · 7:46 AM",
    records: "1 file",
    status: "Rejected",
    note: "The hub rejected the submitted change file.",
  },
];

export const reconciliationRows = [
  {
    id: "r-1",
    store: "BL01 Riverside",
    businessDate: "Oct 04, 2026",
    check: "EOD grand total",
    reported: "$3,109.59",
    calculated: "$3,099.59",
    difference: "−$10.00",
    state: "Mismatch",
  },
  {
    id: "r-2",
    store: "BL01 Riverside",
    businessDate: "Oct 06, 2026",
    check: "Net sales",
    reported: "$2,426.80",
    calculated: "$2,420.31",
    difference: "−$6.49",
    state: "Mismatch",
  },
  {
    id: "r-3",
    store: "BL01 Riverside",
    businessDate: "Oct 09, 2026",
    check: "Transaction coverage",
    reported: "205 transactions",
    calculated: "119 available",
    difference: "86 missing",
    state: "Incomplete",
  },
  {
    id: "r-4",
    store: "BL02 Old Town",
    businessDate: "Oct 14, 2026",
    check: "Transaction coverage",
    reported: "EOD available",
    calculated: "No TLOG files",
    difference: "Not comparable",
    state: "Incomplete",
  },
];

export const catalogItems = [
  { id: "p-1", store: "BL01", code: "200000001025", variant: "000", name: "Coffee · base size", department: "Beverages", current: 4.45, proposed: 4.65, status: "Draft" },
  { id: "p-2", store: "BL01", code: "200000001025", variant: "001", name: "Coffee · large size", department: "Beverages", current: 5.15, proposed: 5.35, status: "Draft" },
  { id: "p-3", store: "BL01", code: "200000002084", variant: "000", name: "Packaged grocery item", department: "Grocery", current: 2.25, proposed: null, status: "Current" },
  { id: "p-4", store: "BL01", code: "085612000303", variant: "000", name: "Kombucha · ginger", department: "Cold drinks", current: 3.75, proposed: 3.75, status: "Rejected" },
  { id: "p-5", store: "BL02", code: "200000001025", variant: "000", name: "Coffee · base size", department: "Beverages", current: 4.45, proposed: null, status: "Current" },
  { id: "p-6", store: "BL02", code: "200000001025", variant: "001", name: "Coffee · large size", department: "Beverages", current: 5.15, proposed: null, status: "Current" },
];

export const invoiceRows = [
  { id: "i-1", store: "BL02", supplier: "Cascade Beverage Co.", number: "CBC-55190", date: "Oct 06, 2026", total: 343.6, status: "Needs review", issue: "Printed total differs by $10.00" },
  { id: "i-2", store: "BL02", supplier: "Greenline Household Supply", number: "GHS-30418", date: "Oct 09, 2026", total: 381, status: "Needs review", issue: "Handwritten receiving note" },
  { id: "i-3", store: "BL01", supplier: "Harbor Coffee Roasters", number: "HCR-24117", date: "Oct 02, 2026", total: 743.5, status: "Reviewed", issue: "No product codes on document" },
];

export const invoiceLineExamples = [
  { id: "l-1", item: "Container deposit", quantity: "240 × $0.10", amount: 24, note: "Printed on invoice" },
  { id: "l-2", item: "Beverage cases and packs", quantity: "10 line items", amount: 309.6, note: "Line subtotal" },
  { id: "l-3", item: "Printed invoice total", quantity: "As shown on document", amount: 343.6, note: "Does not match displayed components" },
];

export const formatCurrency = (amount: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amount);
