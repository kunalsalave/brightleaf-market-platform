import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import { DataTable, type DataColumn } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { Icon } from "../../components/Icon";
import { LoadingState } from "../../components/LoadingState";
import { Modal } from "../../components/Modal";
import { PageHeader } from "../../components/PageHeader";
import { StatusBadge } from "../../components/StatusBadge";

type CandidateField = { value: string | null };
type InvoiceLine = { id: string; lineNo: number; itemCode: string | null; description: string | null; quantity: string | null; unit: string | null; packDescription: string | null; unitPrice: string | null; discount: string | null; taxRate: string | null; taxAmount: string | null; lineTotal: string | null };
type ReviewLine = Omit<InvoiceLine, "lineNo"> & { extractedLineId: string; reviewNote: string | null };
type InvoiceCheck = { state: "PASS" | "MISMATCH" | "NOT_CHECKED"; label: string; expected: string | null; actual: string | null };
type Invoice = { id: string; fileName: string; status: string; statusError?: string | null; storeId?: string | null; storeName?: string | null; uploadedAt?: string | null; grandTotal?: string | null; candidateHeader?: Record<string, CandidateField> | null; extractionId?: string | null; verificationStatus?: string | null; discrepancyCount?: number; verificationChecks?: InvoiceCheck[]; reviewVerificationChecks?: InvoiceCheck[]; fieldConfidence?: Record<string, { confidence: string | null; state: string }>; reviewHeader?: Record<string, string | null>; lines?: InvoiceLine[]; reviewLines?: ReviewLine[] };
type BusinessAnswer = { answer: string; scope: { storeId: string; storeName: string; businessDate: string }; coverage: { status: string; sourceFiles: string; filesNeedingReview: string; rejectedFiles?: string; transactionsNeedingReview: string; transactionConflicts: string; sourceReferences: string[] }; figures: Array<{ label: string; value: unknown; storeId?: string; businessDate?: string }>; limitations: string[] };
const headerFields = ["supplierName", "invoiceNumber", "storeId", "invoiceDate", "dueDate", "terms", "purchaseOrder", "currencyCode", "subtotal", "discount", "tax", "fees", "allowances", "total", "amountPaid", "balanceDue"] as const;
const labels: Record<string, string> = { supplierName: "Supplier", invoiceNumber: "Invoice number", storeId: "Store", invoiceDate: "Invoice date", dueDate: "Due date", terms: "Terms", purchaseOrder: "Purchase order", currencyCode: "Currency code", subtotal: "Subtotal", discount: "Discount", tax: "Tax", fees: "Fees", allowances: "Allowances", total: "Printed total", amountPaid: "Amount paid", balanceDue: "Balance due" };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error?.message ?? `Request failed (${response.status}).`);
  return payload.data as T;
}
function candidateValue(header: Record<string, CandidateField> | null | undefined, key: string) { return header?.[key]?.value ?? ""; }
function money(value: unknown) { return value == null || value === "" ? "Not provided" : `$${String(value)}`; }
function statusLabel(status: string) { return ({ UPLOADED: "Uploaded", PROCESSING: "Processing", EXTRACTED: "Extracted", NEEDS_REVIEW: "Needs review", VERIFIED: "Approved", REJECTED: "Rejected", FAILED: "Failed" } as Record<string, string>)[status] ?? status; }
function tone(status: string): "success" | "warning" | "danger" | "neutral" { return status === "VERIFIED" ? "success" : (status === "FAILED" || status === "REJECTED") ? "danger" : status === "NEEDS_REVIEW" ? "warning" : "neutral"; }

