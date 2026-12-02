export type CameraStatus = "online" | "standby" | "maintenance" | "offline";
export type ZoneType = "restricted" | "crowd_threshold" | "corridor";
export type PriorityLevel = "critical" | "high" | "medium" | "low" | "informational";
export type IncidentStatus = "open" | "under_review" | "verified" | "dismissed" | "resolved";

export interface Camera {
  id: number;
  code: string;
  name: string;
  sector: string;
  latitude: number;
  longitude: number;
  altitude_m: number;
  stream_type: string;
  status: CameraStatus;
  resolution: string;
  fps: number;
  is_demo_data: boolean;
  created_at: string;
  updated_at: string;
}

export interface CameraCreateInput {
  code: string;
  name: string;
  sector: string;
  latitude: number;
  longitude: number;
  altitude_m: number;
  stream_type: string;
  status: CameraStatus;
  resolution: string;
  fps: number;
}

export interface Zone {
  id: number;
  code: string;
  name: string;
  zone_type: ZoneType;
  camera_id: number | null;
  severity_default: "critical" | "high" | "medium" | "low";
  crowd_threshold: number | null;
  latitude: number;
  longitude: number;
  radius_m: number;
  polygon_coordinates: string | null;
  polygon_geojson: string | null;
  monitored_classes: string;
  cooldown_seconds: number;
  description: string | null;
  is_active: boolean;
  is_demo_data: boolean;
  created_at: string;
  updated_at: string;
}

export interface ZoneCreateInput {
  code: string;
  name: string;
  zone_type: ZoneType;
  camera_id: number | null;
  severity_default: "critical" | "high" | "medium" | "low";
  crowd_threshold: number | null;
  latitude: number;
  longitude: number;
  radius_m: number;
  polygon_coordinates?: string | null;
  monitored_classes?: string;
  cooldown_seconds?: number;
  description: string;
  is_active: boolean;
}

