import { useEffect, useMemo, useState } from "react";
import { DataTable, type DataColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { Icon } from "../../components/Icon";
import { PageHeader } from "../../components/PageHeader";
import { Modal } from "../../components/Modal";
import { StatusBadge } from "../../components/StatusBadge";

type ConnectorStatus = "READ_SUCCESSFULLY" | "NEEDS_REVIEW" | "REPEATED_FILE" | "REJECTED";
type ViewStatus = "Processed" | "Flagged" | "Rejected" | "Duplicate";
interface ApiFile {
  artifactId: string;
  fileName: string;
  storeName: string;
  storeId: string | null;
  category: string;
  format: string | null;
  schemaVersion: string | null;
  businessDate: string | null;
  batchSequence: string | null;
  receivedAt: string;
  status: ConnectorStatus;
  result: string | null;
  byteLength: number | null;
  sourceReference: string;
}
interface ConnectorFile {
  id: string;
  name: string;
  store: string;
  type: string;
  date: string;
  records: string;
  status: ViewStatus;
  note: string;
  category: string;
  format: string;
  schemaVersion: string | null;
  businessDate: string | null;
  batchSequence: string | null;
  byteLength: number | null;
  sourceReference: string;
  receivedAt: string;
}

const statusLabels: Record<ViewStatus, string> = {
  Processed: "Successfully Read", Flagged: "Needs Review", Duplicate: "Repeated File", Rejected: "Rejected",
};
const statusTone: Record<ViewStatus, "success" | "warning" | "danger"> = {
  Processed: "success", Flagged: "warning", Duplicate: "warning", Rejected: "danger",
};
const categoryLabels: Record<string, string> = {
  TLOG: "Sales transactions", SHIFT: "Shift summary", EOD: "Daily summary",
  ACK: "Price update response", REJ: "Price update rejection", PRICELIST: "Price list",
  UNSUPPORTED: "Unsupported file",
};
const statusMap: Record<ConnectorStatus, ViewStatus> = {
  READ_SUCCESSFULLY: "Processed", NEEDS_REVIEW: "Flagged", REPEATED_FILE: "Duplicate", REJECTED: "Rejected",
};

function receivedDateValue(dateTime: string) {
  const date = new Date(dateTime);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatReceivedDate(dateTime: string) {
  const date = new Date(dateTime);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
}

function toConnectorFile(file: ApiFile): ConnectorFile {
  const status = statusMap[file.status] ?? "Rejected";
  return {
    id: file.artifactId,
    name: file.fileName,
    store: file.storeName,
    type: categoryLabels[file.category] ?? file.category,
    date: formatReceivedDate(file.receivedAt),
    records: "Not recorded",
    status,
    note: file.result ?? (status === "Processed" ? "The file was read and checked." : "No additional processing details were recorded."),
    category: file.category,
    format: file.format ?? "Unknown",
    schemaVersion: file.schemaVersion,
    businessDate: file.businessDate,
    batchSequence: file.batchSequence,
    byteLength: file.byteLength,
    sourceReference: file.sourceReference,
    receivedAt: file.receivedAt,
  };
}

function FileSummaryCard({ title, value, explanation, tone }: { title: string; value: number | string; explanation: string; tone?: string }) {
  return <article className="connector-summary-card"><h3>{title}</h3><strong className={tone ? `connector-summary-value-${tone}` : undefined}>{value}</strong><p>{explanation}</p></article>;
}

export function ConnectorPage({ selectedStore }: { selectedStore: string }) {
  const [files, setFiles] = useState<ConnectorFile[]>([]);
  const [search, setSearch] = useState("");
  const [receivedDate, setReceivedDate] = useState("");
  const [statusFilter, setStatusFilter] = useState<"All files" | ViewStatus>("All files");
  const [selectedFile, setSelectedFile] = useState<ConnectorFile | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [loadMessage, setLoadMessage] = useState("");

  useEffect(() => {
    const abort = new AbortController();
    const query = new URLSearchParams({ limit: "200" });
    if (selectedStore !== "all") query.set("storeId", selectedStore);
    setLoadState("loading");
    setLoadMessage("");
    setFiles([]);
    setSelectedFile(null);
    fetch(`/api/connector/files?${query.toString()}`, { signal: abort.signal })
      .then(async (response) => {
        const payload = await response.json() as { success?: boolean; data?: { files?: ApiFile[] }; error?: { message?: string } };
        if (!response.ok || payload.success !== true) throw new Error(payload.error?.message ?? "Store file status is unavailable.");
        setFiles((payload.data?.files ?? []).map(toConnectorFile));
        setLoadState("ready");
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return;
        setFiles([]);
        setLoadState("unavailable");
        setLoadMessage(error instanceof Error ? error.message : "Store file status is unavailable.");
      });
    return () => abort.abort();
  }, [selectedStore]);

  const datedFiles = useMemo(() => files.filter((file) => !receivedDate || receivedDateValue(file.receivedAt) === receivedDate), [files, receivedDate]);
  const filteredFiles = useMemo(() => datedFiles.filter((file) => {
    const matchesSearch = `${file.name} ${file.store} ${file.type}`.toLowerCase().includes(search.toLowerCase());
    const matchesStatus = statusFilter === "All files" || file.status === statusFilter;
    return matchesSearch && matchesStatus;
  }), [datedFiles, search, statusFilter]);
  const counts = datedFiles.reduce((summary, file) => {
    summary.total += 1;
    summary[file.status] += 1;
    return summary;
  }, { total: 0, Processed: 0, Flagged: 0, Duplicate: 0, Rejected: 0 });

  const columns: DataColumn<ConnectorFile>[] = [
    { key: "name", header: "File Name", render: (row) => <div className="file-cell"><span className="file-type-icon"><Icon name={row.name.startsWith("ACK") || row.name.startsWith("REJ") ? "receipt" : "files"} size={17} /></span><span><strong>{row.name}</strong></span></div> },
    { key: "store", header: "Store" },
    { key: "type", header: "File Type", render: (row) => row.type },
    { key: "date", header: "Date & Time", render: (row) => <span title="Time the platform first recorded this file">{row.date}</span> },
    { key: "records", header: "Records", align: "right" },
    { key: "status", header: "Status", render: (row) => <StatusBadge status={row.status} label={statusLabels[row.status]} tone={statusTone[row.status]} /> },
    { key: "details", header: "Action", align: "right", render: (row) => <button className="table-open-button" type="button" onClick={(event) => { event.stopPropagation(); setSelectedFile(row); }} aria-label={`View details for ${row.name}`}>Details <Icon name="chevron-right" size={14} /></button> },
  ];

  return <>
    <PageHeader title="Store Data" description="See whether files from both stores were received and checked." showTitle={false} />
    <section className="connector-intro" aria-label="How store files arrive">
      <p>Store hubs automatically send files with sales, shift, and daily summary information. This system checks those files.</p>
      <span>Use the Store menu above to view All Stores, BL01 Riverside, or BL02 Old Town.</span>
    </section>
    <section className="connector-summary" aria-label="Store file overview">
      <div className="connector-summary-heading"><h2>Store file overview</h2><span className="dashboard-demo-label">{loadState === "ready" ? "LIVE FILE RECORDS" : loadState === "loading" ? "CONNECTING" : "LIVE DATA UNAVAILABLE"}</span></div>
      <div className="connector-summary-grid">
        <FileSummaryCard title="Total Files" value={loadState === "ready" ? counts.total : "Not available"} explanation={loadState === "ready" ? "Recorded files in this view." : "Live file counts could not be loaded."} />
        <FileSummaryCard title="Successfully Read" value={loadState === "ready" ? counts.Processed : "Not available"} explanation={loadState === "ready" ? "Files read and checked." : "Live file counts could not be loaded."} tone="success" />
        <FileSummaryCard title="Needs Review" value={loadState === "ready" ? counts.Flagged + counts.Duplicate : "Not available"} explanation={loadState === "ready" ? "Files that need a closer look." : "Live file counts could not be loaded."} tone="warning" />
        <FileSummaryCard title="Rejected Files" value={loadState === "ready" ? counts.Rejected : "Not available"} explanation={loadState === "ready" ? "Files that could not be processed." : "Live file counts could not be loaded."} tone="danger" />
      </div>
    </section>
    <section className="panel connector-files-panel">
      <div className="panel-heading"><div><h2>Store files</h2><p>Choose a file to see what happened. Original store files are never changed.</p></div></div>
      <FilterBar search={search} onSearchChange={setSearch} searchPlaceholder="Search by file name, store, or type">
        <label className="connector-date-filter"><span>Received date</span><input type="date" value={receivedDate} onChange={(event) => setReceivedDate(event.target.value)} aria-label="Filter by received date" /></label>
        <label className="filter-select-wrap"><span className="sr-only">Filter by file status</span><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}><option value="All files">All files</option><option value="Processed">Successfully Read</option><option value="Flagged">Needs Review</option><option value="Duplicate">Repeated File</option><option value="Rejected">Rejected</option></select><Icon name="chevron-down" size={14} /></label>
      </FilterBar>
      {loadState === "unavailable" && <p className="connector-api-error" role="status">Live file records are unavailable. {loadMessage} Start the API and database connection to view recorded files.</p>}
      <DataTable columns={columns} rows={filteredFiles} loading={loadState === "loading"} loadingMessage="Loading store files…" onRowClick={setSelectedFile} emptyMessage={loadState === "unavailable" ? "No live file records are available." : "No files match. Try another search, store, or received date."} />
      <div className="table-pagination"><span>Showing {filteredFiles.length} of {datedFiles.length} recorded {datedFiles.length === 1 ? "file" : "files"} for this store and received date.</span><span>Record counts are not stored by the current database foundation. Received date is different from business date.</span></div>
    </section>
    <section className="connector-process-panel" aria-labelledby="connector-process-title">
      <div className="panel-heading"><div><h2 id="connector-process-title">How the file process works</h2><p>The connector records file-level checks:</p></div></div>
      <ol className="connector-process-steps">
        <li><span>1</span><div><strong>Store sends files</strong><p>The store Hub places sales, shift and daily summary files in its OUTBOX.</p></div></li>
        <li><span>2</span><div><strong>Our system checks the files</strong><p>It reads the files and checks their supported structure and store references.</p></div></li>
        <li><span>3</span><div><strong>File results are recorded</strong><p>The platform saves file details and any review reason for the Connector screen.</p></div></li>
      </ol>
      <p className="connector-source-note"><strong>Keep source files unchanged.</strong> Do not delete, move, or rename files in OUTBOX. Other store programs also use that folder.</p>
      <p className="connector-demo-note">Sales transaction details are not stored by this connector foundation.</p>
    </section>
    <section className="panel connector-status-help" aria-labelledby="connector-status-help-title">
      <div className="panel-heading"><div><h2 id="connector-status-help-title">What the file statuses mean</h2><p>Each label tells you what happened to a recorded file.</p></div></div>
      <dl className="connector-status-list">
        <div><dt><StatusBadge status="Processed" label="Successfully Read" tone="success" /></dt><dd>The file was read successfully and its supported contents were checked.</dd></div>
        <div><dt><StatusBadge status="Flagged" label="Needs Review" tone="warning" /></dt><dd>Some information in this file still needs to be checked.</dd></div>
        <div><dt><StatusBadge status="Duplicate" label="Repeated File" tone="warning" /></dt><dd>The same file contents were already received at another path.</dd></div>
        <div><dt><StatusBadge status="Rejected" label="Rejected" tone="danger" /></dt><dd>The file could not be processed. Check the reason.</dd></div>
      </dl>
    </section>
    {selectedFile && <Modal titleId="file-details-title" descriptionId="file-details-description" className="file-details-modal" onClose={() => setSelectedFile(null)}>
      <div className="modal-heading"><div><span className="eyebrow">STORE FILE</span><h2 id="file-details-title">File Details</h2></div><button className="icon-button" aria-label="Close file details" onClick={() => setSelectedFile(null)}><Icon name="close" /></button></div>
      <div className="file-details-grid">
        <div className="file-detail-field file-detail-name"><span>File name</span><strong>{selectedFile.name}</strong></div>
        <div className="file-detail-field"><span>Store</span><strong>{selectedFile.store}</strong></div>
        <div className="file-detail-field"><span>File type</span><strong>{selectedFile.type} ({selectedFile.format})</strong></div>
        <div className="file-detail-field"><span>Received date and time</span><strong>{selectedFile.date}</strong></div>
        <div className="file-detail-field"><span>Business date</span><strong>{selectedFile.businessDate ?? "Not recorded"}</strong></div>
        <div className="file-detail-field"><span>Number of records</span><strong>Not recorded in the current database</strong></div>
        <div className="file-detail-field"><span>Processing status</span><StatusBadge status={selectedFile.status} label={statusLabels[selectedFile.status]} tone={statusTone[selectedFile.status]} /></div>
        {selectedFile.schemaVersion && <div className="file-detail-field"><span>File schema version</span><strong>{selectedFile.schemaVersion}</strong></div>}
        {selectedFile.batchSequence && <div className="file-detail-field"><span>Batch sequence</span><strong>{selectedFile.batchSequence}</strong></div>}
        {selectedFile.byteLength !== null && <div className="file-detail-field"><span>File size</span><strong>{selectedFile.byteLength.toLocaleString()} bytes</strong></div>}
      </div>
      <section className={`processing-result processing-result-${selectedFile.status.toLowerCase()}`}>
        <h3>{selectedFile.status === "Flagged" ? "Why this file needs review" : selectedFile.status === "Rejected" ? "Why this file was rejected" : selectedFile.status === "Duplicate" ? "Why this file is repeated" : "Processing result"}</h3>
        <p>{selectedFile.note}</p>
      </section>
      <div className="file-detail-field"><span>Source reference</span><strong>{selectedFile.sourceReference}</strong></div>
      <p id="file-details-description" className="muted-caption">Original store files are not changed by connector processing.</p>
      <div className="modal-actions"><button className="button button-primary" onClick={() => setSelectedFile(null)}>Close</button></div>
    </Modal>}
  </>;
}
