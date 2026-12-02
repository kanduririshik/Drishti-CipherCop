import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, Save } from "lucide-react";
import { ErrorState } from "../components/ErrorState";
import { LoadingSkeleton } from "../components/LoadingSkeleton";
import { PageHeader } from "../components/PageHeader";
import { SystemHealthCard } from "../components/SystemHealthCard";
import { useDemoMode } from "../contexts/DemoModeContext";
import { useToast } from "../contexts/ToastContext";
import { extractApiError, sentinelApi } from "../services/api";
import type { AlertRule, SystemHealth, SystemMetrics, SystemSettingsInfo } from "../types";

export const SettingsPage: React.FC = () => {
  const { notify } = useToast();
  const { demoMode, setDemoMode } = useDemoMode();

  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [settingsInfo, setSettingsInfo] = useState<SystemSettingsInfo | null>(null);
  const [rules, setRules] = useState<AlertRule[]>([]);

  // Local UI preferences
  const [dateTimeFormat, setDateTimeFormat] = useState<"24h" | "12h">("24h");
  const [notifyCritical, setNotifyCritical] = useState(true);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [hR, mR, sR, rR] = await Promise.all([
        sentinelApi.getHealth(),
        sentinelApi.getSystemMetrics(),
        sentinelApi.getSettings(),
        sentinelApi.listAlertRules(),
      ]);
      setHealth(hR);
      setMetrics(mR);
      setSettingsInfo(sR);
      setRules(rR);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleRuleSave = async (rule: AlertRule) => {
    try {
      const updated = await sentinelApi.updateAlertRule(rule.id, {
        threshold: rule.threshold,
        persistence_duration: rule.persistence_duration,
        cooldown_duration: rule.cooldown_duration,
        severity: rule.severity,
        enabled: rule.enabled,
      });
      setRules((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      notify({
        type: "success",
        title: `Saved ${updated.rule_code}`,
        message: "Rule parameters persisted in SQLite and logged to audit trail.",
      });
    } catch (err) {
      notify({ type: "error", title: "Save Failed", message: extractApiError(err) });
    }
  };

  const updateLocalRule = (id: number, patch: Partial<AlertRule>) => {
    setRules((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const crowdRule = rules.find((r) => r.rule_type === "CROWD_THRESHOLD_EXCEEDED");
  const zoneRule = rules.find((r) => r.rule_type === "RESTRICTED_ZONE_ENTRY");

  return (
    <div>
      <PageHeader
        title="System Settings & Rule Configuration"
        subtitle="Configure detection parameters, rule thresholds, operator preferences, and inspect backend diagnostics."
        breadcrumbs={["Command Portal", "System Settings"]}
        actions={
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 rounded border border-sentinel-border bg-white px-3 py-1.5 text-xs font-medium text-sentinel-text hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh Diagnostics
          </button>
        }
      />

      {loading && <LoadingSkeleton rows={6} />}
      {!loading && error && <ErrorState message={error} onRetry={loadData} />}

      {!loading && !error && settingsInfo && (
        <div className="space-y-5">
          <SystemHealthCard health={health} metrics={metrics} />

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* A. Detection Settings */}
            <section className="space-y-3 rounded border border-sentinel-border bg-white p-4">
              <div className="flex items-center justify-between border-b border-sentinel-border pb-2">
                <h2 className="text-sm font-semibold text-sentinel-navy">
                  A. Detection Settings (Backend Env Configured)
                </h2>
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-sentinel-muted">
                  READ-ONLY ENV / PER-JOB OVERRIDE
                </span>
              </div>
              <dl className="divide-y divide-sentinel-border text-xs">
                <div className="flex justify-between py-2">
                  <dt className="text-sentinel-muted">Default Confidence Threshold</dt>
                  <dd className="font-mono font-semibold">
                    {settingsInfo.default_confidence_threshold}
                  </dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-sentinel-muted">Model & Tracker</dt>
                  <dd className="font-mono">
                    {settingsInfo.yolo_model_path} + {settingsInfo.tracker_config}
                  </dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-sentinel-muted">Supported COCO Classes</dt>
                  <dd className="font-mono text-[11px]">
                    {metrics?.model_status.supported_classes.join(", ")}
                  </dd>
                </div>
              </dl>
              <p className="text-[11px] text-sentinel-muted">
                Per-video confidence threshold and frame sampling interval are set when uploading or
                processing a video. Global env defaults require updating{" "}
                <code>backend/.env</code>.
              </p>
            </section>

            {/* B. Crowd Settings */}
            <section className="space-y-3 rounded border border-sentinel-border bg-white p-4">
              <div className="flex items-center justify-between border-b border-sentinel-border pb-2">
                <h2 className="text-sm font-semibold text-sentinel-navy">
                  B. Crowd Threshold Settings
                </h2>
                <span className="rounded bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-sentinel-success">
                  BACKEND PERSISTED
                </span>
              </div>
              {crowdRule ? (
                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium">Threshold</label>
                      <input
                        type="number"
                        min={1}
                        value={crowdRule.threshold}
                        onChange={(e) =>
                          updateLocalRule(crowdRule.id, { threshold: Number(e.target.value) })
                        }
                        className="w-full rounded border border-sentinel-border px-2 py-1.5 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium">Persistence (s)</label>
                      <input
                        type="number"
                        min={0}
                        step="0.5"
                        value={crowdRule.persistence_duration}
                        onChange={(e) =>
                          updateLocalRule(crowdRule.id, {
                            persistence_duration: Number(e.target.value),
                          })
                        }
                        className="w-full rounded border border-sentinel-border px-2 py-1.5 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium">Cooldown (s)</label>
                      <input
                        type="number"
                        min={1}
                        value={crowdRule.cooldown_duration}
                        onChange={(e) =>
                          updateLocalRule(crowdRule.id, {
                            cooldown_duration: Number(e.target.value),
                          })
                        }
                        className="w-full rounded border border-sentinel-border px-2 py-1.5 font-mono text-xs"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRuleSave(crowdRule)}
                    className="inline-flex items-center gap-1.5 rounded bg-sentinel-navy px-3 py-1.5 text-xs font-semibold text-white hover:bg-sentinel-navy-secondary"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save Crowd Rule
                  </button>
                </div>
              ) : (
                <p className="text-xs text-sentinel-muted">Crowd rule not configured.</p>
              )}
            </section>

            {/* C. Zone Settings */}
            <section className="space-y-3 rounded border border-sentinel-border bg-white p-4">
              <div className="flex items-center justify-between border-b border-sentinel-border pb-2">
                <h2 className="text-sm font-semibold text-sentinel-navy">
                  C. Restricted-Zone Monitoring Settings
                </h2>
                <span className="rounded bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-sentinel-success">
                  BACKEND PERSISTED
                </span>
              </div>
              {zoneRule ? (
                <div className="space-y-3 text-xs">
                  <label className="flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={zoneRule.enabled}
                      onChange={(e) =>
                        updateLocalRule(zoneRule.id, { enabled: e.target.checked })
                      }
                      className="accent-sentinel-blue"
                    />
                    <span>Enable Restricted-Zone Polygon Entry Alerts</span>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium">Cooldown (s)</label>
                      <input
                        type="number"
                        min={1}
                        value={zoneRule.cooldown_duration}
                        onChange={(e) =>
                          updateLocalRule(zoneRule.id, {
                            cooldown_duration: Number(e.target.value),
                          })
                        }
                        className="w-full rounded border border-sentinel-border px-2 py-1.5 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium">Default Severity</label>
                      <select
                        value={zoneRule.severity}
                        onChange={(e) =>
                          updateLocalRule(zoneRule.id, {
                            severity: e.target.value as AlertRule["severity"],
                          })
                        }
                        className="w-full rounded border border-sentinel-border px-2 py-1.5 text-xs"
                      >
                        <option value="CRITICAL">CRITICAL</option>
                        <option value="HIGH">HIGH</option>
                        <option value="MEDIUM">MEDIUM</option>
                        <option value="LOW">LOW</option>
                      </select>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRuleSave(zoneRule)}
                    className="inline-flex items-center gap-1.5 rounded bg-sentinel-navy px-3 py-1.5 text-xs font-semibold text-white hover:bg-sentinel-navy-secondary"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save Zone Rule
                  </button>
                </div>
              ) : null}
            </section>

            {/* D & E. Alert Rules & Application Preferences */}
            <section className="space-y-3 rounded border border-sentinel-border bg-white p-4">
              <div className="flex items-center justify-between border-b border-sentinel-border pb-2">
                <h2 className="text-sm font-semibold text-sentinel-navy">
                  D & E. Alert Priorities & Operator Preferences
                </h2>
                <span className="rounded bg-amber-50 px-2 py-0.5 font-mono text-[10px] text-amber-800">
                  SESSION / BACKEND HYBRID
                </span>
              </div>

              <div className="space-y-2 text-xs">
                <label className="flex items-center justify-between rounded border border-sentinel-border bg-sentinel-bg px-3 py-2">
                  <span>Show Seeded DEMO DATA Records</span>
                  <input
                    type="checkbox"
                    checked={demoMode}
                    onChange={(e) => setDemoMode(e.target.checked)}
                    className="accent-sentinel-blue"
                  />
                </label>

                <label className="flex items-center justify-between rounded border border-sentinel-border bg-sentinel-bg px-3 py-2">
                  <span>Critical Alert Bell Indicator (Session Preference)</span>
                  <input
                    type="checkbox"
                    checked={notifyCritical}
                    onChange={(e) => setNotifyCritical(e.target.checked)}
                    className="accent-sentinel-blue"
                  />
                </label>

                <div className="flex items-center justify-between rounded border border-sentinel-border bg-sentinel-bg px-3 py-2">
                  <span>Time Format (Local UI Preference)</span>
                  <select
                    value={dateTimeFormat}
                    onChange={(e) => setDateTimeFormat(e.target.value as "24h" | "12h")}
                    className="rounded border border-sentinel-border bg-white px-2 py-1 text-xs"
                  >
                    <option value="24h">24-Hour Operational</option>
                    <option value="12h">12-Hour Standard</option>
                  </select>
                </div>
              </div>
              <p className="text-[11px] text-sentinel-muted">
                Operational Policy: {settingsInfo.human_in_the_loop_policy}
              </p>
            </section>
          </div>
        </div>
      )}
    </div>
  );
};
