import React, { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import { DataTable, type ColumnDef } from "../components/DataTable";
import { DemoDataBadge } from "../components/DemoDataBadge";
import { ErrorState } from "../components/ErrorState";
import { FilterBar } from "../components/FilterBar";
import { LoadingSkeleton } from "../components/LoadingSkeleton";
import { PageHeader } from "../components/PageHeader";
import { StatusBadge } from "../components/StatusBadge";
import { useDemoMode } from "../contexts/DemoModeContext";
import { extractApiError, sentinelApi } from "../services/api";
import type { AuditLog } from "../types";
import { formatDateTime } from "../utils/formatters";

export const AuditLogsPage: React.FC = () => {
  const { demoMode } = useDemoMode();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [selectedLog, setSelectedLog] = useState<AuditLog | null>(null);
  const [search, setSearch] = useState("");
  const [severity, setSeverity] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [dateFilter, setDateFilter] = useState("");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setLogs(
        await sentinelApi.listAuditLogs({
          severity: severity || undefined,
          search: search.trim() || undefined,
          limit: 300,
        })
      );
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, [severity, search]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const visibleLogs = useMemo(() => {
    return logs.filter((l) => {
      if (!demoMode && l.is_demo_data) return false;
      if (actionFilter && l.action !== actionFilter) return false;
      if (dateFilter && !l.created_at.startsWith(dateFilter)) return false;
      return true;
    });
  }, [logs, demoMode, actionFilter, dateFilter]);

  const uniqueActions = useMemo(
    () => Array.from(new Set(logs.map((l) => l.action))).sort(),
    [logs]
  );

  const columns: ColumnDef<AuditLog>[] = [
    {
      key: "id",
      header: "Log ID",
      sortValue: (r) => r.id,
      render: (r) => <span className="font-mono text-[11px] text-sentinel-muted">#{r.id}</span>,
    },
    {
      key: "actor",
      header: "Operator",
      sortValue: (r) => r.actor,
      render: (r) => (
        <div>
          <p className="font-medium text-sentinel-text">{r.actor}</p>
          <p className="text-[11px] text-sentinel-muted">{r.actor_role}</p>
        </div>
      ),
    },
    {
      key: "action",
      header: "Action",
      sortValue: (r) => r.action,
      render: (r) => (
        <div className="flex items-center gap-1.5 font-mono font-semibold text-sentinel-navy">
          <span>{r.action}</span>
          {r.is_demo_data && <DemoDataBadge />}
        </div>
      ),
    },
    {
      key: "resource",
      header: "Resource",
      render: (r) => <span className="font-mono text-[11px]">{r.resource_type}</span>,
    },
    {
      key: "resource_id",
      header: "Resource ID",
      render: (r) => <span className="font-mono text-[11px]">{r.resource_id || "—"}</span>,
    },
    {
      key: "timestamp",
      header: "Timestamp",
      sortValue: (r) => r.created_at,
      render: (r) => (
        <span className="font-mono text-[11px] text-sentinel-muted">
          {formatDateTime(r.created_at)}
        </span>
      ),
    },
    {
      key: "details",
      header: "Details",
      render: (r) => (
        <p className="max-w-xs truncate text-xs text-sentinel-text" title={r.details}>
          {r.details}
        </p>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Read-Only Operational Audit Trail"
        subtitle="Accountable record of operator reviews, uploads, processing runs, configuration updates, and report exports."
        breadcrumbs={["Command Portal", "Audit Logs"]}
        actions={
          <button
            type="button"
            onClick={loadLogs}
            className="inline-flex items-center gap-1.5 rounded border border-sentinel-border bg-white px-3 py-1.5 text-xs font-medium text-sentinel-text hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh Trail
          </button>
        }
      />

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search operator, action, or details..."
        onReset={() => {
          setSearch("");
          setSeverity("");
          setActionFilter("");
          setDateFilter("");
        }}
      >
        <input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          className="rounded border border-sentinel-border px-2 py-1.5 text-xs"
          aria-label="Filter logs by date"
        />
        <select
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          className="rounded border border-sentinel-border px-2 py-1.5 text-xs"
        >
          <option value="">All Actions</option>
          {uniqueActions.map((act) => (
            <option key={act} value={act}>
              {act}
            </option>
          ))}
        </select>
        <select
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
          className="rounded border border-sentinel-border px-2 py-1.5 text-xs"
        >
          <option value="">All Severities</option>
          <option value="info">Info</option>
          <option value="warning">Warning</option>
          <option value="critical">Critical</option>
        </select>
      </FilterBar>

      {loading && <LoadingSkeleton rows={6} />}
      {!loading && error && <ErrorState message={error} onRetry={loadLogs} />}
      {!loading && !error && (
        <DataTable
          rows={visibleLogs}
          columns={columns}
          rowKey={(r) => r.id}
          onRowClick={(r) => setSelectedLog(r)}
          pageSize={12}
          emptyMessage="No audit log entries match the selected filters."
        />
      )}

      {selectedLog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-sentinel-navy/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded border border-sentinel-border bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-sentinel-border px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-bold text-sentinel-navy">
                  Audit Entry #{selectedLog.id}
                </span>
                <StatusBadge value={selectedLog.severity} />
              </div>
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="text-sentinel-muted hover:text-sentinel-text"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2.5 p-4 text-xs">
              <div className="grid grid-cols-2 gap-2 rounded border border-sentinel-border bg-sentinel-bg p-3">
                <div>
                  <span className="text-sentinel-muted">Operator:</span>{" "}
                  <strong>{selectedLog.actor}</strong>
                </div>
                <div>
                  <span className="text-sentinel-muted">Role:</span>{" "}
                  <strong>{selectedLog.actor_role}</strong>
                </div>
                <div>
                  <span className="text-sentinel-muted">Action:</span>{" "}
                  <strong className="font-mono">{selectedLog.action}</strong>
                </div>
                <div>
                  <span className="text-sentinel-muted">Resource:</span>{" "}
                  <strong className="font-mono">
                    {selectedLog.resource_type}
                    {selectedLog.resource_id ? `:${selectedLog.resource_id}` : ""}
                  </strong>
                </div>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase text-sentinel-muted">Timestamp</p>
                <p className="font-mono">{formatDateTime(selectedLog.created_at)}</p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase text-sentinel-muted">
                  Full Event Details
                </p>
                <p className="mt-0.5 rounded border border-sentinel-border bg-sentinel-bg p-2.5">
                  {selectedLog.details}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