export interface VideoJob {
  id: number;
  job_code: string;
  title: string;
  camera_id: number | null;
  original_filename: string;
  stored_filename: string;
  file_path: string;
  processed_path: string | null;
  file_size_bytes: number;
  content_type: string;
  duration_sec: number | null;
  fps: number | null;
  width: number | null;
  height: number | null;
  frame_count: number | null;
  status: string;
  progress_pct: number;
  stage_label: string;
  confidence_threshold: number;
  frame_sample_rate: number;
  enable_tracking: boolean;
  enable_crowd_density: boolean;
  enable_zone_monitoring: boolean;
  detections_summary: string | null;
  heatmap_data: string | null;
  error_message: string | null;
  is_demo_data: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProcessingJob {
  id: number;
  job_code: string;
  video_id: number;
  status: string;
  progress: number;
  current_frame: number;
  total_frames: number;
  processed_frames: number;
  processing_fps: number;
  avg_frame_time_ms: number;
  detection_count: number;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface VideoStatusResponse {
  video_id: number;
  job_code: string;
  video_status: string;
  progress_pct: number;
  stage_label: string;
  error_message: string | null;
  processed_path: string | null;
  latest_processing_job: ProcessingJob | null;
}

export interface DetectionRecord {
  id: number;
  video_id: number;
  job_id: number | null;
  frame_number: number;
  timestamp_sec: number;
  object_class: string;
  confidence: number;
  tracking_id: number | null;
  bounding_box: string;
  center_point: string | null;
  created_at: string;
}

export interface HeatmapData {
  density_type: string;
  calibration_note: string;
  grid_rows: number;
  grid_cols: number;
  frames_analyzed: number;
  peak_person_count: number;
  density_ranges: {
    low: [number, number];
    medium: [number, number];
    high: [number, number];
  };
  mean_occupancy_matrix: number[][];
  normalized_heatmap_matrix: number[][];
}

export interface TrackSummary {
  tracking_id: number;
  object_class: string;
  first_frame: number;
  last_frame: number;
  first_seen_sec: number;
  last_seen_sec: number;
  zones_entered: string[];
  points: { frame: number; t: number; cx: number; cy: number }[];
}

export interface VideoTracksResponse {
  video_id: number;
  job_code: string;
  status: string;
  detections_by_class: Record<string, number>;
  unique_tracked_objects: Record<string, number>;
  tracks: TrackSummary[];
  heatmap: HeatmapData | null;
}

export interface AlertRule {
  id: number;
  rule_code: string;
  rule_name: string;
  rule_type:
    | "CROWD_THRESHOLD_EXCEEDED"
    | "RESTRICTED_ZONE_ENTRY"
    | "HIGH_CROWD_DENSITY"
    | "SYSTEM_PROCESSING_ERROR";
  threshold: number;
  persistence_duration: number;
  cooldown_duration: number;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "INFORMATIONAL";
  enabled: boolean;
  camera_id: number | null;
  zone_id: number | null;
  is_demo_data: boolean;
  created_at: string;
  updated_at: string;
}

export interface Incident {
  id: number;
  incident_code: string;
  title: string;
  category: string;
  priority: PriorityLevel;
  priority_score: number;
  status: IncidentStatus;
  camera_id: number | null;
  zone_id: number | null;
  video_job_id: number | null;
  rule_triggered: string | null;
  tracking_id: number | null;
  observable_condition: string;
  ai_summary: string;
  confidence_score: number;
  object_count: number;
  latitude: number;
  longitude: number;
  frame_number: number | null;
  frame_timestamp_sec: number | null;
  evidence_path: string | null;
  operator_notes: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  is_demo_data: boolean;
  detected_at: string;
  created_at: string;
  updated_at: string;
}

export interface OperatorReview {
  id: number;
  incident_id: number;
  review_status: string;
  reviewer: string;
  remarks: string | null;
  reviewed_at: string;
}

export interface TimelineItem {
  id: number;
  incident_code: string;
  title: string;
  category: string;
  severity: string;
  status: string;
  camera_id: number | null;
  video_id: number | null;
  video_seek_timestamp_sec: number | null;
  frame_number: number | null;
  evidence_path: string | null;
  rule_triggered: string | null;
  ai_summary: string;
  detected_at: string;
  is_demo_data: boolean;
}

export interface TimelineResponse {
  page: number;
  page_size: number;
  total: number;
  items: TimelineItem[];
}

export interface AuditLog {
  id: number;
  actor: string;
  actor_role: string;
  action: string;
  resource_type: string;
  resource_id: string | null;
  details: string;
  severity: "info" | "warning" | "critical";
  is_demo_data: boolean;
  created_at: string;
}

export interface DependencyStatus {
  name: string;
  available: boolean;
  version: string | null;
  detail: string | null;
}

export interface SystemHealth {
  status: "healthy" | "degraded";
  app_name: string;
  environment: string;
  version: string;
  database_connected: boolean;
  uptime_seconds: number;
  disk_free_gb: number;
  dependencies: DependencyStatus[];
  timestamp: string;
}

export interface SystemMetrics {
  model_status: {
    model_name: string;
    loaded: boolean;
    aerial_specialist?: boolean;
    load_error: string | null;
    supported_classes: string[];
  };
  total_jobs: number;
  completed_jobs: number;
  error_count: number;
  total_frames: number;
  processed_frames: number;
  total_detections: number;
  average_processing_fps: number;
  average_frame_time_ms: number;
  average_job_duration_sec: number;
  ground_truth_metrics_available: boolean;
  evaluation_note: string;
}

export interface AnalyticsOverview {
  total_processed_videos: number;
  total_detections: number;
  total_incidents: number;
  crowd_threshold_events: number;
  zone_entry_events: number;
  average_processing_fps: number;
  average_processing_time_sec: number;
  precision_recall_note: string;
}

export interface CrowdAnalyticsResponse {
  crowd_threshold_events: number;
  frames_with_people: number;
  people_per_frame: {
    video_id: number;
    frame_number: number;
    timestamp_sec: number;
    person_count: number;
  }[];
}

export interface VehicleAnalyticsResponse {
  total_vehicle_detections: number;
  by_category: { category: string; count: number }[];
}

export interface IncidentAnalyticsResponse {
  total_incidents: number;
  by_severity: { severity: string; count: number }[];
  by_category: { category: string; count: number }[];
  by_status: { status: string; count: number }[];
  by_camera: { camera_code: string; count: number }[];
}

export interface GeospatialCamerasResponse {
  coordinate_precision_note: string;
  count: number;
  markers: Camera[];
}

export interface GeospatialIncidentsResponse {
  coordinate_precision_note: string;
  count: number;
  markers: {
    id: number;
    incident_code: string;
    title: string;
    category: string;
    severity: string;
    status: string;
    camera_id: number | null;
    video_job_id: number | null;
    latitude: number;
    longitude: number;
    frame_timestamp_sec: number | null;
    detected_at: string;
    is_demo_data: boolean;
  }[];
}

export interface GeospatialZonesResponse {
  count: number;
  zones: Zone[];
}

export interface ChartBucket {
  name: string;
  key: string;
  count: number;
}

export interface DashboardSummary {
  total_cameras: number;
  online_cameras: number;
  active_zones: number;
  total_video_jobs: number;
  open_incidents: number;
  critical_incidents: number;
  verified_incidents: number;
  total_incidents: number;
  has_demo_data: boolean;
  incidents_by_priority: ChartBucket[];
  incidents_by_category: ChartBucket[];
  incidents_by_status: ChartBucket[];
  recent_incidents: Incident[];
  recent_audit_logs: AuditLog[];
}

export interface DemoSummary {
  mode: string;
  notice: string;
  demo_cameras: number;
  demo_zones: number;
  demo_video_jobs: number;
  demo_incidents: number;
}

export interface SystemSettingsInfo {
  app_name: string;
  environment: string;
  version: string;
  yolo_model_path: string;
  tracker_config: string;
  default_confidence_threshold: number;
  seed_demo_data: boolean;
  human_in_the_loop_policy: string;
  storage_directories: Record<string, string>;
}

export interface OperatorAccount {
  id: number;
  username: string;
  full_name: string;
  badge_code: string;
  role: string;
  is_active: boolean;
  is_demo_data: boolean;
  last_login_at: string | null;
  created_at: string;
}

export interface OperatorRegisterInput {
  username: string;
  full_name: string;
  role:
    | "Command Operations Analyst"
    | "Shift Commander"
    | "Geospatial Intelligence Officer"
    | "Surveillance Reviewer";
  badge_code?: string;
  password: string;
}

export interface FaceScanMatch {
  frame_number: number;
  timestamp_sec: number;
  similarity: number;
  confidence: number;
  bbox: [number, number, number, number];
  crop_url: string;
  annotated_frame_url: string;
}

export interface FaceScanFaceSample {
  frame_number: number;
  timestamp_sec: number;
  similarity: number;
  confidence: number;
  is_match: boolean;
  crop_url: string;
}

export interface FaceScanResult {
  scan_id: string;
  status: string;
  person_found: boolean;
  match_count: number;
  best_similarity: number;
  similarity_threshold: number;
  target_face_count_in_photo: number;
  target_preview_url: string;
  video_playback_url: string;
  source_video_name: string;
  video_duration_sec: number;
  frames_scanned: number;
  total_faces_detected: number;
  processing_time_sec: number;
  model_name: string;
  matches: FaceScanMatch[];
  all_scanned_faces: FaceScanFaceSample[];
}

export interface CameraDeviceInfo {
  index: number;
  name: string;
  is_droidcam: boolean;
  backend: string;
  enabled: boolean;
}

export interface CameraDevicesResponse {
  devices: CameraDeviceInfo[];
  recommended_index: number | null;
  droidcam_detected: boolean;
}

export interface LiveDetectionBox {
  object_class: string;
  confidence: number;
  tracking_id: number | null;
  bbox: [number, number, number, number];
}

export interface LiveIncidentSummary {
  id: number;
  incident_code: string;
  title: string;
  priority: string;
  status: string;
  detected_at: string;
}

export interface LiveWatchlistTarget {
  target_id: string;
  label: string;
  preview_url: string;
  det_confidence: number;
  added_at: string;
  match_count: number;
  last_matched_at: string | null;
  last_similarity: number;
}

export interface LiveProximityGuidance {
  zone: "too_far_approach" | "optimal_zone" | "too_close_back_up" | string;
  area_px: number;
  area_vga_equiv: number;
  yaw_guidance: "pan_left" | "centered" | "pan_right" | string;
  yaw_offset_norm: number;
}

export interface LiveFaceDetectionBox {
  bbox: [number, number, number, number];
  face_confidence: number;
  matched: boolean;
  target_id: string | null;
  target_label: string | null;
  preview_url: string | null;
  similarity: number;
  track_id?: number | null;
  person_track_id?: number | null;
  smrt_status?: string;
  proximity?: LiveProximityGuidance;
}

export interface LiveActiveFaceMatch {
  target_id: string;
  label: string;
  preview_url: string | null;
  similarity: number;
  face_confidence: number;
  bbox: [number, number, number, number];
  matched_at: string;
  track_id?: number | null;
  person_track_id?: number | null;
  smrt_status?: string;
  proximity?: LiveProximityGuidance;
}

export interface LiveFaceAlert {
  target_id: string;
  label: string;
  preview_url: string | null;
  similarity: number;
  matched_at: string;
  incident_code: string | null;
  matched_count: number;
  camera_code?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  location_accuracy_m?: number | null;
  location_label?: string | null;
}

export interface LiveCrowdAlert {
  person_count: number;
  crowd_threshold: number;
  density_level: string;
  triggered_at: string;
  incident_code: string | null;
  camera_code?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  location_accuracy_m?: number | null;
  location_label?: string | null;
}

export interface LiveAcknowledgedAlarm {
  alarm_type: "FACE_WATCHLIST_MATCH" | "CROWD_THRESHOLD_EXCEEDED" | string;
  source: "live-monitoring" | "crowd-intelligence" | string;
  incident_code: string | null;
  camera_code: string | null;
  latitude: number | null;
  longitude: number | null;
  location_label: string | null;
  location_accuracy_m: number | null;
  matched_label?: string | null;
  matched_similarity?: number | null;
  person_count?: number | null;
  crowd_threshold?: number | null;
  density_level?: string | null;
  acknowledged_at: string;
}

export interface AlarmGeospatialFocus {
  source: "live-monitoring" | "crowd-intelligence";
  alarmType: "FACE_WATCHLIST_MATCH" | "CROWD_THRESHOLD_EXCEEDED";
  title: string;
  summary: string;
  incidentCode: string | null;
  cameraCode: string | null;
  latitude: number | null;
  longitude: number | null;
  accuracy_m: number | null;
  locationLabel: string | null;
  personCount?: number;
  crowdThreshold?: number;
  densityLevel?: string;
  matchedLabel?: string;
  matchedSimilarity?: number;
  triggeredAt: string;
}

export interface LiveCameraStatus {
  connection_status: "disconnected" | "connecting" | "connected" | "error" | string;
  processing_status: "idle" | "monitoring" | "error" | string;
  source_type?: "ip_stream" | "webcam" | string;
  device_index: number | null;
  device_name: string | null;
  backend: string | null;
  linked_camera_id: number | null;
  linked_camera_code: string | null;
  width: number;
  height: number;
  resolution: string;
  capture_fps: number;
  processing_fps: number;
  frames_captured: number;
  frames_processed: number;
  person_count: number;
  vehicle_count: number;
  peak_person_count?: number;
  crowd_threshold?: number;
  enable_crowd?: boolean;
  crowd_exceeded?: boolean;
  crowd_density_level?: "low" | "medium" | "high" | string;
  crowd_alert_seq?: number;
  last_crowd_alert?: LiveCrowdAlert | null;
  detections_by_class: Record<string, number>;
  active_tracking_ids: number[];
  detections: LiveDetectionBox[];
  recent_incidents: LiveIncidentSummary[];
  last_error: string | null;
  connected_at: string | null;
  last_frame_at: string | null;
  frame_seq: number;
  face_detection_enabled?: boolean;
  face_similarity_threshold?: number;
  watchlist_count?: number;
  watchlist_targets?: LiveWatchlistTarget[];
  face_detections?: LiveFaceDetectionBox[];
  active_face_matches?: LiveActiveFaceMatch[];
  last_face_alert?: LiveFaceAlert | null;
  face_alert_seq?: number;
  latitude?: number | null;
  longitude?: number | null;
  location_accuracy_m?: number | null;
  location_label?: string | null;
  location_updated_at?: string | null;
  last_acknowledged_alarm?: LiveAcknowledgedAlarm | null;
}

export interface CrowdVideoTimelinePoint {
  frame: number;
  timestamp_sec: number;
  person_count: number;
  vehicle_count?: number;
  exceeded: number;
}

export interface CrowdTrackedPerson {
  person_number: number;
  object_class?: string;
  tracking_id: number;
  first_seen_sec: number;
  last_seen_sec: number;
  frames_seen: number;
  max_confidence: number;
  avg_confidence: number;
  crop_url: string | null;
}

export interface CrowdVideoAnalysisResult {
  scan_id: string;
  status: string;
  source_video_name: string;
  source_video_url: string;
  annotated_video_url: string | null;
  peak_frame_url: string | null;
  resolution: string;
  video_duration_sec: number;
  total_frames_in_video: number;
  frames_analyzed: number;
  effective_analysis_fps: number;
  processing_time_sec: number;
  confidence_threshold: number;
  crowd_threshold: number;
  aerial_boost: boolean;
  aerial_mode_used?: boolean;
  counting_method: string;
  exact_unique_people: number;
  peak_people_in_frame: number;
  min_people_in_frame: number;
  avg_people_per_frame: number;
  exact_unique_vehicles?: number;
  peak_vehicles_in_frame?: number;
  vehicles_by_class?: Record<string, number>;
  total_person_detections: number;
  peak_frame_number: number;
  peak_timestamp_sec: number;
  threshold_exceeded_frames: number;
  max_threshold_excess: number;
  timeline: CrowdVideoTimelinePoint[];
  people_roster: CrowdTrackedPerson[];
  heatmap: HeatmapData;
}
