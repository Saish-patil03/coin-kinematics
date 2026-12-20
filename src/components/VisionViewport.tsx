import React, { useEffect, useRef } from 'react';
import { Activity, AlertTriangle, Cpu, Crosshair } from 'lucide-react';
import type {
  CalibrationState,
  CvFrameTelemetry,
  CvPipelineConfig,
  KinematicsPrediction,
  TrackedSample,
  WorkerInitStatus,
} from '../types/kinematics';

interface VisionViewportProps {
  sourceCanvasRef: React.RefObject<HTMLCanvasElement>;
  frameWidth: number;
  frameHeight: number;
  workerStatus: WorkerInitStatus;
  workerDetail: string;
  opencvVersion: string | null;
  isAnalyzing: boolean;
  latestTelemetry: CvFrameTelemetry | null;
  samples: TrackedSample[];
  prediction: KinematicsPrediction;
  calibration: CalibrationState;
  cvConfig: CvPipelineConfig;
  onChangeCatchPlane: (normalizedY: number) => void;
}

export const VisionViewport: React.FC<VisionViewportProps> = ({
  sourceCanvasRef,
  frameWidth,
  frameHeight,
  workerStatus,
  workerDetail,
  opencvVersion,
  isAnalyzing,
  latestTelemetry,
  samples,
  prediction,
  calibration,
  cvConfig,
  onChangeCatchPlane,
}) => {
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const draggingCatchRef = useRef(false);

  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    if (canvas.width !== frameWidth || canvas.height !== frameHeight) {
      canvas.width = frameWidth;
      canvas.height = frameHeight;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, frameWidth, frameHeight);

    // 1. ROI box
    const rx = cvConfig.roi.x * frameWidth;
    const ry = cvConfig.roi.y * frameHeight;
    const rw = cvConfig.roi.width * frameWidth;
    const rh = cvConfig.roi.height * frameHeight;

    ctx.save();
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.32)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(34, 211, 238, 0.72)';
    ctx.font = '600 11px ui-monospace, monospace';
    ctx.fillText('OPENCV ROI', rx + 8, ry + 16);
    ctx.restore();

    // 2. Catch Height marker line
    const catchY = calibration.catchPlaneNormalizedY * frameHeight;
    ctx.save();
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.9)';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([8, 5]);
    ctx.beginPath();
    ctx.moveTo(0, catchY);
    ctx.lineTo(frameWidth, catchY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = 'rgba(6, 78, 59, 0.88)';
    ctx.fillRect(10, catchY - 22, 214, 18);
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.65)';
    ctx.strokeRect(10, catchY - 22, 214, 18);
    ctx.fillStyle = '#6ee7b7';
    ctx.font = '600 10.5px ui-monospace, monospace';
    ctx.fillText(`CATCH HEIGHT (drag y=${Math.round(catchY)}px)`, 16, catchY - 9);
    ctx.restore();

    // 3. Observed trajectory (cyan for 35% cutoff window, muted slate for post-cutoff held-out points)
    if (samples.length > 0) {
      ctx.save();
      for (let i = 1; i < samples.length; i++) {
        const prev = samples[i - 1];
        const curr = samples[i];
        ctx.strokeStyle = curr.usedInCutoff
          ? 'rgba(34, 211, 238, 0.9)'
          : 'rgba(148, 163, 184, 0.45)';
        ctx.lineWidth = curr.usedInCutoff ? 2.4 : 1.5;
        ctx.beginPath();
        ctx.moveTo(prev.cxPx, prev.cyPx);
        ctx.lineTo(curr.cxPx, curr.cyPx);
        ctx.stroke();
      }

      for (const s of samples) {
        if (s.isHalfFlipCrossing) {
          ctx.fillStyle = '#fbbf24';
          ctx.strokeStyle = '#020617';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(s.cxPx, s.cyPx, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 4. Extrapolated parabola from first 35% fit
    if (prediction.predictedArcPx.length > 1) {
      ctx.save();
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      prediction.predictedArcPx.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
      ctx.stroke();
      ctx.setLineDash([]);

      if (prediction.predictedCatchPointPx) {
        const { x, y } = prediction.predictedCatchPointPx;
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, 8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x - 13, y);
        ctx.lineTo(x + 13, y);
        ctx.moveTo(x, y - 13);
        ctx.lineTo(x, y + 13);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 5. Live OpenCV fitEllipse overlay
    const det = latestTelemetry?.detection;
    if (det && det.found) {
      ctx.save();
      ctx.translate(det.cx, det.cy);
      const rad = (det.phiDeg * Math.PI) / 180;
      ctx.rotate(rad);

      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.ellipse(0, 0, det.majorAxisPx * 0.5, det.minorAxisPx * 0.5, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(34, 211, 238, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-det.majorAxisPx * 0.5, 0);
      ctx.lineTo(det.majorAxisPx * 0.5, 0);
      ctx.moveTo(0, -det.minorAxisPx * 0.5);
      ctx.lineTo(0, det.minorAxisPx * 0.5);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.fillStyle = '#22d3ee';
      ctx.beginPath();
      ctx.arc(det.cx, det.cy, 3, 0, Math.PI * 2);
      ctx.fill();

      const tag = `b/a=${det.aspectRatio.toFixed(2)}  res=${det.ellipseResidual.toFixed(2)}`;
      const tx = Math.min(frameWidth - 186, Math.max(8, det.cx + det.majorAxisPx * 0.55 + 8));
      const ty = Math.max(22, det.cy - 6);
      ctx.fillStyle = 'rgba(2, 6, 23, 0.85)';
      ctx.fillRect(tx - 4, ty - 12, 180, 17);
      ctx.fillStyle = '#67e8f9';
      ctx.font = '600 10.5px ui-monospace, monospace';
      ctx.fillText(tag, tx, ty);
      ctx.restore();
    }
  }, [frameWidth, frameHeight, latestTelemetry, samples, prediction, calibration, cvConfig]);

  const handlePointer = (clientY: number, rect: DOMRect) => {
    const relY = (clientY - rect.top) / Math.max(1, rect.height);
    onChangeCatchPlane(Math.max(0.25, Math.min(0.95, relY)));
  };

  const statusPillColor =
    workerStatus === 'ready'
      ? 'border-emerald-500/40 bg-emerald-950/70 text-emerald-300'
      : workerStatus === 'error'
        ? 'border-rose-500/40 bg-rose-950/70 text-rose-300'
        : 'border-amber-500/40 bg-amber-950/70 text-amber-300';

  const phaseBadgeColor =
    prediction.phase === 'LANDED'
      ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
      : prediction.phase === 'CUTOFF_LOCKED'
        ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-200'
        : prediction.phase === 'TRACKING'
          ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
          : 'border-slate-700 bg-slate-900/80 text-slate-300';

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 shadow-xl">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono ${statusPillColor}`}>
          {workerStatus === 'error' ? (
            <AlertTriangle className="h-3.5 w-3.5" />
          ) : (
            <Cpu className="h-3.5 w-3.5" />
          )}
          <span>
            {workerStatus === 'ready'
              ? `OpenCV ${opencvVersion ?? '4.10.0'} WASM • ${isAnalyzing ? 'Stepping' : 'Worker Idle'}`
              : workerDetail}
          </span>
        </div>

        <div className="flex items-center gap-2 font-mono">
          <span className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950 px-2 py-1 text-slate-300 tabular-nums">
            <Activity className="h-3 w-3 text-cyan-400" />
            CV: {latestTelemetry ? `${latestTelemetry.processingMs.toFixed(1)} ms` : '—'}
          </span>
          <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-semibold ${phaseBadgeColor}`}>
            <Crosshair className="h-3 w-3" />
            {prediction.phase}
          </span>
        </div>
      </div>

      <div
        className="relative w-full overflow-hidden rounded-lg border border-slate-800 bg-slate-950 select-none"
        style={{ aspectRatio: `${frameWidth} / ${frameHeight}` }}
        onPointerDown={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
          if (Math.abs(relY - calibration.catchPlaneNormalizedY) < 0.08) {
            draggingCatchRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            handlePointer(e.clientY, rect);
          }
        }}
        onPointerMove={(e) => {
          if (!draggingCatchRef.current) return;
          handlePointer(e.clientY, e.currentTarget.getBoundingClientRect());
        }}
        onPointerUp={() => {
          draggingCatchRef.current = false;
        }}
        onPointerCancel={() => {
          draggingCatchRef.current = false;
        }}
      >
        <canvas
          ref={sourceCanvasRef}
          width={frameWidth}
          height={frameHeight}
          className="block h-full w-full object-contain"
        />
        <canvas
          ref={overlayCanvasRef}
          width={frameWidth}
          height={frameHeight}
          className="pointer-events-none absolute inset-0 h-full w-full object-contain"
        />
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
        <span>
          Auto Scale:{' '}
          {prediction.autoMetersPerPixel !== null && prediction.maxMajorAxisPx !== null
            ? `${(prediction.autoMetersPerPixel * 1000).toFixed(3)} mm/px (a_max=${prediction.maxMajorAxisPx.toFixed(1)}px)`
            : 'Awaiting coin detection'}
        </span>
        <span>
          Cyan = 35% prediction window • Slate = held-out flight • Drag green Catch Line
        </span>
      </div>
    </div>
  );
};
