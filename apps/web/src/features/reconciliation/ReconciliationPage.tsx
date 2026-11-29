import { useEffect, useMemo, useState } from "react";
import { DataTable, type DataColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { Icon } from "../../components/Icon";
import { Modal } from "../../components/Modal";
import { PageHeader } from "../../components/PageHeader";
import { StatusBadge } from "../../components/StatusBadge";

type Status = "MATCHED" | "MISMATCH" | "NEEDS_REVIEW" | "NOT_AVAILABLE";
interface Comparison { label: string; calculated: string | null; reported: string | null; difference: string | null; status: Status; explanation: string; tenderType?: string; }
interface CashRow {
  shiftNo: string; reportId: string; openingFloat: string | null; cashTenders: string | null; completedCashDrops: string | null;
  expectedCash: string | null; countedCash: string | null; difference: string | null; status: Status; explanation: string;
  observationState: string; sourceReference: string; fileName: string;
}
interface ReconciliationStore {
  storeId: string; storeName: string; businessDate: string; status: Status;
  sourceCoverage: {
    tlogFileCount: number; tlogReadCount: number; tlogReviewFileCount: number; shiftFileCount: number; eodFileCount: number;
    tlogFiles: string[]; eodFiles: string[]; tlogTransactionCount: string | null; eodTransactionCount: string | null;
    incomplete: boolean; transactionReviewCount: number; identicalReplayCount: number; conflictingTransactionCount: number;
    conflictingEodCount: number; identicalEodReplayCount: number;
  };
  tlog: { netSales: string | null; taxTotal: string | null; giftCardLoadTotal: string | null; grandTotal: string | null; tenderTotal: string | null; transactionCount: string | null } | null;
  eod: { netSales: string | null; taxTotal: string | null; giftCardLoadTotal: string | null; grandTotal: string | null; transactionCount: string | null; sourceFiles: string[] } | null;
  comparisons: Comparison[];
  tlogVsShift: { comparisons: Comparison[]; shifts: Array<{ shiftNo: string; fileName: string; sourceReference: string; observationState: string }> };
  shiftVsEod: { tenderComparisons: Comparison[]; unavailable: Array<{ label: string; status: Status; explanation: string }> };
  cashReconciliation: CashRow[];
  departmentComparisons: Comparison[]; taxComparisons: Comparison[];
  reviewCount: number; needsReview: Array<{ kind: string; storeId: string; label: string; sourceReference: string; reason: string }>;
  missingData: string[];
}
interface ReconciliationResponse { businessDate: string; selectedStore: string; status: Status; stores: ReconciliationStore[]; }
interface ApiEnvelope { success: boolean; data?: ReconciliationResponse; error?: { message?: string } | null; }

function statusLabel(status: Status) {
  switch (status) {
    case "MATCHED": return "Matched";
    case "MISMATCH": return "Mismatch";
    case "NEEDS_REVIEW": return "Needs Review";
    default: return "Not Available";
  }
}
function statusTone(status: Status): "success" | "warning" | "danger" | "neutral" {
  return status === "MATCHED" ? "success" : status === "MISMATCH" ? "danger" : status === "NEEDS_REVIEW" ? "warning" : "neutral";
}
function money(value: string | null) {
  if (value === null) return "Not Available";
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return value;
  const whole = BigInt(match[2]!).toLocaleString("en-US");
  return `${match[1] ? "−" : ""}$${whole}.${(match[3] ?? "").padEnd(2, "0")}`;
}
function formatDate(date: string) {
  const parsed = new Date(`${date}T12:00:00`);
  return Number.isNaN(parsed.getTime()) ? date : new Intl.DateTimeFormat("en-US", { dateStyle: "medium" }).format(parsed);
}

export function ReconciliationPage({
  selectedStore, businessDate, onStoreChange, onBusinessDateChange,
}: {
  selectedStore: string;
  businessDate: string;
  onStoreChange: (store: string) => void;
  onBusinessDateChange: (date: string) => void;
}) {
  const [statusFilter, setStatusFilter] = useState("All");
  const [data, setData] = useState<ReconciliationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReconciliationStore | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    const query = new URLSearchParams({ businessDate });
    if (selectedStore !== "all") query.set("storeId", selectedStore);
    setLoading(true);
    setError(null);
    fetch(`/api/reconciliation?${query.toString()}`, { signal: abort.signal })
      .then(async (response) => {
        const body = await response.json() as ApiEnvelope;
        if (!response.ok || !body.success || !body.data) throw new Error(body.error?.message ?? "Reconciliation data could not be loaded.");
        setData(body.data);
      })
      .catch((reason: unknown) => { if (!abort.signal.aborted) setError(reason instanceof Error ? reason.message : "Reconciliation data could not be loaded."); })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [selectedStore, businessDate, retryKey]);

  const visibleStores = useMemo(() => (data?.stores ?? []).filter((store) => statusFilter === "All" || statusLabel(store.status) === statusFilter), [data, statusFilter]);
  const rows = visibleStores.map((store) => ({ id: store.storeId, store }));
  const columns: DataColumn<{ id: string; store: ReconciliationStore }>[] = [
    { key: "store", header: "Store", width: "150px", render: ({ store }) => <strong className="table-strong">{store.storeName}</strong> },
    { key: "net", header: "Net Sales · records / hub", width: "205px", render: ({ store }) => <ComparisonCell value={store.comparisons.find((item) => item.label === "Net sales")} /> },
    { key: "tax", header: "Tax · records / hub", width: "180px", render: ({ store }) => <ComparisonCell value={store.comparisons.find((item) => item.label === "Tax")} /> },
    { key: "loads", header: "Gift Loads · records / hub", width: "205px", render: ({ store }) => <ComparisonCell value={store.comparisons.find((item) => item.label === "Gift card loads")} /> },
    { key: "grand", header: "Grand Total · records / hub", width: "210px", render: ({ store }) => <ComparisonCell value={store.comparisons.find((item) => item.label === "Grand total")} /> },
    { key: "status", header: "Status", width: "135px", render: ({ store }) => <StatusBadge status={statusLabel(store.status)} tone={statusTone(store.status)} label={statusLabel(store.status)} /> },
    { key: "details", header: "", width: "120px", align: "right", render: ({ store }) => <button className="table-open-button" type="button" onClick={(event) => { event.stopPropagation(); setSelected(store); }}>View Details <Icon name="chevron-right" size={14} /></button> },
  ];

  return <>
    <PageHeader title="Reconciliation" showTitle={false}
      description="Compare recorded sales with store reports, check shift cash, and review missing or mismatched information."
      actions={<span className="demo-pill">LIVE DATABASE DATA</span>} />
    <section className="panel reconciliation-table-panel">
      <div className="panel-heading"><div><h2>Daily reconciliation</h2><p>Money differences are calculated using exact cents. Missing reports are never treated as zero.</p></div>
        {data && <StatusBadge status={statusLabel(data.status)} tone={statusTone(data.status)} label={statusLabel(data.status)} />}
      </div>
      <FilterBar>
        <label className="filter-select-wrap reconciliation-filter"><span>Store</span>
          <select value={selectedStore} onChange={(event) => onStoreChange(event.target.value)} aria-label="Filter by store">
            <option value="all">All Stores</option><option value="BL01">BL01 Riverside</option><option value="BL02">BL02 Old Town</option>
          </select><Icon name="chevron-down" size={14} />
        </label>
        <label className="reconciliation-date-filter"><span>Business Date</span><input type="date" value={businessDate} onChange={(event) => onBusinessDateChange(event.target.value)} /></label>
        <label className="filter-select-wrap reconciliation-filter"><span>Status</span>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="Filter by reconciliation status">
            <option>All</option><option>Matched</option><option>Mismatch</option><option>Needs Review</option><option>Not Available</option>
          </select><Icon name="chevron-down" size={14} />
        </label>
      </FilterBar>
      {loading && <div className="dashboard-state" role="status">Loading reconciliation data…</div>}
      {error && <div className="dashboard-state dashboard-state-error" role="alert"><p>{error}</p><button type="button" className="button button-secondary" onClick={() => setRetryKey((key) => key + 1)}>Retry</button></div>}
      {!loading && !error && <DataTable columns={columns} rows={rows} onRowClick={({ store }) => setSelected(store)}
        emptyMessage="No saved reconciliation reports match this store and date." />}
      <p className="reconciliation-table-note">A comparison is available only when both sources report compatible values. TLOG values include recorded review-required transactions where the saved calculation includes them; the review count remains visible.</p>
    </section>

    {!loading && !error && visibleStores.map((store) => <StoreReconciliation key={store.storeId} store={store} onDetails={() => setSelected(store)} />)}

    {selected && <ReconciliationDetails store={selected} onClose={() => setSelected(null)} />}
  </>;
}

