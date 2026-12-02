import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Edit2, Info, Plus, RotateCcw, Trash2 } from "lucide-react";
import { ConfirmationDialog } from "../components/ConfirmationDialog";
import { DataTable, type ColumnDef } from "../components/DataTable";
import { DemoDataBadge } from "../components/DemoDataBadge";
import { ErrorState } from "../components/ErrorState";
import { LoadingSkeleton } from "../components/LoadingSkeleton";
import { PageHeader } from "../components/PageHeader";
import { SeverityBadge } from "../components/SeverityBadge";
import { StatusBadge } from "../components/StatusBadge";
import { useDemoMode } from "../contexts/DemoModeContext";
import { useToast } from "../contexts/ToastContext";
import { extractApiError, sentinelApi } from "../services/api";
import type { Camera, Zone, ZoneCreateInput, ZoneType } from "../types";

const DEFAULT_POLY: [number, number][] = [
  [0.2, 0.25],
  [0.8, 0.25],
  [0.8, 0.8],
  [0.2, 0.8],
];

const INITIAL_ZONE: ZoneCreateInput = {
  code: "",
  name: "",
  zone_type: "restricted",
  camera_id: null,
  severity_default: "high",
  crowd_threshold: 50,
  latitude: 12.976,
  longitude: 77.593,
  radius_m: 120,
  polygon_coordinates: JSON.stringify(DEFAULT_POLY),
  monitored_classes: "person,car,truck,bus,motorcycle,bicycle",
  cooldown_seconds: 20,
  description: "",
  is_active: true,
};

