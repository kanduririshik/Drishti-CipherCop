import { useEffect, useState } from "react";
import { resolveWebSocketBaseUrl } from "../services/client";

export interface JobProgressEvent {
  type: string;
  video_id?: number;
  job_code?: string;
  status?: string;
  progress?: number;
  current_frame?: number;
  total_frames?: number;
  processing_fps?: number;
  detection_count?: number;
  error?: string;
}

export function useJobProgressSocket(
  videoId: number | null,
  onEvent?: (evt: JobProgressEvent) => void
): { connected: boolean; lastEvent: JobProgressEvent | null } {
  const [connected, setConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState<JobProgressEvent | null>(null);

  useEffect(() => {
    const baseWs = resolveWebSocketBaseUrl();
    const path = videoId ? `/ws/jobs/${videoId}` : "/ws/jobs";
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(`${baseWs}${path}`);
      ws.onopen = () => setConnected(true);
      ws.onclose = () => setConnected(false);
      ws.onerror = () => setConnected(false);
      ws.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(msg.data) as JobProgressEvent;
          setLastEvent(parsed);
          onEvent?.(parsed);
        } catch {
          // ignore malformed messages
        }
      };
    } catch {
      setConnected(false);
    }

    return () => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.close();
      }
    };
  }, [videoId]);

  return { connected, lastEvent };
}
