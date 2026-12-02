import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CheckSquare, Download, ExternalLink, ImageOff } from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import { useToast } from "../contexts/ToastContext";
import { extractApiError, sentinelApi } from "../services/api";
import type { Camera, Incident, IncidentStatus, OperatorReview } from "../types";
import { formatDateTime, labelize } from "../utils/formatters";
import { DemoDataBadge } from "./DemoDataBadge";
import { SeverityBadge } from "./SeverityBadge";
import { StatusBadge } from "./StatusBadge";

interface IncidentDetailPanelProps {
  incident: Incident | null;
  cameras?: Camera[];
  onUpdated?: (updated: Incident) => void;
}

export const IncidentDetailPanel: React.FC<IncidentDetailPanelProps> = ({
  incident,
  cameras = [],
  onUpdated,
}) => {
  const { operator } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();

  const [reviewStatus, setReviewStatus] = useState<IncidentStatus>("under_review");
  const [notes, setNotes] = useState("");
  const [reviews, setReviews] = useState<OperatorReview[]>([]);
  const [imgError, setImgError] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setImgError(false);
    if (!incident) {
      setReviews([]);
      return;
    }
    setReviewStatus(incident.status === "open" ? "under_review" : incident.status);
    setNotes(incident.operator_notes || "");
    sentinelApi
      .getIncidentReviews(incident.id)
      .then(setReviews)
      .catch(() => setReviews([]));
  }, [incident]);

  if (!incident) {
    return (
      <div className="rounded border border-sentinel-border bg-white p-6 text-center text-xs text-sentinel-muted">
        Select an incident record to inspect evidence, review history, and log operator decisions.
      </div>
    );
  }

  const camera = cameras.find((c) => c.id === incident.camera_id);
  const evidenceUrl = incident.evidence_path
    ? sentinelApi.getIncidentEvidenceUrl(incident.id)
    : null;

  const submitDecision = async (targetStatus: IncidentStatus, defaultRemark?: string) => {
    const finalNotes = (notes.trim() || defaultRemark || "").trim();
    if (finalNotes.length < 3) {
      notify({
        type: "warning",
        title: "Remarks Required",
        message: "Provide operator review remarks (minimum 3 characters).",
      });
      return;
    }
    setSaving(true);
    try {
      const updated = await sentinelApi.reviewIncident(incident.id, {
        status: targetStatus,
        operator_notes: finalNotes,
        reviewed_by: operator?.name || "Duty Operator",
      });
      notify({
        type: "success",
        title: `${updated.incident_code} Updated`,
        message: `Status recorded as '${updated.status}'. Audit log updated.`,
      });
      onUpdated?.(updated);
      const history = await sentinelApi.getIncidentReviews(updated.id);
      setReviews(history);
    } catch (err) {
      notify({ type: "error", title: "Review Failed", message: extractApiError(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 rounded border border-sentinel-border bg-white p-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-sentinel-border pb-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-bold text-sentinel-navy">
              {incident.incident_code}
            </span>
            <SeverityBadge severity={incident.priority} />
            <StatusBadge value={incident.status} />
            {incident.is_demo_data && <DemoDataBadge />}
          </div>
          <h2 className="mt-1.5 text-sm font-semibold text-sentinel-text">{incident.title}</h2>
        </div>
        {incident.video_job_id != null && (
          <button
            type="button"
            onClick={() =>
              navigate(
                `/video-surveillance?video=${incident.video_job_id}${
                  incident.frame_timestamp_sec != null
                    ? `&t=${incident.frame_timestamp_sec}`
                    : ""
                }`
              )
            }
            className="inline-flex items-center gap-1 rounded border border-sentinel-border bg-sentinel-bg px-2.5 py-1 text-[11px] font-semibold text-sentinel-navy hover:bg-slate-200/70"
          >
            <ExternalLink className="h-3 w-3" />
            Jump to Timestamp ({incident.frame_timestamp_sec?.toFixed(1) ?? "0.0"}s)
          </button>
        )}
      </div>

      {/* Key Facts */}
      <div className="grid grid-cols-2 gap-2 rounded border border-sentinel-border bg-sentinel-bg p-3 text-[11px]">
        <div>
          <span className="text-sentinel-muted">Category:</span>{" "}
          <strong className="text-sentinel-text">{labelize(incident.category)}</strong>
        </div>
        <div>
          <span className="text-sentinel-muted">Rule Triggered:</span>{" "}
          <strong className="font-mono text-sentinel-navy">
            {incident.rule_triggered || "Configured Policy"}
          </strong>
        </div>
        <div>
          <span className="text-sentinel-muted">Camera:</span>{" "}
          <strong className="text-sentinel-text">
            {camera ? `${camera.code} (${camera.name})` : `Sensor #${incident.camera_id ?? "N/A"}`}
          </strong>
        </div>
        <div>
          <span className="text-sentinel-muted">Detected:</span>{" "}
          <strong className="text-sentinel-text">{formatDateTime(incident.detected_at)}</strong>
        </div>
        <div>
          <span className="text-sentinel-muted">Coordinates (Camera):</span>{" "}
          <strong className="font-mono text-sentinel-text">
            {incident.latitude.toFixed(4)}, {incident.longitude.toFixed(4)}
          </strong>
        </div>
        <div>
          <span className="text-sentinel-muted">Confidence / Count:</span>{" "}
          <strong className="font-mono text-sentinel-text">
            {Math.round(incident.confidence_score * 100)}% · {incident.object_count} obj
          </strong>
        </div>
      </div>

      {/* Observable Condition & AI Factual Summary */}
      <div className="space-y-2 text-xs">
        <div className="rounded border border-sentinel-border p-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-sentinel-muted">
            Observable Condition
          </p>
          <p className="mt-0.5 text-sentinel-text">{incident.observable_condition}</p>
        </div>
        <div className="rounded border border-blue-200 bg-blue-50/70 p-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-sentinel-blue">
            Factual AI-Generated Summary (Deterministic Template)
          </p>
          <p className="mt-0.5 text-sentinel-navy">{incident.ai_summary}</p>
        </div>
      </div>

      {/* Evidence Snapshot */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-sentinel-navy">Captured Frame Evidence</span>
          {evidenceUrl && !imgError && (
            <a
              href={evidenceUrl}
              download={`${incident.incident_code}_evidence.jpg`}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-sentinel-blue hover:underline"
            >
              <Download className="h-3 w-3" />
              Download Evidence
            </a>
          )}
        </div>
        {evidenceUrl && !imgError ? (
          <img
            src={evidenceUrl}
            alt={`Evidence snapshot for ${incident.incident_code}`}
            onError={() => setImgError(true)}
            className="max-h-52 w-full rounded border border-sentinel-border bg-black object-contain"
          />
        ) : (
          <div className="flex h-28 flex-col items-center justify-center rounded border border-dashed border-sentinel-border bg-sentinel-bg text-[11px] text-sentinel-muted">
            <ImageOff className="mb-1 h-4 w-4" />
            <span>
              {incident.is_demo_data
                ? "DEMO DATA record — process a real video to inspect captured frame evidence."
                : "No evidence snapshot attached to this incident."}
            </span>
          </div>
        )}
      </div>

      {/* Operator Actions */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitDecision(reviewStatus);
        }}
        className="space-y-2.5 border-t border-sentinel-border pt-3"
      >
        <p className="flex items-center gap-1.5 text-xs font-semibold text-sentinel-navy">
          <CheckSquare className="h-3.5 w-3.5 text-sentinel-blue" />
          Human-in-the-Loop Operator Review
        </p>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            disabled={saving}
            onClick={() => submitDecision("under_review", "Marked as under operator review.")}
            className="rounded border border-sentinel-blue bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-sentinel-blue hover:bg-blue-100 disabled:opacity-50"
          >
            Mark as Reviewed
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => submitDecision("verified", "Verified observable condition.")}
            className="rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-sentinel-success hover:bg-emerald-100 disabled:opacity-50"
          >
            Verify Condition
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => submitDecision("resolved", "Resolved by command operator.")}
            className="rounded border border-sentinel-border bg-sentinel-bg px-2.5 py-1 text-[11px] font-semibold text-sentinel-navy hover:bg-slate-200 disabled:opacity-50"
          >
            Mark as Resolved
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <select
            value={reviewStatus}
            onChange={(e) => setReviewStatus(e.target.value as IncidentStatus)}
            className="rounded border border-sentinel-border px-2 py-1.5 text-xs"
            aria-label="Review status"
          >
            <option value="under_review">Under Review</option>
            <option value="verified">Verified</option>
            <option value="resolved">Resolved</option>
            <option value="dismissed">Dismissed</option>
          </select>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Operator remarks (logged in audit trail)..."
            className="rounded border border-sentinel-border px-2.5 py-1.5 text-xs sm:col-span-2"
          />
        </div>

        <button
          type="submit"
          disabled={saving}
          className="w-full rounded bg-sentinel-navy py-2 text-xs font-semibold text-white hover:bg-sentinel-navy-secondary disabled:opacity-60"
        >
          {saving ? "Recording Decision..." : "Save Review Remarks & Audit Log"}
        </button>
      </form>

      {/* Review History */}
      {reviews.length > 0 && (
        <div className="border-t border-sentinel-border pt-3">
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-sentinel-muted">
            Operator Review History ({reviews.length})
          </p>
          <div className="max-h-32 space-y-1.5 overflow-y-auto">
            {reviews.map((rev) => (
              <div
                key={rev.id}
                className="rounded border border-sentinel-border bg-sentinel-bg px-2.5 py-1.5 text-[11px]"
              >
                <div className="flex justify-between">
                  <span className="font-semibold text-sentinel-navy">{rev.reviewer}</span>
                  <span className="font-mono text-sentinel-muted">
                    {formatDateTime(rev.reviewed_at)}
                  </span>
                </div>
                <p className="text-sentinel-text">
                  Status: <strong>{rev.review_status}</strong> — {rev.remarks}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
