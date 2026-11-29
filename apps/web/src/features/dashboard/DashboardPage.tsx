import { useEffect, useState } from "react";
import { DataTable, type DataColumn } from "../../components/DataTable";
import { LoadingState } from "../../components/LoadingState";
import { PageHeader } from "../../components/PageHeader";
import { StatusBadge } from "../../components/StatusBadge";

interface DashboardStore {
  storeId: string;
  storeName: string;
  netSales: string | null;
  transactionCount: number | null;
  cashCollected: string | null;
  reviewTransactions: number;
  tlogFileCount: number;
  readableTlogFiles: number;
  reviewTlogFiles: number;
  salesSource: string;
  dataStatus: string;
}

interface DashboardData {
  businessDate: string;
  selectedStore: string;
  summary: {
    netSales: string | null;
    totalTransactions: number | null;
    cashCollected: string | null;
    needsReviewTransactions: number;
    salesSource: string;
    dataStatus: string;
  };
  stores: DashboardStore[];
  dataImportStatus: {
    successfullyProcessed: number;
    needsReview: number;
    repeatedFiles: number;
    rejectedFiles: number;
    deferredFiles: number;
  };
  needsAttention: Array<{
    id: string;
    code: string;
    storeId: string;
    storeName: string;
    count: number;
    detail: string;
    nextStep: string;
    sourceReferences: string[];
    href: string;
    action: string;
  }>;
}

interface StoreRow extends DashboardStore { id: string; }

function formatCurrency(amount: string | null) {
  if (amount === null) return "Not available";
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amount);
  if (!match) return "Not available";
  const [, sign, whole, fraction = ""] = match;
  const grouped = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(BigInt(whole));
  return `${sign ? "−" : ""}$${grouped}.${fraction.padEnd(2, "0").slice(0, 2)}`;
}

function formatSource(source: string) {
  if (source === "TRANSACTION_CALCULATED") return "Calculated from transaction records";
  if (source === "EOD_REPORTED") return "Reported in the store’s end-of-day file";
  if (source === "MIXED") return "Mix of transaction and store-reported figures";
  return "Source data is not available";
}

function formatAvailability(status: string) {
  if (status === "AVAILABLE") return { label: "Available", tone: "success" as const };
  if (status === "NEEDS_REVIEW" || status === "SOURCE_REVIEW") return { label: "Needs review", tone: "warning" as const };
  if (status === "EOD_REPORTED_NO_TLOG") return { label: "Transaction files missing", tone: "warning" as const };
  if (status === "MULTIPLE_EOD_REPORTS") return { label: "Multiple reports found", tone: "warning" as const };
  return { label: "Not available", tone: "neutral" as const };
}

