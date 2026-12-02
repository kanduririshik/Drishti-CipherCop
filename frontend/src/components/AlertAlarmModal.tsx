import React, { useEffect, useState } from "react";
import { AlertTriangle, Check, Volume2 } from "lucide-react";
import type { Incident } from "../types";
import { alarmAudio } from "../utils/alarmAudio";
import { formatDateTime, labelize } from "../utils/formatters";
import { DemoDataBadge } from "./DemoDataBadge";
import { SeverityBadge } from "./SeverityBadge";

interface AlertAlarmModalProps {
  alerts: Incident[];
  acknowledging: boolean;
  onAcknowledgeYes: (openInQueue: boolean) => void;
}

export const AlertAlarmModal: React.FC<AlertAlarmModalProps> = ({
  alerts,
  acknowledging,
  onAcknowledgeYes,
}) => {
  const [audioBlocked, setAudioBlocked] = useState(false);

  useEffect(() => {
    if (alerts.length === 0) {
      alarmAudio.stop();
      setAudioBlocked(false);
      return;
    }

    let cancelled = false;
    alarmAudio.start().then((ok) => {
      if (!cancelled && !alarmAudio.isMuted()) setAudioBlocked(!ok);
    });

    const unlockOnGesture = () => {
      alarmAudio.unlock().then((ok) => {
        if (!cancelled && ok) setAudioBlocked(false);
      });
    };

    window.addEventListener("pointerdown", unlockOnGesture);
    window.addEventListener("keydown", unlockOnGesture);
    return () => {
      cancelled = true;
      window.removeEventListener("pointerdown", unlockOnGesture);
      window.removeEventListener("keydown", unlockOnGesture);
      alarmAudio.stop();
    };
  }, [alerts.length]);

  if (alerts.length === 0) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-sentinel-navy/80 p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="sentinel-alarm-heading"
    >
      <div className="w-full max-w-xl overflow-hidden rounded border-2 border-sentinel-critical bg-white shadow-2xl">
        {/* Top Critical Alarm Banner */}
        <div className="flex items-center justify-between bg-sentinel-critical px-4 py-3 text-white">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-5 w-5 animate-pulse" />
            <div>
              <h2 id="sentinel-alarm-heading" className="text-sm font-bold tracking-wider uppercase">
                ACTIVE PUBLIC SAFETY ALERT ALARM ({alerts.length})
              </h2>
              <p className="text-[11px] text-red-100">
                High-frequency warning alarm active — click YES to acknowledge and silence.
              </p>
            </div>
          </div>
          <Volume2 className="h-5 w-5 animate-pulse" />
        </div>

        <div className="space-y-3 p-4">
          {audioBlocked && (
            <button
              type="button"
              onClick={() =>
                alarmAudio.start().then((ok) => {
                  setAudioBlocked(!ok);
                })
              }
              className="flex w-full items-center justify-center gap-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
            >
              <Volume2 className="h-4 w-4" />
              Browser blocked autoplay audio — Click here to activate high-frequency alarm sound
            </button>
          )}

          <p className="text-xs text-sentinel-text">
            Unacknowledged alert condition(s) require immediate operator confirmation. The alarm
            will continue until you respond <strong>YES</strong>.
          </p>

          <div className="max-h-60 space-y-2 overflow-y-auto rounded border border-sentinel-border bg-sentinel-bg p-2.5">
            {alerts.map((inc) => (
              <div
                key={inc.id}
                className="rounded border border-sentinel-border bg-white p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-bold text-sentinel-navy">
                      {inc.incident_code}
                    </span>
                    <SeverityBadge severity={inc.priority} />
                    {inc.is_demo_data && <DemoDataBadge />}
                  </div>
                  <span className="font-mono text-[10px] text-sentinel-muted">
                    {formatDateTime(inc.detected_at)}
                  </span>
                </div>
                <p className="mt-1 font-semibold text-sentinel-text">{inc.title}</p>
                <p className="mt-0.5 text-[11px] text-sentinel-muted">
                  {labelize(inc.category)} — {inc.observable_condition}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Mandatory YES Response Footer (no cancel / no close) */}
        <div className="flex flex-col gap-2 border-t border-sentinel-border bg-sentinel-bg px-4 py-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={acknowledging}
            onClick={() => onAcknowledgeYes(false)}
            className="inline-flex items-center justify-center gap-1.5 rounded border border-sentinel-navy bg-white px-4 py-2 text-xs font-bold text-sentinel-navy hover:bg-slate-100 disabled:opacity-60"
          >
            <Check className="h-4 w-4 text-sentinel-success" />
            {acknowledging ? "Responding..." : "YES — Silence Alarm & Acknowledge"}
          </button>
          <button
            type="button"
            disabled={acknowledging}
            onClick={() => onAcknowledgeYes(true)}
            className="inline-flex items-center justify-center gap-1.5 rounded bg-sentinel-critical px-4 py-2 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-60"
          >
            <Check className="h-4 w-4" />
            {acknowledging ? "Responding..." : "YES — Acknowledge & Inspect Alert"}
          </button>
        </div>
      </div>
    </div>
  );
};
