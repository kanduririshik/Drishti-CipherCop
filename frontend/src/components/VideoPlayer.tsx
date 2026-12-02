import React, { useEffect, useRef, useState } from "react";
import { Maximize2, Pause, Play, RotateCcw } from "lucide-react";
import type { DetectionRecord, TrackSummary } from "../types";

interface VideoPlayerProps {
  src: string;
  title?: string;
  badgeText?: string;
  seekTimestampSec?: number | null;
  detections?: DetectionRecord[];
  tracks?: TrackSummary[];
  sourceWidth?: number | null;
  sourceHeight?: number | null;
  showDetectionOverlay?: boolean;
  showTrails?: boolean;
  onTimeUpdate?: (seconds: number) => void;
}

const CLASS_COLORS: Record<string, string> = {
  person: "#2563EB",
  car: "#F97316",
  bus: "#F97316",
  truck: "#F97316",
  bicycle: "#F97316",
  motorcycle: "#F97316",
};

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  src,
  title,
  badgeText,
  seekTimestampSec,
  detections = [],
  tracks = [],
  sourceWidth,
  sourceHeight,
  showDetectionOverlay = false,
  showTrails = false,
  onTimeUpdate,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [mediaError, setMediaError] = useState<string | null>(null);

  useEffect(() => {
    setMediaError(null);
  }, [src]);

  useEffect(() => {
    if (seekTimestampSec != null && videoRef.current) {
      videoRef.current.currentTime = Math.max(0, seekTimestampSec);
      setCurrentTime(seekTimestampSec);
    }
  }, [seekTimestampSec, src]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const refW = sourceWidth || video.videoWidth || w;
    const refH = sourceHeight || video.videoHeight || h;
    const scaleX = w / Math.max(1, refW);
    const scaleY = h / Math.max(1, refH);

    // Draw ByteTrack object movement trails up to current playback timestamp
    if (showTrails && tracks.length > 0) {
      for (const tr of tracks) {
        const pts = tr.points.filter((p) => p.t <= currentTime + 0.35);
        if (pts.length < 2) continue;
        ctx.save();
        ctx.strokeStyle = CLASS_COLORS[tr.object_class] || "#1E5AA8";
        ctx.lineWidth = 1.75;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        pts.forEach((p, idx) => {
          const px = p.cx * scaleX;
          const py = p.cy * scaleY;
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
        ctx.restore();
      }
    }

    if (!showDetectionOverlay || detections.length === 0) return;

    const active = detections.filter(
      (d) => Math.abs(d.timestamp_sec - currentTime) <= 0.35
    );
    for (const det of active) {
      try {
        const [x1, y1, x2, y2] = JSON.parse(det.bounding_box) as number[];
        const sx = x1 * scaleX;
        const sy = y1 * scaleY;
        const sw = (x2 - x1) * scaleX;
        const sh = (y2 - y1) * scaleY;
        const color = CLASS_COLORS[det.object_class] || "#2563EB";
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.strokeRect(sx, sy, sh > 0 ? sw : 1, sh);
      } catch {
        // skip malformed bbox
      }
    }
  }, [currentTime, detections, tracks, showDetectionOverlay, showTrails, sourceWidth, sourceHeight]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
      setPlaying(true);
    } else {
      v.pause();
      setPlaying(false);
    }
  };

  const handleSpeedChange = (rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) videoRef.current.playbackRate = rate;
  };

  const toggleFullscreen = () => {
    containerRef.current?.requestFullscreen?.().catch(() => {});
  };

  return (
    <div ref={containerRef} className="overflow-hidden rounded border border-sentinel-border bg-slate-950">
      {title && (
        <div className="flex items-center justify-between border-b border-slate-800 bg-sentinel-navy px-3 py-1.5 text-[11px] text-slate-200">
          <div className="flex items-center gap-2">
            <span className="font-semibold">{title}</span>
            {badgeText && (
              <span className="rounded border border-emerald-400/50 bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-200">
                {badgeText}
              </span>
            )}
          </div>
          <span className="font-mono">
            {currentTime.toFixed(1)}s / {duration ? duration.toFixed(1) : "—"}s
          </span>
        </div>
      )}
      <div className="relative aspect-video w-full bg-black">
        <video
          ref={videoRef}
          src={src}
          className="h-full w-full object-contain"
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            setCurrentTime(t);
            onTimeUpdate?.(t);
          }}
          onLoadedMetadata={(e) => {
            setDuration(e.currentTarget.duration);
            setMediaError(null);
          }}
          onError={() =>
            setMediaError("Browser could not decode this stream directly. You can download the video file to inspect locally.")
          }
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
        />
        {mediaError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/90 p-4 text-center text-xs text-slate-300">
            <p className="font-semibold text-amber-300">{mediaError}</p>
            <a
              href={src}
              download
              className="mt-2 rounded bg-sentinel-blue px-3 py-1.5 font-semibold text-white hover:bg-blue-700"
            >
              Download Video File
            </a>
          </div>
        )}
        {(showDetectionOverlay || showTrails) && (
          <canvas
            ref={canvasRef}
            width={640}
            height={360}
            className="pointer-events-none absolute inset-0 h-full w-full"
          />
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-sentinel-navy px-3 py-2 text-xs text-slate-200">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={togglePlay}
            className="inline-flex items-center gap-1 rounded bg-sentinel-blue px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
          >
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {playing ? "Pause" : "Play"}
          </button>
          <button
            type="button"
            onClick={() => {
              if (videoRef.current) videoRef.current.currentTime = 0;
              setCurrentTime(0);
            }}
            className="rounded border border-white/20 p-1 hover:bg-white/10"
            title="Restart playback"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>

        <input
          type="range"
          min={0}
          max={duration || 100}
          step={0.1}
          value={currentTime}
          onChange={(e) => {
            const val = Number(e.target.value);
            if (videoRef.current) videoRef.current.currentTime = val;
            setCurrentTime(val);
          }}
          className="mx-2 flex-1 accent-sentinel-blue"
          aria-label="Seek video timeline"
        />

        <div className="flex items-center gap-2">
          <select
            value={playbackRate}
            onChange={(e) => handleSpeedChange(Number(e.target.value))}
            className="rounded border border-white/20 bg-sentinel-navy-secondary px-1.5 py-0.5 font-mono text-[11px] text-white"
            aria-label="Playback speed"
          >
            <option value={0.5}>0.5x</option>
            <option value={1}>1.0x</option>
            <option value={1.5}>1.5x</option>
            <option value={2}>2.0x</option>
          </select>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="rounded border border-white/20 p-1 hover:bg-white/10"
            title="Fullscreen"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
