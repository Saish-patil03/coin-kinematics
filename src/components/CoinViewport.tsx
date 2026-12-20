import React, { useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from 'lucide-react';
import type { CalibrationState, KinematicsPrediction, TrackedSample } from '../types/kinematics';

interface CoinViewportProps {
  sourceCanvasRef: React.RefObject<HTMLCanvasElement>;
  frameWidth: number;
  frameHeight: number;
  samples: TrackedSample[];
  activeSampleIndex: number;
  prediction: KinematicsPrediction;
  calibration: CalibrationState;
  isAnalyzing: boolean;
  isPlayingSlow: boolean;
  onChangeCatchPlane: (normalizedY: number) => void;
  onScrubIndex: (idx: number) => void;
  onToggleSlowPlay: () => void;
  onReset: () => void;
}

export const CoinViewport: React.FC<CoinViewportProps> = ({
  sourceCanvasRef,
  frameWidth,
  frameHeight,
  samples,
  activeSampleIndex,
  prediction,
  calibration,
  isAnalyzing,
  isPlayingSlow,
  onChangeCatchPlane,
  onScrubIndex,
  onToggleSlowPlay,
  onReset,
}) => {
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const draggingCatchRef = useRef(false);

  const clampedIndex =
    samples.length > 0 ? Math.max(0, Math.min(samples.length - 1, activeSampleIndex)) : -1;
  const currentSample = clampedIndex >= 0 ? samples[clampedIndex] : null;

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

    const catchY = calibration.catchPlaneNormalizedY * frameHeight;

    // 1. Draggable Catch Line
    ctx.save();
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(0, catchY);
    ctx.lineTo(frameWidth, catchY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#10B981';
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.fillText('CATCH LINE (DRAG)', 10, catchY - 6);
    ctx.restore();

    // 2. Fitted Parabola (solid first 35%, dashed remaining)
    if (prediction.fittedCutoffArcPx.length > 1) {
      ctx.save();
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 2;
      ctx.beginPath();
      prediction.fittedCutoffArcPx.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
      ctx.stroke();
      ctx.restore();
    }

    if (prediction.projectedArcPx.length > 1) {
      ctx.save();
      ctx.strokeStyle = 'rgba(232, 234, 237, 0.5)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      prediction.projectedArcPx.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // 3. Tracked Coin Ellipse
    if (currentSample) {
      ctx.save();
      ctx.translate(currentSample.cxPx, currentSample.cyPx);
      ctx.rotate((currentSample.phiDeg * Math.PI) / 180);
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(
        0,
        0,
        currentSample.majorAxisPx * 0.5,
        currentSample.minorAxisPx * 0.5,
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.arc(currentSample.cxPx, currentSample.cyPx, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }, [frameWidth, frameHeight, calibration.catchPlaneNormalizedY, prediction, currentSample]);

  const handlePointer = (clientY: number, rect: DOMRect) => {
    const relY = (clientY - rect.top) / Math.max(1, rect.height);
    onChangeCatchPlane(Math.max(0.25, Math.min(0.95, relY)));
  };

  const maxIdx = Math.max(0, samples.length - 1);

  return (
    <div className="flex flex-col border border-[#22262E] bg-[#121418] rounded-[4px] overflow-hidden">
      {/* Canvas Area */}
      <div className="flex items-center justify-center bg-[#07080A] p-3">
        <div
          className="relative max-h-[62vh] max-w-full border border-[#22262E] bg-[#0B0C0E] select-none"
          style={{
            aspectRatio: `${frameWidth} / ${frameHeight}`,
            width: frameWidth >= frameHeight ? '100%' : 'auto',
            height: frameHeight > frameWidth ? '62vh' : 'auto',
          }}
          onPointerDown={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
            if (Math.abs(relY - calibration.catchPlaneNormalizedY) < 0.09) {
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
          <canvas ref={sourceCanvasRef} className="block h-full w-full object-contain" />
          <canvas
            ref={overlayCanvasRef}
            className="pointer-events-none absolute inset-0 h-full w-full object-contain"
          />
        </div>
      </div>

      {/* Simple Scrubber Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#22262E] bg-[#121418] px-3 py-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={clampedIndex <= 0 || isAnalyzing}
            onClick={() => onScrubIndex(Math.max(0, clampedIndex - 1))}
            className="border border-[#22262E] bg-[#0B0C0E] p-1.5 text-[#E8EAED] hover:border-[#7C8494] disabled:opacity-35 rounded-[2px]"
            title="Previous frame"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <button
            type="button"
            disabled={samples.length < 2 || isAnalyzing}
            onClick={onToggleSlowPlay}
            className="flex items-center gap-1.5 border border-[#22262E] bg-[#0B0C0E] px-2.5 py-1.5 font-mono text-xs text-[#E8EAED] hover:border-[#7C8494] disabled:opacity-35 rounded-[2px]"
          >
            {isPlayingSlow ? (
              <>
                <Pause className="h-3.5 w-3.5" />
                Pause
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                0.1x
              </>
            )}
          </button>

          <button
            type="button"
            disabled={clampedIndex < 0 || clampedIndex >= samples.length - 1 || isAnalyzing}
            onClick={() => onScrubIndex(Math.min(samples.length - 1, clampedIndex + 1))}
            className="border border-[#22262E] bg-[#0B0C0E] p-1.5 text-[#E8EAED] hover:border-[#7C8494] disabled:opacity-35 rounded-[2px]"
            title="Next frame"
          >
            <ChevronRight className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onReset}
            className="border border-[#22262E] bg-[#0B0C0E] p-1.5 text-[#7C8494] hover:text-[#E8EAED] rounded-[2px]"
            title="Reset"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        </div>

        <input
          type="range"
          min={0}
          max={maxIdx}
          step={1}
          value={Math.max(0, clampedIndex)}
          disabled={samples.length < 2 || isAnalyzing}
          onChange={(e) => onScrubIndex(parseInt(e.target.value, 10))}
          className="min-w-[140px] flex-1 accent-[#F59E0B] disabled:opacity-40"
        />

        <span className="font-mono text-xs tabular-nums text-[#7C8494]">
          {currentSample
            ? `Frame ${currentSample.frameIndex} (${(currentSample.tSec * 1000).toFixed(0)} ms)`
            : 'No frames'}
        </span>
      </div>
    </div>
  );
};