export function DashboardPage({ selectedStore, businessDate }: { selectedStore: string; businessDate: string }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const abortController = new AbortController();
    const params = new URLSearchParams({ businessDate });
    if (selectedStore !== "all") params.set("storeId", selectedStore);
    setLoading(true);
    setError(null);
    setData(null);

    fetch(`/api/dashboard?${params.toString()}`, { signal: abortController.signal })
      .then(async (response) => {
        const body = await response.json() as { success: boolean; data: DashboardData | null; error: { message?: string } | null };
        if (!response.ok || !body.success || !body.data) throw new Error(body.error?.message ?? "Dashboard data could not be loaded.");
        return body.data;
      })
      .then(setData)
      .catch((reason: unknown) => {
        if (reason instanceof Error && reason.name === "AbortError") return;
        setError(reason instanceof Error ? reason.message : "Dashboard data could not be loaded.");
      })
      .finally(() => { if (!abortController.signal.aborted) setLoading(false); });

    return () => abortController.abort();
  }, [selectedStore, businessDate, refreshKey]);

  const columns: DataColumn<StoreRow>[] = [
    { key: "storeName", header: "Store", render: (row) => <div className="store-cell"><span className="store-avatar">{row.storeId.slice(-1)}</span><span><strong>{row.storeName}</strong><small>{row.storeId}</small></span></div> },
    { key: "netSales", header: "Net sales", align: "right", render: (row) => <strong className="table-strong">{formatCurrency(row.netSales)}</strong> },
    { key: "transactionCount", header: "Transactions", align: "right", render: (row) => row.transactionCount === null ? "Not available" : row.transactionCount.toLocaleString("en-US") },
    { key: "dataStatus", header: "Data availability", render: (row) => { const status = formatAvailability(row.dataStatus); return <StatusBadge status={status.label} tone={status.tone} />; } },
  ];

  const summary = data?.summary;
  const importStatus = data?.dataImportStatus;
  const rows = data?.stores.map((store) => ({ ...store, id: store.storeId })) ?? [];
  const importReviewCount = importStatus ? importStatus.needsReview + importStatus.deferredFiles : 0;

  return (
    <>
      <PageHeader title="Dashboard" description="View your store’s daily business in one place." showTitle={false} />

      {loading && <LoadingState title="Loading your dashboard" description="Getting store totals, transaction counts, and file status." />}
      {error && <div className="dashboard-error" role="alert"><div><strong>Dashboard data could not be loaded.</strong><p>{error}</p></div><button className="button button-secondary" onClick={() => setRefreshKey((key) => key + 1)}>Try again</button></div>}

      {data && (
        <>
          <section className="dashboard-summary" aria-label="Important business information">
            <div className="dashboard-summary-heading">
              <h2>Important business information</h2>
              <span className="dashboard-live-label">DATABASE DATA</span>
              <button className="button button-secondary dashboard-refresh" onClick={() => setRefreshKey((key) => key + 1)} disabled={loading}>Refresh</button>
            </div>
            <div className="dashboard-metrics">
              <article className="dashboard-metric-card">
                <h3>Total Sales</h3>
                <strong>{formatCurrency(summary?.netSales ?? null)}</strong>
                <p>Net sales before tax. {formatSource(summary?.salesSource ?? "NOT_AVAILABLE")}.</p>
              </article>
              <article className="dashboard-metric-card">
                <h3>Total Transactions</h3>
                <strong>{summary?.totalTransactions === null ? "Not available" : summary?.totalTransactions.toLocaleString("en-US")}</strong>
                <p>Completed sales and refunds. Each store’s data source is shown below.</p>
              </article>
              <article className="dashboard-metric-card">
                <h3>Cash Collected</h3>
                <strong>{formatCurrency(summary?.cashCollected ?? null)}</strong>
                <p>Cash tenders after change, including signed cash refunds.</p>
              </article>
              <article className="dashboard-metric-card">
                <h3>Data Import Status</h3>
                <strong className={importReviewCount > 0 ? "dashboard-metric-status" : ""}>{importReviewCount.toLocaleString("en-US")} need attention</strong>
                <p>{importStatus?.successfullyProcessed.toLocaleString("en-US")} read · {importStatus?.needsReview.toLocaleString("en-US")} review · {importStatus?.repeatedFiles.toLocaleString("en-US")} repeated · {importStatus?.rejectedFiles.toLocaleString("en-US")} rejected · {importStatus?.deferredFiles.toLocaleString("en-US")} deferred</p>
              </article>
            </div>
            <p className="dashboard-data-note">
              {summary?.needsReviewTransactions ?? 0} review-required transaction(s) are included in the sales figures where amounts were calculated. Store-reported totals are used when transaction files are missing; those figures are not transaction-verified.
            </p>
          </section>

          <section className="panel" data-tour="dashboard-summary">
            <div className="panel-heading"><div><h2>Store performance</h2><p>Compare sales, transaction counts and source data for {data.businessDate}.</p></div></div>
            <DataTable columns={columns} rows={rows} emptyMessage="No store data is available for this selection." />
            <p className="dashboard-definition"><strong>Net sales</strong> means sales before tax. <strong>Transactions</strong> means completed sales and refunds. “Not available” means the source records do not provide a figure.</p>
          </section>

          <section className="panel dashboard-attention-panel">
            <div className="panel-heading"><div><h2>Needs Your Attention</h2><p>These items are based on records currently stored in the database.</p></div></div>
            {data.needsAttention.length === 0 ? (
              <p className="dashboard-empty-note">No dashboard issues were found for this store and date selection.</p>
            ) : (
              <div className="dashboard-attention-list">
                {data.needsAttention.map((item) => (
                  <article className="dashboard-attention-item" key={item.id}>
                    <div className="dashboard-attention-copy">
                      <span className="dashboard-attention-store">{item.storeId} · {item.storeName}{item.count > 1 ? ` · ${item.count} records` : ""}</span>
                      <h3>{item.code === "MISSING_TLOG" ? "Transaction files are not recorded" : item.code === "TRANSACTIONS_NEED_REVIEW" ? "Transactions need review" : item.code === "DEFERRED_HUB_FILES" ? "Hub result files are deferred" : "Source files need review"}</h3>
                      <p>{item.detail}</p>
                      {item.sourceReferences.length > 0 && <p className="dashboard-source-reference">Source: {item.sourceReferences.join(", ")}</p>}
                      <p className="dashboard-next-step"><strong>Next:</strong> {item.nextStep}</p>
                    </div>
                    <a className="button button-secondary dashboard-attention-action" href={item.href}>{item.action}</a>
                  </article>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}
