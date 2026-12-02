import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { AlertAlarmModal } from "../components/AlertAlarmModal";
import { AppHeader } from "../components/AppHeader";
import { Sidebar } from "../components/Sidebar";
import { useAuth } from "../contexts/AuthContext";
import { useDemoMode } from "../contexts/DemoModeContext";
import { useToast } from "../contexts/ToastContext";
import { LoginPage } from "../pages/LoginPage";
import { sentinelApi } from "../services/api";
import type { Incident, SystemHealth } from "../types";
import { alarmAudio } from "../utils/alarmAudio";

export const PortalLayout: React.FC = () => {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [openIncidents, setOpenIncidents] = useState<Incident[]>([]);
  const [acknowledgedIds, setAcknowledgedIds] = useState<number[]>([]);
  const [acknowledging, setAcknowledging] = useState(false);
  const [testAlert, setTestAlert] = useState<Incident | null>(null);

  const { operator } = useAuth();
  const { demoMode } = useDemoMode();
  const { notify } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const isVideoSurveillancePage = location.pathname.startsWith("/video-surveillance");

  useEffect(() => {
    if (isVideoSurveillancePage) {
      alarmAudio.stop();
    }
  }, [isVideoSurveillancePage]);

  const loadHeaderStatus = useCallback(async () => {
    try {
      const [healthRes, incidentsRes] = await Promise.all([
        sentinelApi.getHealth(),
        sentinelApi.listIncidents({ status: "open" }),
      ]);
      setHealth(healthRes);
      setOpenIncidents(incidentsRes);
    } catch {
      setHealth(null);
    }
  }, []);

  useEffect(() => {
    if (!operator) {
      alarmAudio.stop();
      return;
    }
    loadHeaderStatus();
    const timer = setInterval(loadHeaderStatus, 5000);
    const onRefresh = () => {
      loadHeaderStatus();
    };
    window.addEventListener("centrix:incidents-updated", onRefresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("centrix:incidents-updated", onRefresh);
    };
  }, [operator, loadHeaderStatus]);

  const unacknowledgedOpenAlerts = useMemo(() => {
    const filtered = openIncidents.filter((inc) => {
      if (!demoMode && inc.is_demo_data) return false;
      return !acknowledgedIds.includes(inc.id);
    });
    if (testAlert) {
      return [testAlert, ...filtered.filter((f) => f.id !== testAlert.id)];
    }
    return filtered;
  }, [openIncidents, demoMode, acknowledgedIds, testAlert]);

  const handleAcknowledgeYes = async (openInQueue: boolean) => {
    const targets = unacknowledgedOpenAlerts;
    setAcknowledging(true);
    try {
      const realTargets = targets.filter((t) => t.id > 0);
      await Promise.all(
        realTargets.map((inc) =>
          sentinelApi
            .reviewIncident(inc.id, {
              status: "under_review",
              operator_notes: "Operator responded YES to high-frequency alert alarm and initiated review.",
              reviewed_by: operator?.name || "Duty Operator",
            })
            .catch(() => null)
        )
      );
      setAcknowledgedIds((prev) => [
        ...prev,
        ...realTargets.map((t) => t.id),
      ]);
      setTestAlert(null);
      alarmAudio.stop();
      notify({
        type: "success",
        title: "Alert Alarm Acknowledged",
        message: `${targets.length} alert(s) acknowledged with YES. Alarm silenced.`,
      });
      await loadHeaderStatus();
      if (openInQueue) {
        const firstReal = realTargets[0];
        navigate(firstReal ? `/incidents?selected=${firstReal.id}` : "/incidents");
      }
    } finally {
      setAcknowledging(false);
    }
  };

  const handleTriggerTestAlarm = () => {
    alarmAudio.unlock();
    setTestAlert({
      id: -1,
      incident_code: "TEST-ALARM-01",
      title: "High-Frequency Alert Alarm Test",
      category: "crowd_threshold",
      priority: "critical",
      priority_score: 95,
      status: "open",
      camera_id: null,
      zone_id: null,
      video_job_id: null,
      rule_triggered: "ALARM_TEST",
      tracking_id: null,
      observable_condition:
        "Operator-initiated alarm test. Click YES below to verify alarm silencing.",
      ai_summary: "DEMO DATA: Alarm audio & acknowledgment verification.",
      confidence_score: 1,
      object_count: 1,
      latitude: 12.9762,
      longitude: 77.5929,
      frame_number: null,
      frame_timestamp_sec: null,
      evidence_path: null,
      operator_notes: null,
      reviewed_by: null,
      reviewed_at: null,
      is_demo_data: true,
      detected_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
  };

  if (!operator) {
    return <LoginPage />;
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-sentinel-bg">
      <AppHeader
        health={health}
        openIncidents={openIncidents}
        alarmActive={!isVideoSurveillancePage && unacknowledgedOpenAlerts.length > 0}
        onTriggerTestAlarm={handleTriggerTestAlarm}
        onOpenMobileMenu={() => setMobileOpen(true)}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          collapsed={collapsed}
          onToggleCollapse={() => setCollapsed((prev) => !prev)}
          mobileOpen={mobileOpen}
          onCloseMobile={() => setMobileOpen(false)}
        />

        <main className="flex min-w-0 flex-1 flex-col overflow-y-auto p-4 sm:p-5 lg:p-6">
          <div className="flex-1">
            <Outlet />
          </div>
        </main>
      </div>

      <AlertAlarmModal
        alerts={isVideoSurveillancePage ? [] : unacknowledgedOpenAlerts}
        acknowledging={acknowledging}
        onAcknowledgeYes={handleAcknowledgeYes}
      />
    </div>
  );
};
