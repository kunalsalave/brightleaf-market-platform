import type { ReactNode } from "react";
import { Icon } from "./Icon";

interface FilterBarProps {
  search?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  children?: ReactNode;
  action?: ReactNode;
}

export function FilterBar({
  search,
  onSearchChange,
  searchPlaceholder = "Search…",
  children,
  action,
}: FilterBarProps) {
  return (
    <div className="filter-bar">
      <div className="filter-controls">
        {onSearchChange && (
          <label className="search-field">
            <Icon name="search" size={17} />
            <span className="sr-only">Search records</span>
            <input value={search} onChange={(event) => onSearchChange(event.target.value)} placeholder={searchPlaceholder} />
          </label>
        )}
        {children}
      </div>
      {action && <div className="filter-action">{action}</div>}
    </div>
  );
}
