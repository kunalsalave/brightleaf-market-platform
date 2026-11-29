import type { ReactNode } from "react";

export interface DataColumn<T> {
  key: string;
  header: string;
  width?: string;
  align?: "left" | "right";
  render?: (row: T) => ReactNode;
}

interface DataTableProps<T extends { id: string }> {
  columns: DataColumn<T>[];
  rows: T[];
  onRowClick?: (row: T) => void;
  emptyMessage?: string;
  loading?: boolean;
  loadingMessage?: string;
}

export function DataTable<T extends { id: string }>({
  columns,
  rows,
  onRowClick,
  emptyMessage = "Nothing to show. Try changing the search or filter.",
  loading = false,
  loadingMessage = "Loading records…",
}: DataTableProps<T>) {
  return (
    <div className="table-scroll" role="region" aria-label="Data table" aria-busy={loading} tabIndex={0}>
      <table className="data-table">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col" style={{ width: column.width }} className={column.align === "right" ? "align-right" : undefined}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading ? (
            <>
              <tr className="table-loading-announcement"><td colSpan={columns.length}><span role="status"><span className="loading-spinner" aria-hidden="true" />{loadingMessage}</span></td></tr>
              {Array.from({ length: 4 }, (_, rowIndex) => (
                <tr key={`loading-${rowIndex}`} className="table-skeleton-row" aria-hidden="true">
                  {columns.map((column, columnIndex) => (
                    <td key={column.key} className={column.align === "right" ? "align-right" : undefined}>
                      <span className="table-skeleton-bar" style={{ width: `${42 + ((rowIndex * 13 + columnIndex * 17) % 43)}%` }} />
                    </td>
                  ))}
                </tr>
              ))}
            </>
          ) : rows.length === 0 ? (
            <tr><td className="empty-cell" colSpan={columns.length}>{emptyMessage}</td></tr>
          ) : rows.map((row) => (
            <tr
              key={row.id}
              onClick={() => onRowClick?.(row)}
              className={onRowClick ? "clickable-row" : undefined}
              tabIndex={onRowClick ? 0 : undefined}
              onKeyDown={(event) => {
                if (onRowClick && (event.key === "Enter" || event.key === " ")) {
                  event.preventDefault();
                  onRowClick(row);
                }
              }}
            >
              {columns.map((column) => (
                <td key={column.key} className={column.align === "right" ? "align-right" : undefined}>
                  {column.render ? column.render(row) : String((row as unknown as Record<string, unknown>)[column.key] ?? "—")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