function ComparisonCell({ value }: { value?: Comparison }) {
  if (!value) return <span className="summary-unavailable">Not Available</span>;
  return <div className="reconciliation-comparison-value"><span>Records: {money(value.calculated)}</span><small>Hub: {money(value.reported)}</small><small>Difference: {money(value.difference)}</small></div>;
}

function StoreReconciliation({ store, onDetails }: { store: ReconciliationStore; onDetails: () => void }) {
  return <>
    <section className="reconciliation-summary" aria-label={`${store.storeName} reconciliation summary`}>
      <div className="reconciliation-section-heading"><div><h2>{store.storeName} · {formatDate(store.businessDate)}</h2>
        <p>{store.sourceCoverage.tlogFileCount} TLOG files · {store.sourceCoverage.shiftFileCount} SHIFT reports · {store.sourceCoverage.eodFileCount} EOD reports</p></div>
        <StatusBadge status={statusLabel(store.status)} tone={statusTone(store.status)} label={statusLabel(store.status)} />
      </div>
      <div className="reconciliation-summary-grid">
        <SummaryCard title="Calculated Net Sales" value={store.tlog ? money(store.tlog.netSales) : "Not Available"} explanation="Completed sale and refund items before tax." />
        <SummaryCard title="Hub Reported Net Sales" value={store.eod ? money(store.eod.netSales) : "Not Available"} explanation="Net sales in the saved end-of-day report." />
        <SummaryCard title="Sales Difference" value={money(store.comparisons.find((item) => item.label === "Net sales")?.difference ?? null)} explanation="Calculated net sales minus the hub report." />
        <SummaryCard title="Transactions Needing Review" value={String(store.reviewCount)} explanation="Included calculated transactions with review notes." />
      </div>
      {store.sourceCoverage.incomplete && <p className="reconciliation-summary-note">TLOG coverage is incomplete: {store.sourceCoverage.tlogTransactionCount ?? "No"} eligible transactions are saved, compared with {store.sourceCoverage.eodTransactionCount ?? "no"} reported by EOD. Final differences are withheld.</p>}
    </section>

    <section className="panel reconciliation-cash-panel"><div className="panel-heading"><div><h2>Cash reconciliation by shift</h2><p>Expected cash = opening float + TLOG cash tenders − completed TLOG cash drops. Difference = counted cash − expected cash.</p></div></div>
      {store.cashReconciliation.length ? <div className="table-scroll" role="region" aria-label="Cash reconciliation by shift" tabIndex={0}><table className="data-table"><thead><tr><th>Shift</th><th>Opening Float</th><th>Cash Tenders</th><th>Completed Drops</th><th>Expected Cash</th><th>Counted Cash</th><th>Difference</th><th>Status</th></tr></thead>
        <tbody>{store.cashReconciliation.map((row) => <tr key={row.reportId}><td>{row.shiftNo}</td><td>{money(row.openingFloat)}</td><td>{money(row.cashTenders)}</td><td>{money(row.completedCashDrops)}</td><td>{money(row.expectedCash)}</td><td>{money(row.countedCash)}</td><td>{money(row.difference)}</td><td><StatusBadge status={statusLabel(row.status)} tone={statusTone(row.status)} label={statusLabel(row.status)} /></td></tr>)}</tbody></table></div>
        : <p className="reconciliation-unavailable-note">No SHIFT cash reports are saved for this store and date.</p>}
      <p className="reconciliation-table-note">Cash drops come from transaction details. The SHIFT report’s cash-drop summary is not added again. A negative difference means cash is short; a positive difference means cash is over.</p>
    </section>

    <section className="panel reconciliation-table-panel"><div className="panel-heading"><div><h2>TLOG vs SHIFT</h2><p>Transaction tenders are compared with the tender amounts recorded in each matching shift.</p></div></div>
      <ComparisonList values={store.tlogVsShift.comparisons} empty="No TLOG-to-SHIFT tender comparison is available for this date." />
      <p className="reconciliation-unavailable-note">SHIFT does not report sales, tax, department totals, tax-group totals, or a transaction count. Those comparisons are not available.</p>
    </section>

    <section className="panel reconciliation-table-panel"><div className="panel-heading"><div><h2>SHIFT vs EOD</h2><p>Daily shift tender amounts are added by tender type and compared with the EOD tender totals.</p></div></div>
      <ComparisonList values={store.shiftVsEod.tenderComparisons} empty="No SHIFT-to-EOD tender comparison is available for this date." />
      <p className="reconciliation-unavailable-note">Sales, tax, department totals, tax-group totals, and transaction count are not present in SHIFT summaries.</p>
    </section>

    <section className="panel reconciliation-table-panel"><div className="panel-heading"><div><h2>Department and tax comparisons</h2><p>Saved transaction calculations are compared with the matching EOD breakdown.</p></div></div>
      <h3 className="reconciliation-modal-section-title">Department totals · TLOG vs EOD</h3><ComparisonList values={store.departmentComparisons} empty="Department comparison is not available." />
      <h3 className="reconciliation-modal-section-title">Tax groups · TLOG vs EOD</h3><ComparisonList values={store.taxComparisons} empty="Tax-group comparison is not available." />
    </section>

    <section className="panel reconciliation-issues-panel"><div className="panel-heading"><div><h2>Needs Your Attention</h2><p>Review notes are taken from saved source and calculation records.</p></div><button className="button button-secondary" type="button" onClick={onDetails}>View Source Details</button></div>
      {store.needsReview.length ? <ul className="reconciliation-warning-list">{store.needsReview.map((item, index) => <li key={`${item.kind}-${item.sourceReference}-${index}`}><strong>{item.label}:</strong> {item.reason} <code>{item.sourceReference}</code></li>)}</ul> : <p className="reconciliation-unavailable-note">No saved review notes were found for this store and date.</p>}
      {store.missingData.length > 0 && <><h3 className="reconciliation-modal-section-title">Missing or incomplete data</h3><ul className="reconciliation-warning-list">{store.missingData.map((item) => <li key={item}>{item}</li>)}</ul></>}
      <p className="reconciliation-table-note">Repeated identical transaction occurrences excluded from the calculation: {store.sourceCoverage.identicalReplayCount}. Conflicting transactions: {store.sourceCoverage.conflictingTransactionCount}. Amounts that are included while marked for review are disclosed above.</p>
    </section>
  </>;
}

