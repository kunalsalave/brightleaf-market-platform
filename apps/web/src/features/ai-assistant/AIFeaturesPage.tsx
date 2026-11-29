import { useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import { DataTable, type DataColumn } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { Icon } from "../../components/Icon";
import { Modal } from "../../components/Modal";
import { PageHeader } from "../../components/PageHeader";
import { StatusBadge } from "../../components/StatusBadge";

type InvoiceLine = { description: string; quantity: string; unitPrice: string; tax: string; lineTotal: string; note?: string };
type Invoice = {
  id: string;
  fileName: string;
  supplier: string;
  store: "BL01" | "BL02";
  date: string;
  number: string;
  dueDate: string;
  subtotal: number | null;
  tax: string;
  total: number;
  status: "Needs review" | "Confirmed in this session";
  reviewNote: string;
  lines: InvoiceLine[];
};

const notAvailable = "Not Available";
const formatSourceAmount = (amount: number) => `$${new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount)}`;
const invoiceSeed: Invoice[] = [
  {
    id: "cascade-cbc-55190", fileName: "CascadeBeverage_CBC-55190.pdf", supplier: "Cascade Beverage Co.", store: "BL02",
    date: "Oct 06, 2026", number: "CBC-55190", dueDate: "Nov 05, 2026", subtotal: 309.6, tax: notAvailable, total: 343.6,
    status: "Needs review", reviewNote: "The printed total is $10.00 higher than the displayed line subtotal and container deposit. Check with the supplier before posting.",
    lines: [
      { description: "10 invoice lines (individual details not transcribed)", quantity: notAvailable, unitPrice: notAvailable, tax: notAvailable, lineTotal: "$309.60", note: "Printed line subtotal" },
      { description: "Container deposit", quantity: "240", unitPrice: "$0.10", tax: notAvailable, lineTotal: "$24.00", note: "Printed on invoice" },
    ],
  },
  {
    id: "greenline-ghs-30418", fileName: "GreenlineSupply_GHS-30418.jpg", supplier: "Greenline Household Supply", store: "BL02",
    date: "Oct 09, 2026", number: "GHS-30418", dueDate: "Nov 08, 2026", subtotal: 381, tax: notAvailable, total: 381,
    status: "Needs review", reviewNote: "A handwritten note says “3 received” beside an item billed as four cases. Confirm the received quantity with the receiving record; do not treat the note as an invoice adjustment.",
    lines: [
      { description: "AA Batteries", quantity: "4 cases", unitPrice: "$25.20 per case", tax: notAvailable, lineTotal: "$100.80", note: "Handwritten note: “3 rec’d”; human confirmation needed" },
      { description: "8 other invoice lines (individual details not transcribed)", quantity: notAvailable, unitPrice: notAvailable, tax: notAvailable, lineTotal: notAvailable },
    ],
  },
  {
    id: "harbor-hcr-24117", fileName: "HarborCoffee_HCR-24117.pdf", supplier: "Harbor Coffee Roasters", store: "BL01",
    date: "Oct 02, 2026", number: "HCR-24117", dueDate: "Nov 01, 2026", subtotal: 734, tax: notAvailable, total: 743.5,
    status: "Needs review", reviewNote: "Six invoice lines have no printed product codes. Compare descriptions with the supplier document; do not guess item matches.",
    lines: [
      { description: "6 invoice lines (individual details not transcribed)", quantity: notAvailable, unitPrice: notAvailable, tax: notAvailable, lineTotal: "$734.00", note: "Printed subtotal" },
      { description: "Delivery", quantity: notAvailable, unitPrice: notAvailable, tax: notAvailable, lineTotal: "$9.50", note: "Printed charge" },
    ],
  },
  {
    id: "pacific-psd-883201", fileName: "PacificSnack_PSD-883201.pdf", supplier: "Pacific Snack Distributors", store: "BL01",
    date: "Oct 03, 2026", number: "PSD-883201", dueDate: "Oct 17, 2026", subtotal: 434.8, tax: notAvailable, total: 427.75,
    status: "Needs review", reviewNote: "The displayed subtotal, delivery charge, and promotional allowance add to the printed total. Twelve line descriptions and product codes were observed; line-level values were not transcribed in the audit.",
    lines: [
      { description: "12 invoice lines (individual details not transcribed)", quantity: notAvailable, unitPrice: notAvailable, tax: notAvailable, lineTotal: "$434.80", note: "Printed subtotal" },
      { description: "Delivery", quantity: notAvailable, unitPrice: notAvailable, tax: notAvailable, lineTotal: "$4.95", note: "Printed charge" },
      { description: "Promotional allowance", quantity: notAvailable, unitPrice: notAvailable, tax: notAvailable, lineTotal: "−$12.00", note: "Printed allowance" },
    ],
  },
  {
    id: "sunrise-sbw-1029", fileName: "SunriseBakery_SBW-1029.pdf", supplier: "Sunrise Bakery Wholesale", store: "BL01",
    date: "Oct 10, 2026", number: "SBW-1029", dueDate: "Oct 10, 2026", subtotal: 232.7, tax: notAvailable, total: 232.7,
    status: "Needs review", reviewNote: "This PDF is rasterized and was manually read during the audit. Verify abbreviated descriptions and pack quantities against the original.",
    lines: [{ description: "9 invoice lines (individual details not transcribed)", quantity: notAvailable, unitPrice: notAvailable, tax: notAvailable, lineTotal: notAvailable }],
  },
  {
    id: "valley-vfd-7741", fileName: "ValleyFreshDairy_VFD-7741.jpg", supplier: "Valley Fresh Dairy", store: "BL01",
    date: "Oct 07, 2026", number: "VFD-7741", dueDate: "Oct 21, 2026", subtotal: null, tax: notAvailable, total: 279.3,
    status: "Needs review", reviewNote: "This is a low-contrast image and its eight lines were visually transcribed. Check quantities and case abbreviations against the original.",
    lines: [{ description: "8 invoice lines (individual details not transcribed)", quantity: notAvailable, unitPrice: notAvailable, tax: notAvailable, lineTotal: notAvailable }],
  },
];

type ChatMessage = { id: string; role: "user" | "assistant"; text: string; evidence?: string };
const suggestedQuestions = [
  "What were BL01 net sales on October 4?",
  "Which stores are missing transaction files?",
  "Was there an October 4 EOD difference?",
  "Which transaction sequence IDs are repeated?",
  "Which device is missing from the device master?",
];

function getDemoAnswer(question: string): { text: string; evidence?: string } {
  const normalized = question.toLowerCase();
  if ((normalized.includes("sales") || normalized.includes("total")) && normalized.includes("bl01") && (normalized.includes("october 4") || normalized.includes("oct 4"))) {
    return { text: "BL01 net sales on October 4 were $2,743.52 before tax. This is the transaction-record calculation; the EOD grand-total comparison has a separate $10.00 issue.", evidence: "docs/data-audit.md · BL01 October 4 comparison" };
  }
  if ((normalized.includes("missing") || normalized.includes("without") || normalized.includes("no ")) && (normalized.includes("transaction") || normalized.includes("tlog"))) {
    return { text: "No transaction files are available for BL02. BL01 has no transaction files for October 10–14, and its October 9 coverage is short of the EOD count. Missing records do not mean zero sales.", evidence: "docs/data-audit.md · Coverage and completeness" };
  }
  if (normalized.includes("october 4") || normalized.includes("oct 4")) {
    return { text: "Yes. The BL01 EOD grand total is $3,109.59. Transaction records and the EOD tender components total $3,099.59, a $10.00 difference. The reported amount should remain unchanged for review.", evidence: "docs/data-audit.md · Transaction arithmetic and summary comparison" };
  }
  if (normalized.includes("sequence") || normalized.includes("duplicate") || normalized.includes("repeated")) {
    return { text: "Sequences 101023, 101024, 101025, and 101026 repeat in two files. Sequence 101026 has different transaction content in the two files, so the source data does not identify a canonical record.", evidence: "docs/data-audit.md · Integrity and reference findings" };
  }
  if (normalized.includes("device") || normalized.includes("master")) {
    return { text: "Device R9 appears in two transactions (sequences 101568 and 101571) but is not listed in the supplied device master. Its device type cannot be confirmed from the available data.", evidence: "docs/data-audit.md · Integrity and reference findings" };
  }
  return { text: "I cannot verify this from the available data." };
}

export function AIFeaturesPage({ selectedStore }: { selectedStore: string }) {
  const [activeTab, setActiveTab] = useState<"invoices" | "questions">("invoices");
  const [invoices, setInvoices] = useState(invoiceSeed);
  const [reviewing, setReviewing] = useState(false);
  const [reviewInvoiceId, setReviewInvoiceId] = useState<string | null>(null);
  const [localFileName, setLocalFileName] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const visibleInvoices = useMemo(() => invoices.filter((invoice) => selectedStore === "all" || invoice.store === selectedStore), [invoices, selectedStore]);
  const selectedInvoice = invoices.find((invoice) => invoice.id === reviewInvoiceId) ?? null;

  function chooseFile(file: File | undefined) {
    if (!file) return;
    const supported = /\.(pdf|jpe?g)$/i.test(file.name);
    setLocalFileName(supported ? file.name : "");
    setUploadError(supported ? "" : "Choose a PDF or JPG file. This preview does not upload or read it.");
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    chooseFile(event.dataTransfer.files[0]);
  }

  function confirmReview() {
    if (!selectedInvoice) return;
    setInvoices((current) => current.map((invoice) => invoice.id === selectedInvoice.id ? { ...invoice, status: "Confirmed in this session" } : invoice));
    setReviewing(false);
    setReviewInvoiceId(null);
  }

  function askQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!text) return;
    const answer = getDemoAnswer(text);
    setMessages((current) => [...current,
      { id: `q-${Date.now()}`, role: "user", text },
      { id: `a-${Date.now()}`, role: "assistant", text: answer.text, evidence: answer.evidence },
    ]);
    setQuestion("");
  }

  const invoiceColumns: DataColumn<Invoice>[] = [
    { key: "fileName", header: "Invoice File", render: (row) => <span className="ai-file-name">{row.fileName}</span> },
    { key: "supplier", header: "Supplier" },
    { key: "date", header: "Invoice Date" },
    { key: "number", header: "Invoice Number" },
    { key: "total", header: "Printed Total", align: "right", render: (row) => formatSourceAmount(row.total) },
    { key: "status", header: "Review Status", render: (row) => <StatusBadge status={row.status} label={row.status === "Needs review" ? "Needs review" : "Confirmed (session)"} tone={row.status === "Needs review" ? "warning" : "success"} /> },
    { key: "action", header: "Action", render: (row) => <button className="text-button" onClick={() => { setReviewInvoiceId(row.id); setReviewing(false); }}>{row.status === "Needs review" ? "Review invoice" : "View details"} <Icon name="chevron-right" size={14} /></button> },
  ];

  return (
    <>
      <PageHeader title="AI Features" description="Extract structured information from supplier invoices and ask questions about your store operations." showTitle={false} />
      <div className="ai-demo-notice"><span className="demo-pill">DEMO DATA</span><p>Examples are based on the supplied invoices and data audit. No AI service or business database is connected.</p></div>
      <div className="ai-tabs" role="tablist" aria-label="AI feature views">
        <button role="tab" aria-selected={activeTab === "invoices"} aria-controls="invoice-view" className={activeTab === "invoices" ? "ai-tab active" : "ai-tab"} onClick={() => setActiveTab("invoices")}><Icon name="receipt" size={17} /> Supplier Invoice Extraction</button>
        <button role="tab" aria-selected={activeTab === "questions"} aria-controls="questions-view" className={activeTab === "questions" ? "ai-tab active" : "ai-tab"} onClick={() => setActiveTab("questions")}><Icon name="sparkles" size={17} /> Ask Your Business Data</button>
      </div>

      {activeTab === "invoices" ? (
        <div id="invoice-view" role="tabpanel" className="ai-view">
          <section className="panel ai-invoice-panel">
            <div className="panel-heading ai-section-heading"><div><h2>Supplier Invoice Extraction</h2><p>Review the six supplied invoice examples. Values below are manual audit observations, not AI extraction.</p></div><span className="demo-pill">DEMO DATA</span></div>
            <div className={`ai-dropzone ${dragging ? "is-dragging" : ""}`} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={handleDrop}>
              <span className="upload-icon"><Icon name="upload" size={20} /></span>
              <div className="ai-drop-copy"><strong>Choose an invoice file</strong><span>Drag a PDF or JPG here, or browse your device.</span><small>Supported formats: PDF, JPG, JPEG. This preview does not upload or read files.</small>
                {localFileName && <span className="ai-local-file" role="status"><Icon name="check" size={14} /> {localFileName} — selected locally; not uploaded or processed.</span>}
                {uploadError && <span className="ai-upload-error" role="alert">{uploadError}</span>}
              </div>
              <input ref={fileInput} className="sr-only" type="file" accept=".pdf,.jpg,.jpeg,application/pdf,image/jpeg" onChange={(event) => chooseFile(event.target.files?.[0])} />
              <button type="button" className="button button-secondary" onClick={() => fileInput.current?.click()}>Browse Files</button>
            </div>
            <div className="ai-invoice-table-heading"><div><h3>Supplied invoices</h3><p>{visibleInvoices.length} of 6 demo invoices {selectedStore !== "all" ? `for ${selectedStore === "BL01" ? "BL01 Riverside" : "BL02 Old Town"}` : ""}</p></div></div>
            <DataTable columns={invoiceColumns} rows={visibleInvoices} emptyMessage="No invoice examples are available for this store." />
            <p className="ai-review-footnote">Document values need human confirmation. No confidence score is available. Review confirmations remain in this browser session only.</p>
          </section>
        </div>
      ) : (
        <section id="questions-view" role="tabpanel" className="panel ai-chat-panel">
          <div className="chat-heading"><div><h2>Ask Your Business Data</h2><p>Ask questions about store sales, transactions, cash, and operations using everyday English.</p></div><span className="demo-pill">DEMO DATA</span></div>
          <div className="ai-question-intro"><Icon name="help" size={16} /><span>These sample answers use the available audit documentation. Other questions may not be verifiable.</span></div>
          <div className="ai-suggestions"><strong>Suggested questions</strong><div>{suggestedQuestions.map((suggestion) => <button key={suggestion} type="button" onClick={() => setQuestion(suggestion)}>{suggestion}</button>)}</div></div>
          <div className="chat-history ai-chat-history" aria-live="polite">
            {messages.length === 0 ? <EmptyState icon="sparkles" title="Ask a question about your business" description="Choose a suggested question or type your own. Responses are fixed demo examples, not live AI answers." /> : messages.map((message) => (
              <div className={`chat-message ${message.role === "user" ? "chat-user" : "chat-assistant"}`} key={message.id}>
                {message.role === "assistant" && <span className="assistant-mark small"><Icon name="sparkles" size={14} /></span>}
                <div><span className="message-role">{message.role === "user" ? "You" : "Illustrative demo response"}</span><p>{message.text}</p>{message.evidence && <div className="evidence-preview"><Icon name="files" size={14} /> Source: {message.evidence} <span>· Demo only</span></div>}</div>
              </div>
            ))}
          </div>
          <form className="chat-composer" onSubmit={askQuestion}><label className="sr-only" htmlFor="question-input">Ask a business question</label><textarea id="question-input" rows={2} placeholder="Ask about store sales, files, transactions or operations…" value={question} onChange={(event) => setQuestion(event.target.value)} /><button className="button button-primary send-button" type="submit" disabled={!question.trim()}><span>Send</span><Icon name="send" size={15} /></button></form>
          <p className="chat-disclaimer">No OpenAI service or external system is contacted. Unverified questions return: “I cannot verify this from the available data.”</p>
        </section>
      )}

      {selectedInvoice && <Modal titleId="ai-invoice-modal-title" descriptionId="ai-invoice-modal-description" className="ai-invoice-modal" onClose={() => { setReviewInvoiceId(null); setReviewing(false); }}>
        <div className="modal-heading"><div><h2 id="ai-invoice-modal-title">Invoice Review</h2><p id="ai-invoice-modal-description">Check the audit observations against the original invoice.</p></div><StatusBadge status={selectedInvoice.status} label={selectedInvoice.status === "Needs review" ? "Needs review" : "Confirmed (session)"} tone={selectedInvoice.status === "Needs review" ? "warning" : "success"} /></div>
        <div className="ai-source-note"><strong>Source file</strong><span>{selectedInvoice.fileName}</span><small>These values were manually noted during the dataset audit. They are not AI-extracted values.</small></div>
        <p className="ai-invoice-warning"><Icon name="alert" size={16} />{selectedInvoice.reviewNote}</p>
        <h3 className="reconciliation-modal-section-title">Invoice information</h3>
        <dl className="reconciliation-modal-grid ai-invoice-fields">
          <div><dt>Supplier name</dt><dd>{selectedInvoice.supplier}</dd></div><div><dt>Invoice number</dt><dd>{selectedInvoice.number}</dd></div>
          <div><dt>Invoice date</dt><dd>{selectedInvoice.date}</dd></div><div><dt>Due date</dt><dd>{selectedInvoice.dueDate}</dd></div>
          <div><dt>Store</dt><dd>{selectedInvoice.store === "BL01" ? "BL01 Riverside" : "BL02 Old Town"}</dd></div><div><dt>Subtotal</dt><dd>{selectedInvoice.subtotal === null ? notAvailable : formatSourceAmount(selectedInvoice.subtotal)}</dd></div>
          <div><dt>Tax</dt><dd>{selectedInvoice.tax} (no visible tax line in source)</dd></div><div><dt>Printed grand total</dt><dd>{formatSourceAmount(selectedInvoice.total)}</dd></div>
          <div><dt>Extraction confidence</dt><dd>{notAvailable}</dd></div><div><dt>Human review status</dt><dd>{selectedInvoice.status === "Needs review" ? "Not confirmed" : "Confirmed in this browser session"}</dd></div>
        </dl>
        <h3 className="reconciliation-modal-section-title">Line items and printed charges</h3>
        <DataTable
          columns={[
            { key: "description", header: "Item Description" }, { key: "quantity", header: "Quantity" },
            { key: "unitPrice", header: "Unit Price", align: "right" }, { key: "tax", header: "Tax", align: "right" },
            { key: "lineTotal", header: "Line Total", align: "right" },
          ]}
          rows={selectedInvoice.lines.map((line, index) => ({ id: `${selectedInvoice.id}-${index}`, ...line }))}
        />
        {selectedInvoice.lines.some((line) => line.note) && <ul className="ai-line-notes">{selectedInvoice.lines.filter((line) => line.note).map((line) => <li key={line.description}>{line.note}</li>)}</ul>}
        <p className="ai-confirm-note">The source uses dollar signs, but it does not state a currency code. Confirming is a local demo interaction; it does not save invoice data or change the source file.</p>
        <div className="modal-actions">
          <button className="button button-secondary" onClick={() => { setReviewing(true); }}>Review</button>
          <button className="button button-primary" onClick={confirmReview} disabled={!reviewing || selectedInvoice.status === "Confirmed in this session"}><Icon name="check" size={15} /> Confirm review</button>
          <button className="button button-secondary" onClick={() => { setReviewInvoiceId(null); setReviewing(false); }}>Close</button>
        </div>
        {reviewing && <p className="ai-review-state" role="status">Review started. Check the values against the original invoice, then confirm to mark this example for the current browser session.</p>}
      </Modal>}
    </>
  );
}
