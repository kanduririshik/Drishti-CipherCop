import React from "react";
import { Inbox } from "lucide-react";

interface EmptyStateProps {
  title: string;
  description: string;
  action?: React.ReactNode;
}

export const EmptyState: React.FC<EmptyStateProps> = ({ title, description, action }) => (
  <div className="flex flex-col items-center justify-center rounded border border-dashed border-sentinel-border bg-white px-6 py-10 text-center">
    <div className="flex h-10 w-10 items-center justify-center rounded bg-sentinel-bg text-sentinel-muted">
      <Inbox className="h-5 w-5" />
    </div>
    <h3 className="mt-3 text-sm font-semibold text-sentinel-navy">{title}</h3>
    <p className="mt-1 max-w-md text-xs text-sentinel-muted">{description}</p>
    {action && <div className="mt-4">{action}</div>}
  </div>
);