function SummaryCard({ title, value, explanation }: { title: string; value: string; explanation: string }) {
  return <article className="reconciliation-summary-card"><h3>{title}</h3><strong className={value === "Not Available" ? "summary-unavailable" : undefined}>{value}</strong><p>{explanation}</p></article>;
}

function ComparisonList({ values, empty }: { values: Comparison[]; empty: string }) {
  if (!values.length) return <p className="reconciliation-unavailable-note">{empty}</p>;
  return <div className="table-scroll" role="region" aria-label="Reconciliation comparisons" tabIndex={0}><table className="data-table"><thead><tr><th>Value</th><th>Calculated / SHIFT</th><th>Reported / EOD</th><th>Difference</th><th>Status</th><th>Explanation</th></tr></thead><tbody>
    {values.map((item, index) => <tr key={`${item.label}-${index}`}><td>{item.label}</td><td>{money(item.calculated)}</td><td>{money(item.reported)}</td><td>{money(item.difference)}</td><td><StatusBadge status={statusLabel(item.status)} tone={statusTone(item.status)} label={statusLabel(item.status)} /></td><td>{item.explanation}</td></tr>)}
  </tbody></table></div>;
}

function ReconciliationDetails({ store, onClose }: { store: ReconciliationStore; onClose: () => void }) {
  return <Modal titleId="reconciliation-details-title" descriptionId="reconciliation-details-description" className="reconciliation-modal" onClose={onClose}>
    <div className="modal-heading"><div><span className="eyebrow">SAVED RECONCILIATION DATA</span><h2 id="reconciliation-details-title">Reconciliation Details</h2><p>{store.storeName} · {formatDate(store.businessDate)}</p></div><button className="icon-button" type="button" aria-label="Close reconciliation details" onClick={onClose}><Icon name="close" /></button></div>
    <div className="reconciliation-detail-status"><span>Overall status</span><StatusBadge status={statusLabel(store.status)} tone={statusTone(store.status)} label={statusLabel(store.status)} /></div>
    <p id="reconciliation-details-description" className="reconciliation-detail-reason">Calculated values use saved transaction calculations. EOD and SHIFT values remain the amounts recorded by the store hub. Missing sources are not treated as zero.</p>
    <h3 className="reconciliation-modal-section-title">Daily sales comparison</h3><ComparisonList values={store.comparisons} empty="No daily comparison is available." />
    <h3 className="reconciliation-modal-section-title">Source coverage</h3><dl className="reconciliation-modal-grid">
      <Detail label="TLOG files" value={String(store.sourceCoverage.tlogFileCount)} /><Detail label="TLOG transactions" value={store.sourceCoverage.tlogTransactionCount ?? "Not Available"} />
      <Detail label="SHIFT reports" value={String(store.sourceCoverage.shiftFileCount)} /><Detail label="EOD reports" value={String(store.sourceCoverage.eodFileCount)} />
      <Detail label="Transactions needing review" value={String(store.reviewCount)} /><Detail label="Identical replay observations excluded" value={String(store.sourceCoverage.identicalReplayCount)} />
    </dl>
    <h3 className="reconciliation-modal-section-title">Cash by shift</h3><ComparisonList values={store.cashReconciliation.map((cash) => ({ label: `Shift ${cash.shiftNo} cash`, calculated: cash.expectedCash, reported: cash.countedCash, difference: cash.difference, status: cash.status, explanation: cash.explanation }))} empty="No shift cash records are available." />
    <h3 className="reconciliation-modal-section-title">Source files</h3><ul className="reconciliation-source-list">{[...store.sourceCoverage.tlogFiles, ...store.sourceCoverage.eodFiles, ...store.cashReconciliation.map((cash) => cash.fileName)].filter((file, index, list) => list.indexOf(file) === index).map((file) => <li key={file}><code>{file}</code></li>)}</ul>
    <div className="modal-actions"><button className="button button-primary" type="button" onClick={onClose}>Close</button></div>
  </Modal>;
}

function Detail({ label, value }: { label: string; value: string }) { return <div><dt>{label}</dt><dd>{value}</dd></div>; }
