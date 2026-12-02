import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Edit2, Info, Plus, Trash2 } from "lucide-react";
import { ConfirmationDialog } from "../components/ConfirmationDialog";
import { DataTable, type ColumnDef } from "../components/DataTable";
import { DemoDataBadge } from "../components/DemoDataBadge";
import { ErrorState } from "../components/ErrorState";
import { FilterBar } from "../components/FilterBar";
import { InteractiveMap } from "../components/InteractiveMap";
import { LoadingSkeleton } from "../components/LoadingSkeleton";
import { PageHeader } from "../components/PageHeader";
import { StatusBadge } from "../components/StatusBadge";
import { useDemoMode } from "../contexts/DemoModeContext";
import { useToast } from "../contexts/ToastContext";
import { extractApiError, sentinelApi } from "../services/api";
import type { Camera, CameraCreateInput, CameraStatus } from "../types";

const INITIAL_FORM: CameraCreateInput = {
  code: "",
  name: "",
  sector: "",
  latitude: 12.976,
  longitude: 77.593,
  altitude_m: 115,
  stream_type: "UAV Aerial Feed",
  status: "online",
  resolution: "1920x1080",
  fps: 30,
};

export const CamerasPage: React.FC = () => {
  const { demoMode } = useDemoMode();
  const { notify } = useToast();

  const [cameras, setCameras] = useState<Camera[]>([]);
  const [form, setForm] = useState<CameraCreateInput>(INITIAL_FORM);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Camera | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadCameras = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setCameras(await sentinelApi.listCameras());
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCameras();
  }, [loadCameras]);

  const startEdit = (cam: Camera) => {
    setEditingId(cam.id);
    setForm({
      code: cam.code,
      name: cam.name,
      sector: cam.sector,
      latitude: cam.latitude,
      longitude: cam.longitude,
      altitude_m: cam.altitude_m,
      stream_type: cam.stream_type,
      status: cam.status,
      resolution: cam.resolution,
      fps: cam.fps,
    });
  };

  const resetForm = () => {
    setEditingId(null);
    setForm(INITIAL_FORM);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (editingId != null) {
        const updated = await sentinelApi.updateCamera(editingId, {
          name: form.name,
          sector: form.sector,
          latitude: form.latitude,
          longitude: form.longitude,
          altitude_m: form.altitude_m,
          stream_type: form.stream_type,
          status: form.status,
          resolution: form.resolution,
          fps: form.fps,
        });
        notify({ type: "success", title: `Updated ${updated.code}` });
      } else {
        const created = await sentinelApi.createCamera(form);
        notify({
          type: "success",
          title: `Registered ${created.code}`,
          message: `${created.name} persisted in registry.`,
        });
      }
      resetForm();
      await loadCameras();
    } catch (err) {
      notify({ type: "error", title: "Save Failed", message: extractApiError(err) });
    } finally {
      setSubmitting(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await sentinelApi.deleteCamera(deleteTarget.id);
      notify({ type: "info", title: `Removed ${deleteTarget.code}` });
      if (editingId === deleteTarget.id) resetForm();
      setDeleteTarget(null);
      await loadCameras();
    } catch (err) {
      notify({ type: "error", title: "Delete Failed", message: extractApiError(err) });
    }
  };

  const visibleCameras = useMemo(() => {
    return cameras.filter((c) => {
      if (!demoMode && c.is_demo_data) return false;
      if (statusFilter && c.status !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        if (
          !c.code.toLowerCase().includes(q) &&
          !c.name.toLowerCase().includes(q) &&
          !c.sector.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [cameras, demoMode, statusFilter, search]);

  const columns: ColumnDef<Camera>[] = [
    {
      key: "code",
      header: "Camera ID",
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
      header: "Camera Name & Location",
      sortValue: (r) => r.name,
      render: (r) => (
        <div>
          <p className="font-medium text-sentinel-text">{r.name}</p>
          <p className="text-[11px] text-sentinel-muted">
            {r.sector} · {r.stream_type}
          </p>
        </div>
      ),
    },
    {
      key: "coords",
      header: "Coordinates",
      render: (r) => (
        <div className="font-mono text-[11px]">
          <p>
            {r.latitude.toFixed(4)}, {r.longitude.toFixed(4)}
          </p>
          <p className="text-sentinel-muted">
            Alt {r.altitude_m}m · {r.resolution}
          </p>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      sortValue: (r) => r.status,
      render: (r) => <StatusBadge value={r.status} />,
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
        title="Camera Registry & Location Management"
        subtitle="Register, edit, and geolocate aerial and fixed camera metadata records for surveillance video association."
        breadcrumbs={["Command Portal", "Camera Management"]}
      />

      <div className="mb-4 flex items-start gap-2 rounded border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs text-sentinel-navy">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-sentinel-blue" />
        <span>
          Registered camera records store operational metadata and geospatial coordinates for
          uploaded recordings; they do not represent live connected drone hardware streams.
        </span>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <form
          onSubmit={handleSubmit}
          className="space-y-3 rounded border border-sentinel-border bg-white p-4 lg:col-span-4"
        >
          <div className="flex items-center justify-between border-b border-sentinel-border pb-2">
            <h2 className="text-sm font-semibold text-sentinel-navy">
              {editingId ? `Edit Camera (${form.code})` : "Add Camera Record"}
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
              <label className="mb-1 block text-xs font-medium">Camera ID *</label>
              <input
                type="text"
                required
                minLength={3}
                disabled={editingId !== null}
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                placeholder="CAM-UAV-05"
                className="w-full rounded border border-sentinel-border px-2.5 py-1.5 font-mono text-xs disabled:bg-sentinel-bg"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as CameraStatus })}
                className="w-full rounded border border-sentinel-border px-2 py-1.5 text-xs"
              >
                <option value="online">Online</option>
                <option value="standby">Standby</option>
                <option value="maintenance">Maintenance</option>
                <option value="offline">Offline</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Camera Name *</label>
            <input
              type="text"
              required
              minLength={3}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="South Rail Overpass UAV-05"
              className="w-full rounded border border-sentinel-border px-2.5 py-1.5 text-xs"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Location Name / Sector *</label>
            <input
              type="text"
              required
              minLength={2}
              value={form.sector}
              onChange={(e) => setForm({ ...form, sector: e.target.value })}
              placeholder="Sector E - South Corridor"
              className="w-full rounded border border-sentinel-border px-2.5 py-1.5 text-xs"
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium">Latitude *</label>
              <input
                type="number"
                step="0.0001"
                required
                min={-90}
                max={90}
                value={form.latitude}
                onChange={(e) => setForm({ ...form, latitude: Number(e.target.value) })}
                className="w-full rounded border border-sentinel-border px-2 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Longitude *</label>
              <input
                type="number"
                step="0.0001"
                required
                min={-180}
                max={180}
                value={form.longitude}
                onChange={(e) => setForm({ ...form, longitude: Number(e.target.value) })}
                className="w-full rounded border border-sentinel-border px-2 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Alt (m)</label>
              <input
                type="number"
                min={0}
                value={form.altitude_m}
                onChange={(e) => setForm({ ...form, altitude_m: Number(e.target.value) })}
                className="w-full rounded border border-sentinel-border px-2 py-1.5 font-mono text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium">Camera Type</label>
              <input
                type="text"
                value={form.stream_type}
                onChange={(e) => setForm({ ...form, stream_type: e.target.value })}
                className="w-full rounded border border-sentinel-border px-2 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Resolution</label>
              <input
                type="text"
                value={form.resolution}
                onChange={(e) => setForm({ ...form, resolution: e.target.value })}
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
            {submitting
              ? "Saving..."
              : editingId
                ? "Update Camera Record"
                : "Register Camera"}
          </button>
        </form>

        <div className="space-y-4 lg:col-span-8">
          <FilterBar
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search camera ID, name, or sector..."
            onReset={() => {
              setSearch("");
              setStatusFilter("");
            }}
          >
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded border border-sentinel-border px-2.5 py-1.5 text-xs"
            >
              <option value="">All Statuses</option>
              <option value="online">Online</option>
              <option value="standby">Standby</option>
              <option value="maintenance">Maintenance</option>
              <option value="offline">Offline</option>
            </select>
          </FilterBar>

          {loading && <LoadingSkeleton rows={4} />}
          {!loading && error && <ErrorState message={error} onRetry={loadCameras} />}
          {!loading && !error && (
            <>
              <DataTable
                rows={visibleCameras}
                columns={columns}
                rowKey={(r) => r.id}
                pageSize={5}
                emptyMessage="No camera records available. Register a camera to begin monitoring."
              />

              <div className="rounded border border-sentinel-border bg-white p-3">
                <p className="mb-2 text-xs font-semibold text-sentinel-navy">
                  Camera Locations Map Preview
                </p>
                <InteractiveMap
                  cameras={visibleCameras}
                  zones={[]}
                  incidents={[]}
                  heightClass="h-[260px]"
                />
              </div>
            </>
          )}
        </div>
      </div>

      <ConfirmationDialog
        open={deleteTarget !== null}
        title="Delete Camera Record"
        message={`Remove camera ${deleteTarget?.code} (${deleteTarget?.name}) from the registry?`}
        confirmLabel="Remove Camera"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
