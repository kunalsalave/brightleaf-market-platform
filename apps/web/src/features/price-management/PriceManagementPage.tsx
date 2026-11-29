import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { DataTable, type DataColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { Icon } from "../../components/Icon";
import { LoadingState } from "../../components/LoadingState";
import { Modal } from "../../components/Modal";
import { PageHeader } from "../../components/PageHeader";
import { StatusBadge } from "../../components/StatusBadge";
import { EmptyState } from "../../components/EmptyState";

type ChangeStatus = "DRAFT" | "SUBMITTED" | "PENDING" | "APPLIED" | "REJECTED" | "NEEDS_REVIEW";
interface PriceItem {
  itemNo: number;
  action: string;
  itemCode: string;
  variant: string;
  itemName: string | null;
  currentPrice: string | null;
  proposedPrice: string | null;
  priceDifference?: string | null;
  itemResult: "APPLIED" | "REJECTED" | null;
  errorCode: string | null;
  errorMessage: string | null;
}
interface PriceChange {
  batchId: string;
  storeId: string;
  storeName: string;
  changeId: string;
  status: ChangeStatus;
  overallResult: string | null;
  createdAt: string;
  submittedAt: string | null;
  processedAt: string | null;
  processedAtSource: string | null;
  requestFilePath: string | null;
  requestFileSha256: string | null;
  resultFileName?: string | null;
  resultPayload?: unknown;
  resultArtifactId?: string | null;
  hubErrorCode?: string | null;
  hubMessage?: string | null;
  items: PriceItem[];
  priceDifference?: string | null;
}
type PriceChangeRow = PriceChange & { item: PriceItem | null; id: string };
interface CatalogItem {
  itemCode: string;
  variant: string;
  itemName: string;
  departmentCode: string;
  department: string | null;
  currentPrice: string;
  active: boolean;
}
interface ListResult { summary: Record<ChangeStatus | "total", number>; changes: PriceChange[] }
interface ApiEnvelope<T> { success: boolean; data: T; error: { code: string; message: string } | null }

const statusLabels: Record<ChangeStatus, string> = {
  DRAFT: "Draft", SUBMITTED: "Submitted", PENDING: "Pending", APPLIED: "Applied", REJECTED: "Rejected", NEEDS_REVIEW: "Needs review",
};
const statusTones: Record<ChangeStatus, "success" | "warning" | "danger" | "info"> = {
  DRAFT: "info", SUBMITTED: "info", PENDING: "info", APPLIED: "success", REJECTED: "danger", NEEDS_REVIEW: "warning",
};

function formatMoney(value: string | null | undefined): string {
  if (value == null) return "Not available";
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return "Not available";
  const grouped = BigInt(match[2]!).toLocaleString("en-US");
  const fraction = (match[3] ?? "").padEnd(2, "0");
  return `${match[1] ? "-$" : "$"}${grouped}.${fraction}`;
}

function dateTime(value: string | null | undefined): string {
  if (!value) return "Not available";
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  const body = await response.json() as ApiEnvelope<T>;
  if (!response.ok || !body.success) throw new Error(body.error?.message ?? "The request could not be completed.");
  return body.data;
}

export function PriceManagementPage({ selectedStore }: { selectedStore: string }) {
  const [storeFilter, setStoreFilter] = useState(selectedStore === "all" ? "" : selectedStore);
  const [statusFilter, setStatusFilter] = useState("");
  const [search, setSearch] = useState("");
  const [list, setList] = useState<ListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<PriceChange | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [submitLoading, setSubmitLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [draftOpen, setDraftOpen] = useState(false);
  const [draftReview, setDraftReview] = useState(false);
  const [draftStore, setDraftStore] = useState(selectedStore === "all" ? "BL01" : selectedStore);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState("");
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [itemKey, setItemKey] = useState("");
  const [proposedPrice, setProposedPrice] = useState("");
  const [draftSaving, setDraftSaving] = useState(false);
  const [draftError, setDraftError] = useState("");

  const loadList = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const query = new URLSearchParams();
      if (storeFilter) query.set("storeId", storeFilter);
      if (statusFilter) query.set("status", statusFilter);
      setList(await request<ListResult>(`/api/price-management?${query.toString()}`));
    } catch (reason) {
      setList(null);
      setError(reason instanceof Error ? reason.message : "Price changes could not be loaded.");
    } finally { setLoading(false); }
  }, [storeFilter, statusFilter]);

  useEffect(() => { void loadList(); }, [loadList]);
  useEffect(() => { setStoreFilter(selectedStore === "all" ? "" : selectedStore); }, [selectedStore]);

  useEffect(() => {
    if (!draftOpen) return;
    setCatalogLoading(true);
    setCatalogError("");
    setItemKey("");
    void request<{ items: CatalogItem[] }>(`/api/price-management/catalog?storeId=${encodeURIComponent(draftStore)}`)
      .then((data) => setCatalog(data.items))
      .catch((reason: unknown) => setCatalogError(reason instanceof Error ? reason.message : "The store catalog could not be loaded."))
      .finally(() => setCatalogLoading(false));
  }, [draftOpen, draftStore, catalogRetry]);

  const visibleChanges = useMemo<PriceChangeRow[]>(() => (list?.changes ?? []).flatMap((change): PriceChangeRow[] => change.items.length
    ? change.items.map((item) => ({ ...change, item, id: `${change.batchId}-${item.itemNo}` }))
    : [{ ...change, item: null, id: `${change.batchId}-empty` }])
    .filter((row) => `${row.item?.itemCode ?? ""} ${row.item?.itemName ?? ""} ${row.changeId} ${row.storeName}`.toLowerCase().includes(search.toLowerCase())), [list, search]);

  const selectedCatalogItem = catalog.find((item) => `${item.itemCode}/${item.variant}` === itemKey) ?? null;
  const proposedValid = /^(?:0|[1-9]\d{0,2})\.\d{2}$/.test(proposedPrice) && proposedPrice !== "0.00" && BigInt(proposedPrice.replace(".", "") || "0") <= 99_999n;

  async function openDetails(change: PriceChange) {
    setSelected(change);
    setDetailsLoading(true);
    try { setSelected(await request<PriceChange>(`/api/price-management/${change.batchId}`)); }
    catch (reason) { setNotice(reason instanceof Error ? reason.message : "Details could not be loaded."); }
    finally { setDetailsLoading(false); }
  }

  function reviewDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDraftError("");
    if (!selectedCatalogItem || !proposedValid) return;
    setDraftReview(true);
  }

  async function createDraft() {
    if (!selectedCatalogItem || !proposedValid) return;
    setDraftSaving(true);
    setDraftError("");
    try {
      const created = await request<PriceChange>("/api/price-management/drafts", {
        method: "POST", body: JSON.stringify({ storeId: draftStore, itemCode: selectedCatalogItem.itemCode, variant: selectedCatalogItem.variant, proposedPrice }),
      });
      setDraftOpen(false);
      setDraftReview(false);
      setProposedPrice("");
      setNotice("Draft saved. Review it and submit when you are ready; it has not been sent to the store hub.");
      await loadList();
      await openDetails(created);
    } catch (reason) { setDraftError(reason instanceof Error ? reason.message : "The draft could not be saved."); }
    finally { setDraftSaving(false); }
  }

  async function submitDraft() {
    if (!selected) return;
    setSubmitLoading(true);
    setNotice("");
    try {
      const submitted = await request<PriceChange>(`/api/price-management/${selected.batchId}/submit`, { method: "POST" });
      setSelected({ ...selected, ...submitted, status: submitted.status ?? "SUBMITTED" });
      setNotice("The change file was safely placed in the configured working inbox. It is waiting for a hub response.");
      await loadList();
    } catch (reason) { setNotice(reason instanceof Error ? reason.message : "The price change could not be submitted."); }
    finally { setSubmitLoading(false); }
  }

  const columns: DataColumn<PriceChangeRow>[] = [
    { key: "itemCode", header: "Item code", render: (row) => row.item ? <div className="item-cell"><span className="item-avatar"><Icon name="tag" size={16} /></span><span><strong>{row.item.itemCode}</strong><small>Variant {row.item.variant}</small></span></div> : row.changeId },
    { key: "itemName", header: "Item name", render: (row) => row.item?.itemName ?? "Request details unavailable" },
    { key: "storeName", header: "Store", render: (row) => <span>{row.storeId} · {row.storeName}</span> },
    { key: "currentPrice", header: "Current price", align: "right", render: (row) => <strong>{formatMoney(row.item?.currentPrice)}</strong> },
    { key: "proposedPrice", header: "Proposed price", align: "right", render: (row) => <strong>{formatMoney(row.item?.proposedPrice)}</strong> },
    { key: "priceDifference", header: "Difference", align: "right", render: (row) => <strong>{formatMoney(row.item?.priceDifference)}</strong> },
    { key: "status", header: "Status", render: (row) => <StatusBadge status={row.status} tone={statusTones[row.status]} label={statusLabels[row.status]} /> },
    { key: "action", header: "", align: "right", render: (row) => <button className="table-open-button" type="button" onClick={(event) => { event.stopPropagation(); void openDetails(row); }}>View details <Icon name="chevron-right" size={14} /></button> },
  ];

  return <>
    <PageHeader title="Price Management" showTitle={false} description="Review item prices, prepare price changes, and track hub responses." actions={<button className="button button-primary" type="button" onClick={() => { setDraftOpen(true); setDraftReview(false); setDraftError(""); }}>Prepare price change</button>} />
    <p className="simple-note">Price changes are created as drafts. When you submit one, a supported ChangeFile is placed in the configured working inbox. A change is marked as applied only after a valid hub acknowledgement.</p>
    {notice && <div className="inline-notice" role="status">{notice}<button type="button" aria-label="Dismiss notice" onClick={() => setNotice("")}><Icon name="close" size={14} /></button></div>}
    <section className="connector-summary price-summary" aria-label="Price change totals">
      <div className="connector-summary-heading"><h2>Price change summary</h2></div>
      <div className="connector-summary-grid price-summary-grid">
        {[["Total price changes", "total", "All recorded requests"],["Draft", "DRAFT", "Not sent to a hub"],["Pending application", "pending", "Submitted, awaiting response"],["Successfully applied", "APPLIED", "Confirmed by a hub"],["Rejected", "REJECTED", "Rejected by a hub"],["Needs review", "NEEDS_REVIEW", "Missing or conflicting evidence"]].map(([label,key,help]) => <article className="connector-summary-card" key={key}><h3>{label}</h3><strong>{loading ? "—" : error || !list ? "Not available" : key === "pending" ? list.summary.SUBMITTED + list.summary.PENDING : list.summary[key as keyof ListResult["summary"]]}</strong><p>{help}</p></article>)}
      </div>
    </section>
    <section className="panel">
      <div className="panel-heading"><div><h2>Price changes</h2><p>Review drafts, submitted requests, and recorded hub results.</p></div><button className="button button-secondary" type="button" onClick={() => void loadList()} disabled={loading}><Icon name="refresh" size={15} /> Refresh</button></div>
      <FilterBar search={search} onSearchChange={setSearch} searchPlaceholder="Search item, store, or change ID">
        <label className="filter-select-wrap"><span className="sr-only">Filter by store</span><select value={storeFilter} onChange={(event) => setStoreFilter(event.target.value)}><option value="">All stores</option><option value="BL01">BL01 Riverside</option><option value="BL02">BL02 Old Town</option></select><Icon name="chevron-down" size={14} /></label>
        <label className="filter-select-wrap"><span className="sr-only">Filter by status</span><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="">All statuses</option>{Object.entries(statusLabels).map(([value,label]) => <option value={value} key={value}>{label}</option>)}</select><Icon name="chevron-down" size={14} /></label>
      </FilterBar>
      {error ? <EmptyState icon="files" title="Price changes could not be loaded" description={error} action={<button className="button button-secondary" type="button" onClick={() => void loadList()}>Try again</button>} />
        : <><DataTable loading={loading} loadingMessage="Loading price changes…" columns={columns} rows={visibleChanges} onRowClick={(row) => void openDetails(row)} emptyMessage="No price changes match these filters." /><div className="table-footer"><span>{loading ? "Loading price change records…" : `${visibleChanges.length} ${visibleChanges.length === 1 ? "change item" : "change items"}`}</span></div></>}
    </section>

    {selected && <Modal titleId="price-details-title" descriptionId="price-details-description" className="file-details-modal" onClose={() => setSelected(null)}>
      <div className="modal-heading"><div><span className="eyebrow">{selected.changeId}</span><h2 id="price-details-title">Price change details</h2><p>{selected.storeId} · {selected.storeName}</p></div><button className="icon-button" aria-label="Close price change details" onClick={() => setSelected(null)}><Icon name="close" /></button></div>
      {detailsLoading ? <LoadingState compact title="Loading price change details" /> : <>
        <div className="file-details-grid">
          <div className="file-detail-field"><span>Status</span><StatusBadge status={selected.status} tone={statusTones[selected.status]} label={statusLabels[selected.status]} /></div>
          <div className="file-detail-field"><span>Created</span><strong>{dateTime(selected.createdAt)}</strong></div>
          {selected.items.map((item) => <div className="price-item-detail" key={`${item.itemNo}-${item.itemCode}`}>
            <h3>{item.itemName ?? "Item details unavailable"}</h3><p>Item {item.itemCode} · variant {item.variant}</p>
            <div className="reconciliation-modal-grid"><div><span>Current price</span><strong>{formatMoney(item.currentPrice)}</strong></div><div><span>Proposed price</span><strong>{formatMoney(item.proposedPrice)}</strong></div><div><span>Price difference</span><strong>{formatMoney(item.priceDifference)}</strong></div><div><span>Hub item result</span>{item.itemResult ? <StatusBadge status={item.itemResult} tone={item.itemResult === "APPLIED" ? "success" : "danger"} /> : <strong>Waiting for response</strong>}</div></div>
            {(item.errorCode || item.errorMessage) && <div className="processing-result processing-result-rejected price-result"><h3>Hub message</h3><p>{[item.errorCode,item.errorMessage].filter(Boolean).join(" · ")}</p></div>}
          </div>)}
          <div className="file-detail-field"><span>Submitted</span><strong>{dateTime(selected.submittedAt)}</strong></div>
          <div className="file-detail-field"><span>Hub processed</span><strong>{selected.processedAtSource ?? dateTime(selected.processedAt)}</strong></div>
          {selected.overallResult && <div className="file-detail-field"><span>Hub result</span><strong>{selected.overallResult}</strong></div>}
          {selected.requestFilePath && <div className="file-detail-field file-detail-name"><span>Generated file</span><strong>{selected.requestFilePath}</strong></div>}
          {selected.resultFileName && <div className="file-detail-field file-detail-name"><span>Hub response file</span><strong>{selected.resultFileName}</strong></div>}
          {selected.resultArtifactId && <div className="file-detail-field"><span>Response source reference</span><strong>Artifact {selected.resultArtifactId}</strong></div>}
          {(selected.hubErrorCode || selected.hubMessage) && <div className="processing-result processing-result-rejected price-result"><h3>Hub response message</h3><p>{[selected.hubErrorCode,selected.hubMessage].filter(Boolean).join(" · ")}</p></div>}
          {selected.status === "NEEDS_REVIEW" && <div className="processing-result price-result"><h3>Review required</h3><p>The available response does not fully confirm this price change. Review the source file and item results before treating it as complete.</p></div>}
        </div>
        <p id="price-details-description" className="muted-caption">A generated file only means the request was submitted. The hub response determines the application result.</p>
      </>}
      <div className="modal-actions"><button className="button button-secondary" type="button" onClick={() => setSelected(null)}>Close</button>{selected.status === "DRAFT" && <button className="button button-primary" type="button" disabled={submitLoading} onClick={() => void submitDraft()}>{submitLoading ? "Submitting…" : "Submit to store hub"}</button>}</div>
    </Modal>}

    {draftOpen && <Modal titleId="price-draft-title" className="price-form-modal" onClose={() => setDraftOpen(false)}>
      <div className="modal-heading"><div><span className="eyebrow">PRICE CHANGE DRAFT</span><h2 id="price-draft-title">{draftReview ? "Review price change" : "Prepare price change"}</h2><p>This will not be sent until you submit the saved draft.</p></div><button className="icon-button" aria-label="Close draft form" onClick={() => setDraftOpen(false)}><Icon name="close" /></button></div>
      {draftError && <div className="inline-error" role="alert">{draftError}</div>}
      {!draftReview ? <form onSubmit={reviewDraft} className="form-stack">
        <label className="form-field"><span>Store</span><select value={draftStore} onChange={(event) => setDraftStore(event.target.value)}><option value="BL01">BL01 Riverside</option><option value="BL02">BL02 Old Town</option></select></label>
        {catalogLoading ? <LoadingState compact title="Loading store catalog" /> : catalogError ? <div className="inline-error" role="alert">{catalogError} <button className="button button-secondary" type="button" onClick={() => setCatalogRetry((value) => value+1)}>Retry</button></div>
          : <label className="form-field"><span>Existing item</span><select value={itemKey} onChange={(event) => setItemKey(event.target.value)} required><option value="">{catalog.length ? "Choose an item" : "No active catalog items available"}</option>{catalog.map((item) => <option key={`${item.itemCode}/${item.variant}`} value={`${item.itemCode}/${item.variant}`}>{item.itemName} · {item.itemCode} · {item.variant}</option>)}</select></label>}
        {selectedCatalogItem && <div className="review-change-box"><strong>{selectedCatalogItem.itemName} · {selectedCatalogItem.itemCode}/{selectedCatalogItem.variant}</strong><span>Department: {selectedCatalogItem.department ?? selectedCatalogItem.departmentCode}</span><span>Current price: {formatMoney(selectedCatalogItem.currentPrice)}</span></div>}
        <label className="form-field"><span>New price</span><div className="money-input"><span>$</span><input inputMode="decimal" value={proposedPrice} onChange={(event) => setProposedPrice(event.target.value)} placeholder="0.00" aria-describedby="price-format-help" required /></div></label>
        <p className="form-hint" id="price-format-help">The exchange format accepts prices from $0.01 to $999.99 with two decimal places. A reason field is not defined in the supplied specification.</p>
        <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setDraftOpen(false)}>Cancel</button><button type="submit" className="button button-primary" disabled={!selectedCatalogItem || !proposedValid}>Review change</button></div>
      </form> : <div className="form-stack">
        <div className="review-change-box"><strong>{selectedCatalogItem?.itemName} · {draftStore}</strong><span>Current price: {formatMoney(selectedCatalogItem?.currentPrice)}</span><span>New proposed price: {formatMoney(proposedPrice)}</span><span>Price difference: {formatMoney(selectedCatalogItem ? difference(selectedCatalogItem.currentPrice, proposedPrice) : null)}</span></div>
        <p className="form-hint">No change file has been created. Save the draft, then review its details before submitting it to the hub.</p>
        <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setDraftReview(false)}>Back</button><button type="button" className="button button-primary" disabled={draftSaving} onClick={() => void createDraft()}>{draftSaving ? "Saving…" : "Save draft"}</button></div>
      </div>}
    </Modal>}
  </>;
}

function difference(current: string, proposed: string): string {
  const toCents = (value: string) => { const [whole, fraction] = value.split("."); return BigInt(whole!) * 100n + BigInt((fraction ?? "").padEnd(2,"0")); };
  const value = toCents(proposed) - toCents(current);
  const abs = value < 0n ? -value : value;
  return `${value < 0n ? "-" : ""}${abs / 100n}.${String(abs % 100n).padStart(2,"0")}`;
}
