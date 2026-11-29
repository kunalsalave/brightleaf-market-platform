import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import { DataTable, type DataColumn } from "../../components/DataTable";
import { EmptyState } from "../../components/EmptyState";
import { Icon } from "../../components/Icon";
import { Modal } from "../../components/Modal";
import { PageHeader } from "../../components/PageHeader";
import { StatusBadge } from "../../components/StatusBadge";

type CandidateField = { value: string | null };
type InvoiceLine = { id: string; lineNo: number; itemCode: string | null; description: string | null; quantity: string | null; unit: string | null; packDescription: string | null; unitPrice: string | null; discount: string | null; taxRate: string | null; taxAmount: string | null; lineTotal: string | null };
type ReviewLine = Omit<InvoiceLine, "lineNo"> & { extractedLineId: string; reviewNote: string | null };
type InvoiceCheck = { state: "PASS" | "MISMATCH" | "NOT_CHECKED"; label: string; expected: string | null; actual: string | null };
type Invoice = { id: string; fileName: string; status: string; statusError?: string | null; storeId?: string | null; storeName?: string | null; uploadedAt?: string | null; grandTotal?: string | null; candidateHeader?: Record<string, CandidateField> | null; extractionId?: string | null; verificationStatus?: string | null; discrepancyCount?: number; verificationChecks?: InvoiceCheck[]; reviewVerificationChecks?: InvoiceCheck[]; fieldConfidence?: Record<string, { confidence: string | null; state: string }>; reviewHeader?: Record<string, string | null>; lines?: InvoiceLine[]; reviewLines?: ReviewLine[] };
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
function statusLabel(status: string) { return ({ UPLOADED: "Uploaded", PROCESSING: "Processing", EXTRACTED: "Extracted", NEEDS_REVIEW: "Needs review", VERIFIED: "Verified", FAILED: "Failed" } as Record<string, string>)[status] ?? status; }
function tone(status: string): "success" | "warning" | "danger" | "neutral" { return status === "VERIFIED" ? "success" : status === "FAILED" ? "danger" : status === "NEEDS_REVIEW" ? "warning" : "neutral"; }

export function AIFeaturesPage({ selectedStore }: { selectedStore: string }) {
  const [activeTab, setActiveTab] = useState<"invoices" | "questions">("invoices");
  const [invoices, setInvoices] = useState<Invoice[]>([]);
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
  const fileInput = useRef<HTMLInputElement>(null);

  async function refresh() { setInvoices(await api<Invoice[]>("/api/ai/invoices")); }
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

  function handleDrop(event: DragEvent<HTMLDivElement>) { event.preventDefault(); setDragging(false); void upload(event.dataTransfer.files[0]); }
  const invoiceColumns: DataColumn<Invoice>[] = [
    { key: "fileName", header: "Invoice File", render: (row) => <span className="ai-file-name">{row.fileName}</span> },
    { key: "supplier", header: "Supplier", render: (row) => row.candidateHeader?.supplierName?.value ?? "Not extracted" },
    { key: "number", header: "Invoice Number", render: (row) => row.candidateHeader?.invoiceNumber?.value ?? "Not extracted" },
    { key: "date", header: "Invoice Date", render: (row) => row.candidateHeader?.invoiceDate?.value ?? "Not extracted" },
    { key: "store", header: "Store", render: (row) => row.storeName ?? row.storeId ?? "Not assigned" },
    { key: "total", header: "Extracted Total", align: "right", render: (row) => money(row.grandTotal ?? row.candidateHeader?.grandTotal?.value) },
    { key: "status", header: "Status", render: (row) => <StatusBadge status={row.status} label={statusLabel(row.status)} tone={tone(row.status)} /> },
    { key: "verification", header: "Verification", render: (row) => <span>{row.verificationStatus === "PASS" ? "Checks passed" : row.verificationStatus === "NEEDS_REVIEW" ? `${row.discrepancyCount ?? 0} differences or missing values` : "Not checked"}</span> },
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
        <div className="ai-invoice-table-heading"><div><h3>Invoices</h3><p>{visibleInvoices.length} invoice{visibleInvoices.length === 1 ? "" : "s"}{selectedStore !== "all" ? ` for ${selectedStore === "BL01" ? "BL01 Riverside" : "BL02 Old Town"}` : ""}</p></div></div>
        {visibleInvoices.length ? <DataTable columns={invoiceColumns} rows={visibleInvoices} /> : <EmptyState icon="receipt" title="No uploaded invoices" description={uploadError && invoices.length === 0 ? "The invoice service could not be reached. Check that the API is running." : "Upload a supplier invoice to start extraction and review."} />}
        <p className="ai-review-footnote">The system does not assume missing values are zero. Verification remains blocked until required information and financial checks are complete.</p>
      </section>
    </div> : <section id="questions-view" role="tabpanel" className="panel ai-chat-panel">
      <div className="chat-heading"><div><h2>Ask Your Business Data</h2><p>Business questions will be answered only after this section is connected to a supported API.</p></div><span className="demo-pill">NOT CONNECTED</span></div>
      <div className="ai-question-intro"><Icon name="help" size={16} /><span>No live business-answer API is configured. Sample answers are disabled so they cannot be mistaken for current database results.</span></div>
      <div className="chat-history ai-chat-history" aria-live="polite"><EmptyState icon="sparkles" title="Business Q&A is unavailable" description="Invoice processing and the other connected modules continue to use their APIs. This section will not show answers until a business Q&A API is implemented." /></div>
      <form className="chat-composer" onSubmit={(event) => event.preventDefault()}><label className="sr-only" htmlFor="question-input">Ask a business question</label><textarea id="question-input" rows={2} placeholder="Business Q&A is not connected yet." disabled /><button className="button button-primary send-button" type="submit" disabled><span>Send</span><Icon name="send" size={15} /></button></form>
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
        {!selected.extractionId && <button className="button button-primary" disabled={!!busyAction} onClick={() => void extract()}>{busyAction === "extract" ? "Extracting…" : "Extract invoice"}</button>}
        {selected.extractionId && selected.status !== "VERIFIED" && !editMode && <button className="button button-secondary" onClick={() => setEditMode(true)}>Review and edit</button>}
        {selected.extractionId && editMode && <button className="button button-primary" disabled={!!busyAction} onClick={(event) => void saveReview(event as unknown as FormEvent)}>{busyAction === "save" ? "Saving…" : "Save review"}</button>}
        {selected.extractionId && selected.status !== "VERIFIED" && !editMode && <button className="button button-primary" disabled={!!busyAction} onClick={() => void verify()}>{busyAction === "verify" ? "Checking…" : "Verify invoice"}</button>}
        <button className="button button-secondary" onClick={() => setSelected(null)}>Close</button>
      </div>
    </Modal>}
  </>;
}
