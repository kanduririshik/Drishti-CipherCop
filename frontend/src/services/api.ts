export { API_BASE_URL, apiClient, extractApiError, resolveWebSocketBaseUrl, setApiOperatorContext } from "./client";
export { alertsService } from "./alertsService";
export { analyticsService } from "./analyticsService";
export { auditLogsService } from "./auditLogsService";
export { authService } from "./authService";
export { camerasService } from "./camerasService";
export { dashboardService } from "./dashboardService";
export { faceScanService } from "./faceScanService";
export { geospatialService } from "./geospatialService";
export { incidentsService } from "./incidentsService";
export { liveCameraService } from "./liveCameraService";
export { reportsService } from "./reportsService";
export { systemService } from "./systemService";
export { videosService } from "./videosService";
export { zonesService } from "./zonesService";

import { alertsService } from "./alertsService";
import { analyticsService } from "./analyticsService";
import { auditLogsService } from "./auditLogsService";
import { camerasService } from "./camerasService";
import { dashboardService } from "./dashboardService";
import { faceScanService } from "./faceScanService";
import { geospatialService } from "./geospatialService";
import { incidentsService } from "./incidentsService";
import { liveCameraService } from "./liveCameraService";
import { reportsService } from "./reportsService";
import { systemService } from "./systemService";
import { videosService } from "./videosService";
import { zonesService } from "./zonesService";

export const sentinelApi = {
  getHealth: systemService.getHealth,
  getSystemMetrics: systemService.getMetrics,
  getDemoSummary: systemService.getDemoSummary,
  getSettings: systemService.getSettings,
  getDashboardSummary: dashboardService.getSummary,

  listCameras: camerasService.list,
  createCamera: camerasService.create,
  updateCamera: camerasService.update,
  deleteCamera: camerasService.remove,
  listCameraRecordings: camerasService.listRecordings,
  listCameraIncidents: camerasService.listIncidents,

  listZones: zonesService.list,
  createZone: zonesService.create,
  updateZone: zonesService.update,
  deleteZone: zonesService.remove,

  listVideoJobs: videosService.list,
  getVideoJob: videosService.getById,
  uploadVideo: videosService.upload,
  startVideoProcessing: videosService.startProcessing,
  getVideoStatus: videosService.getStatus,
  listVideoDetections: videosService.listDetections,
  getVideoTracksAndHeatmap: videosService.getTracksAndHeatmap,
  getOriginalVideoUrl: videosService.getOriginalStreamUrl,
  getProcessedVideoUrl: videosService.getProcessedStreamUrl,
  deleteVideoJob: videosService.remove,

  scanFacesInVideo: faceScanService.analyze,
  resolveFaceScanAssetUrl: faceScanService.resolveAssetUrl,

  discoverLiveCameras: liveCameraService.discoverDevices,
  getLiveCameraStatus: liveCameraService.getStatus,
  connectLiveCamera: liveCameraService.connect,
  startLiveMonitoring: liveCameraService.startMonitoring,
  stopLiveMonitoring: liveCameraService.stopMonitoring,
  disconnectLiveCamera: liveCameraService.disconnect,
  uploadLiveWatchlistPhotos: liveCameraService.uploadWatchlistPhotos,
  updateLiveFaceSettings: liveCameraService.updateFaceSettings,
  removeLiveWatchlistTarget: liveCameraService.removeWatchlistTarget,
  clearLiveWatchlist: liveCameraService.clearWatchlist,
  silenceLiveFaceAlarm: liveCameraService.silenceWatchlistAlarm,
  updateLiveCrowdSettings: liveCameraService.updateCrowdSettings,
  silenceLiveCrowdAlarm: liveCameraService.silenceCrowdAlarm,
  updateLiveCameraLocation: liveCameraService.updateLocation,
  buildLiveCameraWsUrl: liveCameraService.buildStreamWsUrl,

  listIncidents: incidentsService.list,
  getIncidentTimeline: incidentsService.getTimeline,
  getIncidentReviews: incidentsService.getReviews,
  getIncidentEvidenceUrl: incidentsService.getEvidenceUrl,
  reviewIncident: incidentsService.review,

  listAlerts: alertsService.list,
  reviewAlert: alertsService.review,
  listAlertRules: alertsService.listRules,
  updateAlertRule: alertsService.updateRule,

  getGeospatialCameras: geospatialService.getCameras,
  getGeospatialIncidents: geospatialService.getIncidents,
  getGeospatialZones: geospatialService.getZones,

  getAnalyticsOverview: analyticsService.getOverview,
  getCrowdAnalytics: analyticsService.getCrowd,
  analyzeCrowdVideo: analyticsService.analyzeCrowdVideo,
  resolveCrowdAssetUrl: analyticsService.resolveCrowdAssetUrl,
  getVehicleAnalytics: analyticsService.getVehicles,
  getIncidentAnalytics: analyticsService.getIncidents,

  downloadReportBlob: reportsService.downloadReport,
  listAuditLogs: auditLogsService.list,
};