export const ZonesPage: React.FC = () => {
  const { demoMode } = useDemoMode();
  const { notify } = useToast();

  const [zones, setZones] = useState<Zone[]>([]);
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [form, setForm] = useState<ZoneCreateInput>(INITIAL_ZONE);
  const [polyPoints, setPolyPoints] = useState<[number, number][]>(DEFAULT_POLY);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Zone | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [zRes, cRes] = await Promise.all([
        sentinelApi.listZones(),
        sentinelApi.listCameras(),
      ]);
      setZones(zRes);
      setCameras(cRes);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCanvasClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Number(((e.clientX - rect.left) / rect.width).toFixed(3));
    const y = Number(((e.clientY - rect.top) / rect.height).toFixed(3));
    const next = [...polyPoints, [x, y] as [number, number]];
    setPolyPoints(next);
    setForm((prev) => ({ ...prev, polygon_coordinates: JSON.stringify(next) }));
  };

  const startEdit = (z: Zone) => {
    setEditingId(z.id);
    let parsedPoly = DEFAULT_POLY;
    if (z.polygon_coordinates) {
      try {
        const raw = JSON.parse(z.polygon_coordinates);
        if (Array.isArray(raw) && raw.length >= 3) parsedPoly = raw;
      } catch {
        parsedPoly = DEFAULT_POLY;
      }
    }
    setPolyPoints(parsedPoly);
    setForm({
      code: z.code,
      name: z.name,
      zone_type: z.zone_type,
      camera_id: z.camera_id,
      severity_default: z.severity_default,
      crowd_threshold: z.crowd_threshold,
      latitude: z.latitude,
      longitude: z.longitude,
      radius_m: z.radius_m,
      polygon_coordinates: JSON.stringify(parsedPoly),
      monitored_classes: z.monitored_classes,
      cooldown_seconds: z.cooldown_seconds,
      description: z.description || "",
      is_active: z.is_active,
    });
  };

  const resetForm = () => {
    setEditingId(null);
    setPolyPoints(DEFAULT_POLY);
    setForm(INITIAL_ZONE);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (polyPoints.length < 3) {
      notify({
        type: "warning",
        title: "Polygon Requires 3+ Vertices",
        message: "Click on the image-space polygon canvas to define at least 3 vertices.",
      });
      return;
    }

    setSubmitting(true);
    const payload: ZoneCreateInput = {
      ...form,
      crowd_threshold: form.zone_type === "restricted" ? null : form.crowd_threshold,
      polygon_coordinates: JSON.stringify(polyPoints),
    };

    try {
      if (editingId != null) {
        const updated = await sentinelApi.updateZone(editingId, payload);
        notify({ type: "success", title: `Zone ${updated.code} Updated` });
      } else {
        const created = await sentinelApi.createZone(payload);
        notify({ type: "success", title: `Zone ${created.code} Created` });
      }
      resetForm();
      await loadData();
    } catch (err) {
      notify({ type: "error", title: "Save Failed", message: extractApiError(err) });
    } finally {
      setSubmitting(false);
    }
  };

  const toggleActive = async (zone: Zone) => {
    try {
      await sentinelApi.updateZone(zone.id, { is_active: !zone.is_active });
      notify({
        type: "info",
        title: `${zone.code} ${!zone.is_active ? "Enabled" : "Disabled"}`,
      });
      await loadData();
    } catch (err) {
      notify({ type: "error", title: "Toggle Failed", message: extractApiError(err) });
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await sentinelApi.deleteZone(deleteTarget.id);
      notify({ type: "info", title: `Deleted ${deleteTarget.code}` });
      if (editingId === deleteTarget.id) resetForm();
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      notify({ type: "error", title: "Delete Failed", message: extractApiError(err) });
    }
  };

  const visibleZones = useMemo(
    () => (demoMode ? zones : zones.filter((z) => !z.is_demo_data)),
    [zones, demoMode]
  );

  const columns: ColumnDef<Zone>[] = [
    {
      key: "code",
      header: "Zone ID",
      sortValue: (r) => r.code,
      render: (r) => (
        <div>
          <span className="font-mono font-semibold text-sentinel-navy">{r.code}</span>
          {r.is_demo_data && (
            <div className="mt-0.5">
              <DemoDataBadge />
            </div>
          )}
        </div>
      ),
    },
    {
      key: "name",
      header: "Zone & Type",
      render: (r) => (
        <div>
          <p className="font-medium text-sentinel-text">{r.name}</p>
          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-sentinel-muted">
            <span>{r.zone_type.replace("_", " ")}</span>
            <SeverityBadge severity={r.severity_default} />
          </div>
        </div>
      ),
    },
    {
      key: "camera",
      header: "Camera",
      render: (r) => {
        const cam = cameras.find((c) => c.id === r.camera_id);
        return <span className="font-mono text-[11px]">{cam ? cam.code : "Any"}</span>;
      },
    },
    {
      key: "rules",
      header: "Rule Config",
      render: (r) => (
        <div className="font-mono text-[11px]">
          <p>Cooldown: {r.cooldown_seconds}s</p>
          <p className="text-sentinel-muted">
            {r.crowd_threshold ? `Crowd Limit: ${r.crowd_threshold}` : r.monitored_classes}
          </p>
        </div>
      ),
    },
    {
      key: "active",
      header: "Status",
      render: (r) => (
        <button type="button" onClick={() => toggleActive(r)} title="Toggle enabled/disabled">
          <StatusBadge value={r.is_active ? "active" : "inactive"} />
        </button>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      render: (r) => (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => startEdit(r)}
            className="inline-flex items-center gap-1 rounded border border-sentinel-border px-2 py-1 text-[11px] text-sentinel-navy hover:bg-sentinel-bg"
          >
            <Edit2 className="h-3 w-3" />
            Edit
          </button>
          <button
            type="button"
            onClick={() => setDeleteTarget(r)}
            className="inline-flex items-center gap-1 rounded border border-sentinel-border px-2 py-1 text-[11px] text-sentinel-critical hover:bg-red-50"
          >
            <Trash2 className="h-3 w-3" />
            Delete
          </button>
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Zone Configuration & Image-Space Polygon Editor"
        subtitle="Configure restricted zones, crowd-threshold zones, and normalized video-frame polygons."
        breadcrumbs={["Command Portal", "Zone Configuration"]}
      />

      <div className="mb-4 flex items-start gap-2 rounded border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs text-sentinel-navy">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-sentinel-blue" />
        <span>
          <strong>Coordinate Separation Notice:</strong> Geographical map coordinates (Latitude /
          Longitude / Radius) define situational map placement, while the{" "}
          <strong>Image-Space Video-Frame Polygon</strong> defines normalized{" "}
          <code>[0..1, 0..1]</code> boundaries inside video frames. They are not interchangeable
          without camera calibration.
        </span>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <form
          onSubmit={handleSubmit}
          className="space-y-3 rounded border border-sentinel-border bg-white p-4 lg:col-span-5"
        >
          <div className="flex items-center justify-between border-b border-sentinel-border pb-2">
            <h2 className="text-sm font-semibold text-sentinel-navy">
              {editingId ? `Edit Zone (${form.code})` : "Create Monitored Zone"}
            </h2>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs text-sentinel-blue hover:underline"
              >
                Cancel Edit
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-medium">Zone ID *</label>
              <input
                type="text"
                required
                minLength={3}
                disabled={editingId !== null}
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                placeholder="ZN-RST-04"
                className="w-full rounded border border-sentinel-border px-2.5 py-1.5 font-mono text-xs disabled:bg-sentinel-bg"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Zone Type</label>
              <select
                value={form.zone_type}
                onChange={(e) => setForm({ ...form, zone_type: e.target.value as ZoneType })}
                className="w-full rounded border border-sentinel-border px-2 py-1.5 text-xs"
              >
                <option value="restricted">Restricted Zone</option>
                <option value="crowd_threshold">Monitored / Crowd Zone</option>
                <option value="corridor">Custom Observation Corridor</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Zone Name *</label>
            <input
              type="text"
              required
              minLength={3}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="North Gate Restricted Buffer"
              className="w-full rounded border border-sentinel-border px-2.5 py-1.5 text-xs"
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium">Camera</label>
              <select
                value={form.camera_id ?? ""}
                onChange={(e) =>
                  setForm({
                    ...form,
                    camera_id: e.target.value ? Number(e.target.value) : null,
                  })
                }
                className="w-full rounded border border-sentinel-border px-2 py-1.5 text-xs"
              >
                <option value="">Any Camera</option>
                {cameras.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Severity</label>
              <select
                value={form.severity_default}
                onChange={(e) =>
                  setForm({
                    ...form,
                    severity_default: e.target.value as "critical" | "high" | "medium" | "low",
                  })
                }
                className="w-full rounded border border-sentinel-border px-2 py-1.5 text-xs"
              >
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Cooldown (s)</label>
              <input
                type="number"
                min={1}
                value={form.cooldown_seconds ?? 20}
                onChange={(e) => setForm({ ...form, cooldown_seconds: Number(e.target.value) })}
                className="w-full rounded border border-sentinel-border px-2 py-1.5 font-mono text-xs"
              />
            </div>
          </div>

          {/* Interactive Image-Space Video-Frame Polygon Editor */}
          <div className="space-y-1.5 rounded border border-sentinel-border bg-sentinel-bg p-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-sentinel-navy">
                Video-Frame Polygon Editor (Click to add vertices)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setPolyPoints([])}
                  className="text-sentinel-critical hover:underline"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => setPolyPoints(DEFAULT_POLY)}
                  className="inline-flex items-center gap-0.5 text-sentinel-blue hover:underline"
                >
                  <RotateCcw className="h-3 w-3" />
                  Default Box
                </button>
              </div>
            </div>

            <svg
              viewBox="0 0 320 180"
              onClick={handleCanvasClick}
              className="h-36 w-full cursor-crosshair rounded border border-slate-700 bg-slate-900"
            >
              {polyPoints.length >= 2 && (
                <polygon
                  points={polyPoints.map(([x, y]) => `${x * 320},${y * 180}`).join(" ")}
                  fill="rgba(200, 61, 69, 0.25)"
                  stroke="#C83D45"
                  strokeWidth="2"
                />
              )}
              {polyPoints.map(([x, y], idx) => (
                <circle
                  key={idx}
                  cx={x * 320}
                  cy={y * 180}
                  r="4"
                  fill="#FFFFFF"
                  stroke="#1E5AA8"
                  strokeWidth="1.5"
                />
              ))}
            </svg>
            <p className="truncate font-mono text-[10px] text-sentinel-muted">
              Vertices ({polyPoints.length}): {JSON.stringify(polyPoints)}
            </p>
          </div>

          {form.zone_type !== "restricted" ? (
            <div>
              <label className="mb-1 block text-xs font-medium">Crowd Threshold (persons)</label>
              <input
                type="number"
                min={1}
                value={form.crowd_threshold ?? 50}
                onChange={(e) => setForm({ ...form, crowd_threshold: Number(e.target.value) })}
                className="w-full rounded border border-sentinel-border px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-xs font-medium">
                Monitored Classes (comma-separated)
              </label>
              <input
                type="text"
                value={form.monitored_classes ?? "person,car,truck"}
                onChange={(e) => setForm({ ...form, monitored_classes: e.target.value })}
                className="w-full rounded border border-sentinel-border px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium">Map Lat</label>
              <input
                type="number"
                step="0.0001"
                value={form.latitude}
                onChange={(e) => setForm({ ...form, latitude: Number(e.target.value) })}
                className="w-full rounded border border-sentinel-border px-2 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Map Lng</label>
              <input
                type="number"
                step="0.0001"
                value={form.longitude}
                onChange={(e) => setForm({ ...form, longitude: Number(e.target.value) })}
                className="w-full rounded border border-sentinel-border px-2 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Radius (m)</label>
              <input
                type="number"
                min={10}
                value={form.radius_m}
                onChange={(e) => setForm({ ...form, radius_m: Number(e.target.value) })}
                className="w-full rounded border border-sentinel-border px-2 py-1.5 font-mono text-xs"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded bg-sentinel-navy py-2 text-xs font-semibold text-white hover:bg-sentinel-navy-secondary disabled:opacity-60"
          >
            <Plus className="h-3.5 w-3.5" />
            {submitting ? "Saving..." : editingId ? "Update Zone" : "Save Monitored Zone"}
          </button>
        </form>

        <div className="lg:col-span-7">
          {loading && <LoadingSkeleton rows={5} />}
          {!loading && error && <ErrorState message={error} onRetry={loadData} />}
          {!loading && !error && (
            <DataTable
              rows={visibleZones}
              columns={columns}
              rowKey={(r) => r.id}
              pageSize={7}
              emptyMessage="No monitoring zones configured."
            />
          )}
        </div>
      </div>

      <ConfirmationDialog
        open={deleteTarget !== null}
        title="Delete Monitored Zone"
        message={`Delete zone ${deleteTarget?.code} (${deleteTarget?.name})?`}
        confirmLabel="Delete Zone"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
