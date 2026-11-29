type StatusTone = "success" | "warning" | "danger" | "neutral" | "info";

const toneByStatus: Record<string, StatusTone> = {
  Processed: "success",
  Applied: "success",
  Reviewed: "success",
  Current: "neutral",
  Draft: "info",
  Flagged: "warning",
  "Needs review": "warning",
  Incomplete: "warning",
  Duplicate: "warning",
  Rejected: "danger",
  Mismatch: "danger",
};

export function StatusBadge({ status, tone, label }: { status: string; tone?: StatusTone; label?: string }) {
  const selectedTone = tone ?? toneByStatus[status] ?? "neutral";
  const displayStatus: Record<string, string> = {
    Processed: "Read successfully",
    Flagged: "Needs review",
    Duplicate: "Repeated file",
    Incomplete: "Missing details",
  };
  return <span className={`status-badge status-${selectedTone}`}>{label ?? displayStatus[status] ?? status}</span>;
}
