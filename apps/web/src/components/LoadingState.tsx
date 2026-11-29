interface LoadingStateProps {
  title: string;
  description?: string;
  compact?: boolean;
}

export function LoadingState({ title, description, compact = false }: LoadingStateProps) {
  return (
    <div className={`loading-state${compact ? " loading-state-compact" : ""}`} role="status" aria-live="polite" aria-busy="true">
      <span className="loading-spinner" aria-hidden="true" />
      <span className="loading-copy">
        <strong>{title}</strong>
        {description && <span>{description}</span>}
      </span>
    </div>
  );
}
