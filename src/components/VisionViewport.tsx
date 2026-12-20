import React, { useEffect, useRef } from 'react';
import { Activity, Cpu, Crosshair, AlertTriangle } from 'lucide-react';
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
  latestTelemetry: CvFrameTelemetry | null;
  samples: TrackedSample[];
  prediction: KinematicsPrediction;
  calibration: CalibrationState;
  cvConfig: CvPipelineConfig;
  lastCalibrationCircle: { cx: number; cy: number; diameterPx: number } | null;
  onChangeCatchPlane: (normalizedY: number) => void;
}

export const VisionViewport: React.FC<VisionViewportProps> = ({
  sourceCanvasRef,
  frameWidth,
  frameHeight,
  workerStatus,
  workerDetail,
  opencvVersion,
  latestTelemetry,
  samples,
  prediction,
  calibration,
  cvConfig,
  lastCalibrationCircle,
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

    // 1. Draw ROI tracking box
    const rx = cvConfig.roi.x * frameWidth;
    const ry = cvConfig.roi.y * frameHeight;
    const rw = cvConfig.roi.width * frameWidth;
    const rh = cvConfig.roi.height * frameHeight;

    ctx.save();
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(34, 211, 238, 0.75)';
    ctx.font = '600 11px ui-monospace, monospace';
    ctx.fillText('OPENCV ROI', rx + 8, ry + 16);
    ctx.restore();

    // 2. Draw Catch Plane reference line
    const catchY = calibration.catchPlaneNormalizedY * frameHeight;
    ctx.save();
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.85)';
    ctx.lineWidth = 1.75;
    ctx.setLineDash([8, 5]);
    ctx.beginPath();
    ctx.moveTo(0, catchY);
    ctx.lineTo(frameWidth, catchY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = 'rgba(6, 78, 59, 0.85)';
    ctx.fillRect(10, catchY - 22, 198, 18);
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.6)';
    ctx.strokeRect(10, catchY - 22, 198, 18);
    ctx.fillStyle = '#6ee7b7';
    ctx.font = '600 10.5px ui-monospace, monospace';
    ctx.fillText(`CATCH PLANE (drag y=${Math.round(catchY)}px)`, 16, catchY - 9);
    ctx.restore();

    // 3. Draw Calibration circle highlight if recently calibrated
    if (lastCalibrationCircle) {
      ctx.save();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(
        lastCalibrationCircle.cx,
        lastCalibrationCircle.cy,
        lastCalibrationCircle.diameterPx * 0.5,
        0,
        Math.PI * 2
      );
      ctx.stroke();
      ctx.restore();
    }

    // 4. Draw observed trajectory path + half-flip crossing markers
    if (samples.length > 1) {
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        if (i === 0) ctx.moveTo(s.cxPx, s.cyPx);
        else ctx.lineTo(s.cxPx, s.cyPx);
      }
      ctx.stroke();

      for (const s of samples) {
        if (s.isHalfFlipCrossing) {
          ctx.fillStyle = '#fbbf24';
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(s.cxPx, s.cyPx, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 5. Draw extrapolated parabolic landing arc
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

    // 6. Draw live OpenCV fitted ellipse + orientation axis
    const det = latestTelemetry?.detection;
    if (det && det.found) {
      ctx.save();
      ctx.translate(det.cx, det.cy);
      const rad = (det.angleDeg * Math.PI) / 180;
      ctx.rotate(rad);

      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.ellipse(0, 0, det.majorAxisPx * 0.5, det.minorAxisPx * 0.5, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Major & minor axis lines
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-det.majorAxisPx * 0.5, 0);
      ctx.lineTo(det.majorAxisPx * 0.5, 0);
      ctx.moveTo(0, -det.minorAxisPx * 0.5);
      ctx.lineTo(0, det.minorAxisPx * 0.5);
      ctx.stroke();

      ctx.restore();

      // Center reticle & info tag
      ctx.save();
      ctx.fillStyle = '#22d3ee';
      ctx.beginPath();
      ctx.arc(det.cx, det.cy, 3, 0, Math.PI * 2);
      ctx.fill();

      const tag = `b/a=${det.aspectRatio.toFixed(2)}  ${det.methodUsed}`;
      const tx = Math.min(frameWidth - 190, Math.max(8, det.cx + det.majorAxisPx * 0.55 + 8));
      const ty = Math.max(22, det.cy - 6);
      ctx.fillStyle = 'rgba(2, 6, 23, 0.82)';
      ctx.fillRect(tx - 4, ty - 12, 184, 17);
      ctx.fillStyle = '#67e8f9';
      ctx.font = '600 10.5px ui-monospace, monospace';
      ctx.fillText(tag, tx, ty);
      ctx.restore();
    }
  }, [
    frameWidth,
    frameHeight,
    latestTelemetry,
    samples,
    prediction,
    calibration,
    cvConfig,
    lastCalibrationCircle,
  ]);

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
    prediction.phase === 'LOCKED'
      ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
      : prediction.phase === 'CONVERGING'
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
              ? `OpenCV WASM ${opencvVersion ?? '4.10.0'} Ready`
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
          Resolution: {frameWidth}×{frameHeight}px • Scale:{' '}
          {(calibration.metersPerPixel * 1000).toFixed(3)} mm/px ({calibration.coinDiameterPx.toFixed(1)} px/coin)
        </span>
        <span>Tip: Drag the green Catch Plane line directly on the viewport</span>
      </div>
    </div>
  );
};