export function AIFeaturesPage({ selectedStore, businessDate }: { selectedStore: string; businessDate: string }) {
  const [activeTab, setActiveTab] = useState<"invoices" | "questions">("invoices");
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [invoiceLoadState, setInvoiceLoadState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [selected, setSelected] = useState<Invoice | null>(null);
  const [uploadError, setUploadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [busyAction, setBusyAction] = useState("");
  const [editMode, setEditMode] = useState(false);
  const [reviewHeader, setReviewHeader] = useState<Record<string, string>>({});
  const [reviewLines, setReviewLines] = useState<Record<string, Record<string, string>>>({});
  const [reviewNotes, setReviewNotes] = useState("");
  const [dragging, setDragging] = useState(false);
  const [question, setQuestion] = useState("");
  const [questionBusy, setQuestionBusy] = useState(false);
  const [questionError, setQuestionError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  async function refresh() {
    setInvoiceLoadState("loading");
    try {
      setInvoices(await api<Invoice[]>("/api/ai/invoices"));
      setInvoiceLoadState("ready");
    } catch (error) {
      setInvoices([]);
      setInvoiceLoadState("unavailable");
      throw error;
    }
  }
  useEffect(() => { void refresh().catch((error) => setUploadError(error.message)); }, []);
  const visibleInvoices = useMemo(() => invoices.filter((invoice) => selectedStore === "all" || invoice.storeId === selectedStore), [invoices, selectedStore]);

  async function openInvoice(id: string) {
    setBusy(true); setUploadError("");
    try {
      const data = await api<Invoice>(`/api/ai/invoices/${id}`);
      setSelected(data); setEditMode(false); setReviewNotes("");
      const header = data.reviewHeader ?? Object.fromEntries(headerFields.map((key) => [key, candidateValue(data.candidateHeader, key)]));
      setReviewHeader(Object.fromEntries(headerFields.map((key) => [key, header[key] == null ? "" : String(header[key])] )));
      const lines = Object.fromEntries((data.lines ?? []).map((line) => {
        const reviewed = data.reviewLines?.find((item) => item.extractedLineId === line.id);
        const values: Record<string, string | null> = reviewed
          ? { itemCode: reviewed.itemCode, description: reviewed.description, quantity: reviewed.quantity, unit: reviewed.unit, packDescription: reviewed.packDescription, unitPrice: reviewed.unitPrice, discount: reviewed.discount, taxRate: reviewed.taxRate, taxAmount: reviewed.taxAmount, lineTotal: reviewed.lineTotal }
          : { itemCode: line.itemCode, description: line.description, quantity: line.quantity, unit: line.unit, packDescription: line.packDescription, unitPrice: line.unitPrice, discount: line.discount, taxRate: line.taxRate, taxAmount: line.taxAmount, lineTotal: line.lineTotal };
        return [line.id, Object.fromEntries(["itemCode", "description", "quantity", "unit", "packDescription", "unitPrice", "discount", "taxRate", "taxAmount", "lineTotal"].map((field) => [field, values[field] == null ? "" : String(values[field])]))];
      }));
      setReviewLines(lines);
    } catch (error) { setUploadError(error instanceof Error ? error.message : "Invoice details could not be loaded."); }
    finally { setBusy(false); }
  }

  async function upload(file?: File) {
    if (!file) return;
    setBusy(true); setUploadProgress(0); setUploadError("");
    try {
      const body = new FormData(); body.append("file", file);
      const result = await new Promise<{ invoice: Invoice; duplicate: boolean }>((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.open("POST", "/api/ai/invoices");
        request.upload.addEventListener("progress", (event) => {
          if (event.lengthComputable) setUploadProgress(Math.round((event.loaded / event.total) * 100));
        });
        request.addEventListener("load", () => {
          let payload: { data?: { invoice: Invoice; duplicate: boolean }; error?: { message?: string } } = {};
          try { payload = JSON.parse(request.responseText) as typeof payload; } catch { /* show the HTTP failure below */ }
          if (request.status >= 200 && request.status < 300 && payload.data) resolve(payload.data);
          else reject(new Error(payload.error?.message ?? `Upload failed (${request.status}).`));
        });
        request.addEventListener("error", () => reject(new Error("Upload failed because the API could not be reached.")));
        request.send(body);
      });
      await refresh(); await openInvoice(result.invoice.id);
      if (result.duplicate) setUploadError("This exact file was already uploaded. The existing invoice record is open.");
    } catch (error) { setUploadError(error instanceof Error ? error.message : "The invoice could not be uploaded."); }
    finally { setBusy(false); setUploadProgress(null); if (fileInput.current) fileInput.current.value = ""; }
  }

  async function runAction(action: string, fn: () => Promise<unknown>) {
    if (!selected) return;
    setBusyAction(action); setUploadError("");
    try { await fn(); await refresh(); await openInvoice(selected.id); }
    catch (error) { setUploadError(error instanceof Error ? error.message : "The request could not be completed."); }
    finally { setBusyAction(""); }
  }
  async function extract() { if (selected) await runAction("extract", () => api(`/api/ai/invoices/${selected.id}/extract`, { method: "POST" })); }
  async function saveReview(event: FormEvent) {
    event.preventDefault(); if (!selected) return;
    await runAction("save", () => api(`/api/ai/invoices/${selected.id}/review`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reviewerRef: null, reviewNotes: reviewNotes || null, header: Object.fromEntries(headerFields.map((key) => [key, reviewHeader[key] || null])), lines: (selected.lines ?? []).map((line) => ({ extractedLineId: line.id, ...Object.fromEntries(Object.entries(reviewLines[line.id] ?? {}).map(([key, value]) => [key, value || null])), reviewNote: null })) }) }));
    setEditMode(false);
  }
  async function verify() { if (selected) await runAction("verify", async () => { const result = await api<{ verified: boolean; checks: InvoiceCheck[] }>(`/api/ai/invoices/${selected.id}/verify`, { method: "POST" }); if (!result.verified) throw new Error(`Verification needs attention: ${result.checks.filter((check) => check.state !== "PASS").map((check) => check.label).join(", ")}.`); }); }
  async function reject() {
    if (!selected) return;
    const reason = window.prompt("Reason for rejecting this invoice (optional):", reviewNotes || "Financial discrepancy or unapproved charge");
    if (reason === null) return;
    await runAction("reject", () => api(`/api/ai/invoices/${selected.id}/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    }));
  }

  const [messages, setMessages] = useState<Array<{ id: string; question: string; answer?: BusinessAnswer; error?: string; timestamp: string }>>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  async function askBusinessQuestion(event?: FormEvent, overrideQuestion?: string) {
    if (event) event.preventDefault();
    const query = (overrideQuestion ?? question).trim();
    if (query.length < 3 || questionBusy) return;
    const msgId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const timeStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    setQuestionBusy(true); setQuestionError("");
    if (!overrideQuestion) setQuestion("");
    try {
      const data = await api<BusinessAnswer>("/api/ai/business-questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: query, storeId: selectedStore, businessDate }),
      });
      setMessages((prev) => [...prev, { id: msgId, question: query, answer: data, timestamp: timeStr }]);
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : "Your question could not be answered. Please try again.";
      setQuestionError(errMsg);
      setMessages((prev) => [...prev, { id: msgId, question: query, error: errMsg, timestamp: timeStr }]);
    } finally {
      setQuestionBusy(false);
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void askBusinessQuestion();
    }
  }

  function copyText(text: string, id: string) {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  }

  const quickQuestions = [
    { tag: "Sales", label: "BL01 Sales", question: "What were the total sales for store BL01 on 2026-10-08?" },
    { tag: "Tenders", label: "Tender Breakdown", question: "How much tender was collected for store BL01 on 2026-10-08?" },
    { tag: "Refunds", label: "Refunds", question: "What refunds were recorded for store BL01 on 2026-10-08?" },
    { tag: "Departments", label: "Dept 50 Totals", question: "What are the department totals for department 50 at store BL01 on 2026-10-08?" },
    { tag: "Reconciliation", label: "TLOG vs EOD", question: "What is the reconciliation status between TLOG and EOD for 2026-10-14 at BL01?" },
  ];

  function handleDrop(event: DragEvent<HTMLDivElement>) { event.preventDefault(); setDragging(false); void upload(event.dataTransfer.files[0]); }
  const invoiceColumns: DataColumn<Invoice>[] = [
    { key: "fileName", header: "Invoice File", render: (row) => <span className="ai-file-name">{row.fileName}</span> },
    { key: "supplier", header: "Supplier", render: (row) => row.candidateHeader?.supplierName?.value ?? "Not extracted" },
    { key: "number", header: "Invoice Number", render: (row) => row.candidateHeader?.invoiceNumber?.value ?? "Not extracted" },
    { key: "date", header: "Invoice Date", render: (row) => row.candidateHeader?.invoiceDate?.value ?? "Not extracted" },
    { key: "store", header: "Store", render: (row) => row.storeName ?? row.storeId ?? "Not assigned" },
    { key: "total", header: "Extracted Total", align: "right", render: (row) => money(row.grandTotal ?? row.candidateHeader?.grandTotal?.value) },
    { key: "status", header: "Status", render: (row) => <StatusBadge status={row.status} label={statusLabel(row.status)} tone={tone(row.status)} /> },
    { key: "verification", header: "Verification", render: (row) => <span>{row.verificationStatus === "PASS" ? "Checks passed" : row.verificationStatus === "NEEDS_REVIEW" ? row.discrepancyCount == null ? "Review required" : `${row.discrepancyCount} differences or missing values` : "Not checked"}</span> },
    { key: "action", header: "Action", render: (row) => <button className="text-button" onClick={() => void openInvoice(row.id)}>Open <Icon name="chevron-right" size={14} /></button> },
  ];

  return <>
    <PageHeader title="AI Features" description="Extract supplier invoice details, check their totals, and review the results before verification." showTitle={false} />
    <div className="ai-demo-notice"><span className="demo-pill">AI INVOICE PROCESSING</span><p>Uploaded documents are stored under data/runtime/invoices. They are not written to the original assignment files.</p></div>
    <div className="ai-tabs" role="tablist" aria-label="AI feature views">
      <button role="tab" aria-selected={activeTab === "invoices"} aria-controls="invoice-view" className={activeTab === "invoices" ? "ai-tab active" : "ai-tab"} onClick={() => setActiveTab("invoices")}><Icon name="receipt" size={17} /> Supplier Invoice Processing</button>
      <button role="tab" aria-selected={activeTab === "questions"} aria-controls="questions-view" className={activeTab === "questions" ? "ai-tab active" : "ai-tab"} onClick={() => setActiveTab("questions")}><Icon name="sparkles" size={17} /> Ask Your Business Data</button>
    </div>
    {activeTab === "invoices" ? <div id="invoice-view" role="tabpanel" className="ai-view">
      <section className="panel ai-invoice-panel">
        <div className="panel-heading ai-section-heading"><div><h2>Supplier Invoice Processing</h2><p>Upload a PDF, JPG, JPEG, or PNG. AI suggests values; a person checks and verifies them.</p></div><span className="demo-pill">AI ASSISTED · HUMAN VERIFIED</span></div>
        <div className={`ai-dropzone ${dragging ? "is-dragging" : ""}`} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={handleDrop}>
          <span className="upload-icon"><Icon name="upload" size={20} /></span><div className="ai-drop-copy"><strong>Choose an invoice file</strong><span>Drag a file here or browse your device.</span><small>PDF, JPG, JPEG, or PNG · Maximum 20 MB. The selected file is uploaded to this application.</small>{uploadProgress !== null && <span role="status">Uploading invoice: {uploadProgress}%</span>}{busy && uploadProgress === null && <span role="status">Loading invoice…</span>}</div>
          <input ref={fileInput} className="sr-only" type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(event) => void upload(event.target.files?.[0])} />
          <button type="button" className="button button-secondary" disabled={busy} onClick={() => fileInput.current?.click()}>Browse Files</button>
        </div>
        {uploadError && <p className="ai-api-message" role="alert">{uploadError}</p>}
        <div className="ai-invoice-table-heading"><div><h3>Invoices</h3><p>{invoiceLoadState === "loading" ? "Loading invoice records…" : invoiceLoadState === "unavailable" ? "Invoice records are not available." : `${visibleInvoices.length} invoice${visibleInvoices.length === 1 ? "" : "s"}${selectedStore !== "all" ? ` for ${selectedStore === "BL01" ? "BL01 Riverside" : "BL02 Old Town"}` : ""}`}</p></div></div>
        {invoiceLoadState === "loading" ? <LoadingState title="Loading invoices" description="Getting saved invoice records." /> : visibleInvoices.length ? <DataTable columns={invoiceColumns} rows={visibleInvoices} /> : invoiceLoadState === "unavailable" ? <EmptyState icon="receipt" title="Invoice records are unavailable" description={uploadError || "The invoice service could not be reached. Check that the API is running."} action={<button type="button" className="button button-secondary" onClick={() => void refresh().then(() => setUploadError("")).catch((error: unknown) => setUploadError(error instanceof Error ? error.message : "Invoice records could not be loaded."))}>Try again</button>} /> : <EmptyState icon="receipt" title={selectedStore === "all" ? "No uploaded invoices" : "No invoices for this store"} description={selectedStore === "all" ? "Upload a supplier invoice to start extraction and review." : "No saved invoice is assigned to this store."} />}
        <p className="ai-review-footnote">The system does not assume missing values are zero. Verification remains blocked until required information and financial checks are complete.</p>
      </section>
    </div> : <section id="questions-view" role="tabpanel" className="panel ai-chat-panel">
      <div className="chat-heading">
        <div>
          <h2>Ask Your Business Data</h2>
          <p>Instant answers on sales, tenders, refunds, reconciliation, and source file coverage powered by live Gemini AI &amp; PostgreSQL.</p>
        </div>
        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          {messages.length > 0 && (
            <button type="button" className="button button-secondary" style={{ minHeight: "30px", fontSize: "11px", padding: "0 10px" }} onClick={() => { setMessages([]); setQuestionError(""); }}>
              Clear Chat
            </button>
          )}
          <span className="demo-pill">LIVE DATABASE DATA</span>
        </div>
      </div>
      <div className="ai-question-intro">
        <Icon name="help" size={16} />
        <span>Answers use saved Brightleaf records only. Gemini interprets your question; fixed read-only database queries supply every figure.</span>
      </div>
      <div className="ai-suggestions">
        <strong>Suggested Questions</strong>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
          {quickQuestions.map((item) => (
            <button
              type="button"
              key={item.label}
              disabled={questionBusy}
              onClick={() => void askBusinessQuestion(undefined, item.question)}
              title={item.question}
              style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
            >
              <span style={{ fontSize: "9px", fontWeight: 700, padding: "1px 5px", borderRadius: "4px", background: "#edf2ff", color: "#3a57cc" }}>
                {item.tag}
              </span>
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="chat-history ai-chat-history" aria-live="polite">
        {messages.length === 0 && !questionBusy && !questionError && (
          <EmptyState
            icon="sparkles"
            title="Ask a question about your business data"
            description={`The selected scope is ${selectedStore === "all" ? "all stores" : selectedStore} for ${businessDate}. Answers are calculated from records currently saved in the database.`}
          />
        )}
        {messages.map((msg) => (
          <div key={msg.id} style={{ display: "grid", gap: "12px", marginBottom: "8px" }}>
            <div style={{ justifySelf: "flex-end", maxWidth: "80%", background: "#4263df", color: "#fff", padding: "10px 14px", borderRadius: "14px 14px 2px 14px", fontSize: "12px", lineHeight: "1.5", boxShadow: "0 2px 6px rgba(66,99,223,0.2)" }}>
              <div style={{ fontSize: "10px", opacity: 0.8, marginBottom: "3px" }}>You · {msg.timestamp}</div>
              <div>{msg.question}</div>
            </div>
            {msg.error ? (
              <div style={{ justifySelf: "flex-start", maxWidth: "88%" }} className="ai-api-message" role="alert">
                {msg.error}
              </div>
            ) : msg.answer ? (
              <article className="business-answer" style={{ width: "100%", maxWidth: "88%", justifySelf: "flex-start", boxShadow: "0 2px 10px rgba(0,0,0,0.04)" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "10px", borderBottom: "1px solid #edf0f5", paddingBottom: "8px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                    <span style={{ display: "inline-grid", placeItems: "center", width: "22px", height: "22px", borderRadius: "50%", background: "#edf2ff", color: "#4263df" }}>
                      <Icon name="sparkles" size={13} />
                    </span>
                    <strong style={{ fontSize: "13px", color: "#1f2d42" }}>AI Business Answer</strong>
                  </div>
                  <button
                    type="button"
                    style={{ background: copiedId === msg.id ? "#e8f7ee" : "#f4f6fa", border: "1px solid #e2e6ee", borderRadius: "6px", padding: "4px 9px", fontSize: "10px", fontWeight: 600, color: copiedId === msg.id ? "#18805e" : "#5a687d", cursor: "pointer" }}
                    onClick={() => copyText(msg.answer!.answer, msg.id)}
                  >
                    {copiedId === msg.id ? "✓ Copied!" : "Copy Answer"}
                  </button>
                </div>
                <p className="business-answer-copy" style={{ fontSize: "13px", fontWeight: 500, color: "#182230", lineHeight: "1.6" }}>
                  {msg.answer.answer}
                </p>
                <dl className="business-answer-scope" style={{ marginTop: "12px" }}>
                  <div>
                    <dt>Store Scope</dt>
                    <dd>{msg.answer.scope.storeName}</dd>
                  </div>
                  <div>
                    <dt>Business Date</dt>
                    <dd>{msg.answer.scope.businessDate}</dd>
                  </div>
                  <div>
                    <dt>Data Coverage</dt>
                    <dd>
                      <span style={{ display: "inline-block", width: "8px", height: "8px", borderRadius: "50%", background: msg.answer.coverage.status === "AVAILABLE" ? "#22c55e" : msg.answer.coverage.status === "INCOMPLETE" ? "#f59e0b" : "#94a3b8", marginRight: "6px" }} />
                      {msg.answer.coverage.status.replaceAll("_", " ")}
                    </dd>
                  </div>
                </dl>
                {msg.answer.figures.length > 0 && (
                  <section style={{ marginTop: "14px" }}>
                    <h4 style={{ margin: "0 0 8px", fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.5px", color: "#6f7b8d" }}>
                      Supporting Figures ({msg.answer.figures.length})
                    </h4>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: "8px" }}>
                      {msg.answer.figures.map((figure, idx) => (
                        <div key={`${figure.label}-${idx}`} style={{ padding: "9px 12px", background: "#f8fafc", border: "1px solid #e8edf3", borderRadius: "8px" }}>
                          <div style={{ fontSize: "10px", color: "#64748b", fontWeight: 500 }}>{figure.label}</div>
                          <div style={{ fontSize: "15px", fontWeight: 700, color: "#0f172a", marginTop: "2px" }}>
                            {String(figure.value).startsWith("-") ? `-$${String(figure.value).slice(1)}` : isNaN(Number(figure.value)) ? String(figure.value) : String(figure.value).includes(".") ? `$${String(figure.value)}` : String(figure.value)}
                          </div>
                          {(figure.storeId || figure.businessDate) && (
                            <div style={{ fontSize: "9px", color: "#94a3b8", marginTop: "3px" }}>
                              {[figure.storeId, figure.businessDate].filter(Boolean).join(" · ")}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                )}
                {(msg.answer.limitations.length > 0 || msg.answer.coverage.status === "INCOMPLETE") && (
                  <section className="business-answer-caveat" style={{ marginTop: "12px" }}>
                    <h4 style={{ margin: "0 0 4px", fontSize: "11px", fontWeight: 700, color: "#925907" }}>Coverage Notice</h4>
                    {msg.answer.limitations.length ? (
                      msg.answer.limitations.map((note) => <p key={note} style={{ margin: "2px 0", fontSize: "11px" }}>{note}</p>)
                    ) : (
                      <p style={{ margin: "2px 0", fontSize: "11px" }}>Some records require review. Figures should be audited before filing.</p>
                    )}
                  </section>
                )}
                {msg.answer.coverage.sourceReferences.length > 0 && (
                  <details style={{ marginTop: "10px", fontSize: "11px" }}>
                    <summary style={{ cursor: "pointer", color: "#4263df", fontWeight: 600 }}>
                      View {msg.answer.coverage.sourceReferences.length} Source References
                    </summary>
                    <ul className="business-source-list" style={{ marginTop: "6px", paddingLeft: "18px", color: "#64748b" }}>
                      {msg.answer.coverage.sourceReferences.map((source) => (
                        <li key={source}>{source}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </article>
            ) : null}
          </div>
        ))}
        {questionBusy && (
          <div style={{ padding: "16px", borderRadius: "10px", background: "#f8fafc", border: "1px dashed #cbd5e1", maxWidth: "80%" }}>
            <LoadingState title="Analyzing with Gemini AI..." description="Interpreting business intent and querying PostgreSQL transaction records." />
          </div>
        )}
      </div>
      <form className="chat-composer" onSubmit={(event) => void askBusinessQuestion(event)}>
        <label className="sr-only" htmlFor="question-input">Ask a business question</label>
        <textarea
          id="question-input"
          rows={2}
          placeholder="Ask a question in plain English (e.g., 'What were total sales for BL01 on 2026-10-08?'). Press Enter to ask."
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={handleKeyDown}
          disabled={questionBusy}
          maxLength={1000}
        />
        <button className="button button-primary send-button" type="submit" disabled={questionBusy || question.trim().length < 3}>
          <span>{questionBusy ? "Analyzing" : "Ask"}</span>
          <Icon name="send" size={15} />
        </button>
      </form>
      <p className="chat-disclaimer">
        Powered by Google Gemini &amp; read-only PostgreSQL queries. Press <strong>Enter</strong> to ask, <strong>Shift+Enter</strong> for newline.
      </p>
    </section>}

    {selected && <Modal titleId="ai-invoice-modal-title" descriptionId="ai-invoice-modal-description" className="ai-invoice-modal" onClose={() => setSelected(null)}>
      <div className="modal-heading"><div><h2 id="ai-invoice-modal-title">Invoice Review</h2><p id="ai-invoice-modal-description">Check extracted values against the original document before verification.</p></div><StatusBadge status={selected.status} label={statusLabel(selected.status)} tone={tone(selected.status)} /></div>
      <div className="ai-source-note"><strong>Source file</strong><span>{selected.fileName}</span><a href={`/api/ai/invoices/${selected.id}/file`} target="_blank" rel="noreferrer">Open original invoice</a></div>
      {selected.statusError && <p className="ai-api-message" role="alert">{selected.statusError}</p>}
      {selected.fieldConfidence && Object.entries(selected.fieldConfidence).some(([, field]) => field.confidence === "LOW" || field.state !== "READ") && <p className="ai-invoice-warning"><Icon name="alert" size={16} />Some fields are unclear or missing. Check them against the original before verification.</p>}
      {selected.verificationChecks?.length ? <section className="ai-checks"><h3>Financial checks</h3>{selected.verificationChecks.map((check, index) => <p key={index} className={check.state === "PASS" ? "pass" : "needs-check"}><strong>{check.state === "PASS" ? "Passed" : check.state === "MISMATCH" ? "Difference" : "Not checked"}:</strong> {check.label} {check.expected && check.actual ? `— expected ${check.expected}, found ${check.actual}` : ""}</p>)}</section> : null}
      {selected.reviewVerificationChecks?.length ? <section className="ai-checks"><h3>Human review verification</h3>{selected.reviewVerificationChecks.map((check, index) => <p key={index} className={check.state === "PASS" ? "pass" : "needs-check"}><strong>{check.state === "PASS" ? "Passed" : check.state === "MISMATCH" ? "Difference" : "Not checked"}:</strong> {check.label} {check.expected && check.actual ? `— expected ${check.expected}, found ${check.actual}` : ""}</p>)}</section> : null}
      {!selected.extractionId && <p className="ai-review-footnote">Run extraction to request structured invoice fields. The original file is retained for comparison.</p>}
      {selected.extractionId && <>
        <h3 className="reconciliation-modal-section-title">Invoice information</h3>
        <div className="ai-review-fields">{headerFields.map((key) => <label key={key}>{labels[key]}{editMode ? key === "storeId" ? <select value={reviewHeader[key] ?? ""} onChange={(event) => setReviewHeader((current) => ({ ...current, [key]: event.target.value }))}><option value="">Not confirmed</option><option value="BL01">BL01 Riverside</option><option value="BL02">BL02 Old Town</option></select> : <input type={key.endsWith("Date") ? "date" : "text"} inputMode={["subtotal", "discount", "tax", "fees", "allowances", "total", "amountPaid", "balanceDue"].includes(key) ? "decimal" : undefined} value={reviewHeader[key] ?? ""} onChange={(event) => setReviewHeader((current) => ({ ...current, [key]: event.target.value }))} /> : <strong>{reviewHeader[key] || "Not provided"}</strong>}</label>)}</div>
        <h3 className="reconciliation-modal-section-title">Invoice lines</h3>
        {(selected.lines ?? []).map((line, index) => <div className="ai-line-review" key={line.id}><strong>Line {line.lineNo ?? index + 1}</strong>{editMode ? <div className="ai-review-fields ai-review-line-fields">{Object.entries({ description: "Description", itemCode: "Item code", quantity: "Quantity", unit: "Unit", packDescription: "Pack", unitPrice: "Unit price", discount: "Discount", taxRate: "Tax rate", taxAmount: "Tax amount", lineTotal: "Line total" }).map(([key, label]) => <label key={key}>{label}<input inputMode={["quantity", "unitPrice", "discount", "taxRate", "taxAmount", "lineTotal"].includes(key) ? "decimal" : undefined} value={reviewLines[line.id]?.[key] ?? ""} onChange={(event) => setReviewLines((current) => ({ ...current, [line.id]: { ...current[line.id], [key]: event.target.value } }))} /></label>)}</div> : <dl className="ai-line-summary"><div><dt>Description</dt><dd>{reviewLines[line.id]?.description || "Not provided"}</dd></div><div><dt>Quantity</dt><dd>{reviewLines[line.id]?.quantity || "Not provided"}</dd></div><div><dt>Unit price</dt><dd>{money(reviewLines[line.id]?.unitPrice)}</dd></div><div><dt>Tax</dt><dd>{reviewLines[line.id]?.taxRate ? `${reviewLines[line.id]?.taxRate}%` : "Not provided"}</dd></div><div><dt>Line total</dt><dd>{money(reviewLines[line.id]?.lineTotal)}</dd></div></dl>}</div>)}
        <label className="ai-review-notes">Review notes<textarea rows={2} value={reviewNotes} onChange={(event) => setReviewNotes(event.target.value)} disabled={!editMode} placeholder="Record what you checked or corrected." /></label>
      </>}
      {uploadError && <p className="ai-api-message" role="alert">{uploadError}</p>}
      <div className="modal-actions">
        {!selected.extractionId && selected.status !== "REJECTED" && <button className="button button-primary" disabled={!!busyAction} onClick={() => void extract()}>{busyAction === "extract" ? "Extracting…" : "Extract invoice"}</button>}
        {selected.extractionId && selected.status !== "VERIFIED" && selected.status !== "REJECTED" && !editMode && <button className="button button-secondary" onClick={() => setEditMode(true)}>Review and edit</button>}
        {selected.extractionId && editMode && <button className="button button-primary" disabled={!!busyAction} onClick={(event) => void saveReview(event as unknown as FormEvent)}>{busyAction === "save" ? "Saving…" : "Save review"}</button>}
        {selected.extractionId && selected.status !== "VERIFIED" && selected.status !== "REJECTED" && !editMode && <button className="button button-primary" disabled={!!busyAction} onClick={() => void verify()}>{busyAction === "verify" ? "Checking…" : "Approve invoice"}</button>}
        {selected.status !== "VERIFIED" && selected.status !== "REJECTED" && <button className="button button-secondary" style={{ color: "var(--color-danger, #ef4444)" }} disabled={!!busyAction} onClick={() => void reject()}>{busyAction === "reject" ? "Rejecting…" : "Reject invoice"}</button>}
        <button className="button button-secondary" onClick={() => setSelected(null)}>Close</button>
      </div>
    </Modal>}
  </>;
}
