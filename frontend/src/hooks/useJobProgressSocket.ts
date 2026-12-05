import { useEffect, useRef, useState } from "react";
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
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    const baseWs = resolveWebSocketBaseUrl();
    const path = videoId ? `/ws/jobs/${videoId}` : "/ws/jobs";
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let retryCount = 0;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      try {
        const socket = new WebSocket(`${baseWs}${path}`);
        ws = socket;
        socket.onopen = () => {
          if (disposed) return;
          retryCount = 0;
          setConnected(true);
        };
        socket.onclose = (evt) => {
          if (disposed) return;
          setConnected(false);
          if (evt.code === 1008 || evt.code === 1000 || retryCount >= 5) return;
          const delayMs = Math.min(15000, 1500 * Math.pow(2, retryCount));
          retryCount += 1;
          reconnectTimer = window.setTimeout(connect, delayMs);
        };
        socket.onerror = () => {
          if (!disposed) setConnected(false);
        };
        socket.onmessage = (msg) => {
          if (disposed) return;
          try {
            const parsed = JSON.parse(msg.data) as JobProgressEvent;
            setLastEvent(parsed);
            onEventRef.current?.(parsed);
          } catch {
            // ignore malformed messages
          }
        };
      } catch {
        setConnected(false);
      }
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        ws.close(1000, "Component unmounted");
      }
    };
  }, [videoId]);

  return { connected, lastEvent };
}
