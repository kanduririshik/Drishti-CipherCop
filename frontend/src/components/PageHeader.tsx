import React from "react";
import { ChevronRight } from "lucide-react";

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  breadcrumbs: string[];
  actions?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  subtitle,
  breadcrumbs,
  actions,
}) => {
  return (
    <div className="mb-5 flex flex-col gap-3 border-b border-sentinel-border pb-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <nav className="mb-1 flex items-center gap-1 text-xs text-sentinel-muted" aria-label="Breadcrumb">
          {breadcrumbs.map((crumb, index) => (
            <React.Fragment key={crumb}>
              {index > 0 && <ChevronRight className="h-3.5 w-3.5 text-sentinel-muted/70" />}
              <span
                className={
                  index === breadcrumbs.length - 1
                    ? "font-medium text-sentinel-navy"
                    : "text-sentinel-muted"
                }
              >
                {crumb}
              </span>
            </React.Fragment>
          ))}
        </nav>
        <h1 className="text-xl font-semibold tracking-tight text-sentinel-navy">{title}</h1>
        {subtitle && <p className="mt-0.5 text-xs text-sentinel-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
};
