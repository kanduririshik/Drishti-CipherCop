import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./contexts/AuthContext";
import { DemoModeProvider } from "./contexts/DemoModeContext";
import { ToastProvider } from "./contexts/ToastContext";
import { PortalLayout } from "./layouts/PortalLayout";
import { AnalyticsReportsPage } from "./pages/AnalyticsReportsPage";
import { CrowdIntelligencePage } from "./pages/CrowdIntelligencePage";
import { DashboardPage } from "./pages/DashboardPage";
import { FacialScanningPage } from "./pages/FacialScanningPage";
import { GeospatialIntelligencePage } from "./pages/GeospatialIntelligencePage";
import { IncidentsPage } from "./pages/IncidentsPage";
import { IncidentTimelinePage } from "./pages/IncidentTimelinePage";
import { LiveMonitoringPage } from "./pages/LiveMonitoringPage";
import { VideoSurveillancePage } from "./pages/VideoSurveillancePage";

export const App: React.FC = () => {
  return (
    <AuthProvider>
      <DemoModeProvider>
        <ToastProvider>
          <BrowserRouter basename={import.meta.env.BASE_URL}>
            <Routes>
              <Route element={<PortalLayout />}>
                <Route path="/" element={<DashboardPage />} />
                <Route path="/video-surveillance" element={<VideoSurveillancePage />} />
                <Route path="/facial-scanning" element={<FacialScanningPage />} />
                <Route path="/live-monitoring" element={<LiveMonitoringPage />} />
                <Route path="/crowd-intelligence" element={<CrowdIntelligencePage />} />
                <Route path="/geospatial-intelligence" element={<GeospatialIntelligencePage />} />
                <Route path="/incidents" element={<IncidentsPage />} />
                <Route path="/incident-timeline" element={<IncidentTimelinePage />} />
                <Route path="/analytics-reports" element={<AnalyticsReportsPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </BrowserRouter>
        </ToastProvider>
      </DemoModeProvider>
    </AuthProvider>
  );
};

export default App;
