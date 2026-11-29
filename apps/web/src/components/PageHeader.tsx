import type { ReactNode } from "react";

interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  description: string;
  actions?: ReactNode;
  showTitle?: boolean;
}

export function PageHeader({ eyebrow, title, description, actions, showTitle = true }: PageHeaderProps) {
  return (
    <div className={`page-heading ${showTitle ? "" : "page-heading-no-title"}`.trim()}>
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        {showTitle && <h1>{title}</h1>}
        <p>{description}</p>
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}
