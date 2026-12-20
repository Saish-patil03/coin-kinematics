import React, { useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from 'lucide-react';
import type {
  CalibrationState,
  HudOverlayOptions,
  InputSourceMode,
  KinematicsPrediction,
  SyntheticConfig,
  TrackedSample,
  VideoStreamTiming,
} from '../types/kinematics';

interface OpticalViewportProps {
  sourceCanvasRef: React.RefObject<HTMLCanvasElement>;
  frameWidth: number;
  frameHeight: number;
  sourceMode: InputSourceMode;
  samples: TrackedSample[];
  activeSampleIndex: number;
  prediction: KinematicsPrediction;
  calibration: CalibrationState;
  synthConfig: SyntheticConfig;
  hudOptions: HudOverlayOptions;
  lastCvProcessingMs: number | null;
  isAnalyzing: boolean;
  isPlayingSlow: boolean;
  videoLoadedName: string | null;
  onToggleHudOption: (key: keyof HudOverlayOptions) => void;
  onChangeCatchPlane: (normalizedY: number) => void;
  onUpdateSynthConfig: (patch: Partial<SyntheticConfig>) => void;
  onUpdateCalibration: (patch: Partial<CalibrationState>) => void;
  onScrubIndex: (idx: number) => void;
  onToggleSlowPlay: () => void;
  onStepOrAnalyzeVideo: () => void;
  onResetRun: () => void;
}

export const OpticalViewport: React.FC<OpticalViewportProps> = ({
  sourceCanvasRef,
  frameWidth,
  frameHeight,
  sourceMode,
  samples,
  activeSampleIndex,
  prediction,
  calibration,
  synthConfig,
  hudOptions,
  lastCvProcessingMs,
  isAnalyzing,
  isPlayingSlow,
  videoLoadedName,
  onToggleHudOption,
  onChangeCatchPlane,
  onUpdateSynthConfig,
  onUpdateCalibration,
  onScrubIndex,
  onToggleSlowPlay,
  onStepOrAnalyzeVideo,
  onResetRun,
}) => {
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const draggingCatchRef = useRef(false);

  const clampedIndex =
    samples.length > 0 ? Math.max(0, Math.min(samples.length - 1, activeSampleIndex)) : -1;
  const currentSample = clampedIndex >= 0 ? samples[clampedIndex] : null;

  // Derived timeline marker indices
  const releaseIdx = samples.length > 0 ? 0 : null;
  let cutoffLockIdx: number | null = null;
  for (let i = 0; i < samples.length; i++) {
    if (samples[i].usedInCutoff) cutoffLockIdx = i;
  }
  const catchIdx =
    samples.length > 1 && prediction.phase === 'LANDED' ? samples.length - 1 : null;
  const crossingIndices = samples
    .map((s, idx) => (s.isHalfFlipCrossing ? idx : -1))
    .filter((idx) => idx >= 0);

  // Draw optical telemetry directly on <canvas>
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

    // 1. Draggable horizontal Catch Height reference line
    if (hudOptions.showCatchLine) {
      ctx.save();
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.85)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(0, catchY);
      ctx.lineTo(frameWidth, catchY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#0B0C0E';
      ctx.fillRect(8, catchY - 19, 178, 16);
      ctx.strokeStyle = '#22262E';
      ctx.strokeRect(8, catchY - 19, 178, 16);
      ctx.fillStyle = '#10B981';
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.fillText(`CATCH_Y ${Math.round(catchY)}px [DRAG]`, 14, catchY - 8);
      ctx.restore();
    }

    // 2. Fitted parabolic trajectory curve (solid up to prediction cutoff, dashed projected path to catch line)
    if (hudOptions.showParabola) {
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
        ctx.strokeStyle = 'rgba(232, 234, 237, 0.55)';
        ctx.lineWidth = 1.6;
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

      // Catch point reticle
      if (prediction.predictedCatchPointPx) {
        const { x, y } = prediction.predictedCatchPointPx;
        ctx.save();
        ctx.strokeStyle = '#10B981';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(x, y, 7, 0, Math.PI * 2);
        ctx.moveTo(x - 12, y);
        ctx.lineTo(x + 12, y);
        ctx.moveTo(x, y - 12);
        ctx.lineTo(x, y + 12);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 3. Tracked ellipse contour at active scrubbed frame
    if (hudOptions.showEllipse && currentSample) {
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

      ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-currentSample.majorAxisPx * 0.55, 0);
      ctx.lineTo(currentSample.majorAxisPx * 0.55, 0);
      ctx.moveTo(0, -currentSample.minorAxisPx * 0.55);
      ctx.lineTo(0, currentSample.minorAxisPx * 0.55);
      ctx.stroke();
      ctx.restore();

      // Centroid reticle
      ctx.save();
      ctx.fillStyle = '#F59E0B';
      ctx.fillRect(currentSample.cxPx - 2, currentSample.cyPx - 2, 4, 4);
      ctx.restore();
    }

    // 4. Technical HUD corner readout directly on <canvas>
    if (hudOptions.showHudReadout) {
      ctx.save();
      ctx.fillStyle = 'rgba(11, 12, 14, 0.82)';
      ctx.fillRect(10, 10, 260, 42);
      ctx.strokeStyle = '#22262E';
      ctx.strokeRect(10, 10, 260, 42);

      ctx.fillStyle = '#E8EAED';
      ctx.font = '600 11px "JetBrains Mono", monospace';
      const frmStr = currentSample
        ? `FRM ${String(currentSample.frameIndex).padStart(4, '0')}/${String(samples.length).padStart(4, '0')}`
        : 'FRM 0000/0000';
      const timeStr = currentSample ? `T+${currentSample.tSec.toFixed(3)}s` : 'T+0.000s';
      ctx.fillText(`${frmStr}   ${timeStr}`, 18, 27);

      ctx.fillStyle = '#7C8494';
      ctx.font = '500 10px "JetBrains Mono", monospace';
      const baStr = currentSample ? `b/a ${currentSample.aspectRatio.toFixed(3)}` : 'b/a ---';
      const resStr = currentSample ? `RES ${currentSample.ellipseResidual.toFixed(3)}` : 'RES ---';
      const cvStr = lastCvProcessingMs !== null ? `${lastCvProcessingMs.toFixed(1)}ms` : '--ms';
      ctx.fillText(`${baStr}  ${resStr}  CV ${cvStr}`, 18, 43);
      ctx.restore();
    }
  }, [
    frameWidth,
    frameHeight,
    calibration.catchPlaneNormalizedY,
    hudOptions,
    prediction,
    currentSample,
    samples.length,
    lastCvProcessingMs,
  ]);

  const handlePointer = (clientY: number, rect: DOMRect) => {
    const relY = (clientY - rect.top) / Math.max(1, rect.height);
    onChangeCatchPlane(Math.max(0.25, Math.min(0.95, relY)));
  };

  const maxIdx = Math.max(0, samples.length - 1);
  const pct = (idx: number) => (maxIdx > 0 ? (idx / maxIdx) * 100 : 0);

  return (
    <section className="flex min-h-0 flex-col border-b border-[#22262E] bg-[#0B0C0E] lg:border-b-0 lg:border-r">
      {/* Compact Instrument Overlay & Source Toolbar */}
      <div className="flex h-[34px] shrink-0 items-center justify-between gap-2 border-b border-[#22262E] bg-[#121418] px-3">
        <div className="flex items-center gap-1.5">
          <span className="micro-label mr-1">HUD</span>
          {(
            [
              { key: 'showEllipse', label: 'ELLIPSE' },
              { key: 'showParabola', label: 'PARABOLA' },
              { key: 'showCatchLine', label: 'CATCH' },
              { key: 'showHudReadout', label: 'TELEM' },
            ] as const
          ).map(({ key, label }) => {
            const active = hudOptions[key];
            return (
              <button
                key={key}
                type="button"
                onClick={() => onToggleHudOption(key)}
                className={`border px-1.5 py-0.5 font-mono text-[10px] transition rounded-[2px] ${
                  active
                    ? 'border-[#F59E0B]/60 bg-[#F59E0B]/10 text-[#F59E0B]'
                    : 'border-[#22262E] bg-[#0B0C0E] text-[#7C8494] hover:text-[#E8EAED]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* Inline source-specific parameters */}
        {sourceMode === 'synthetic' ? (
          <div className="hidden items-center gap-3 font-mono text-[10.5px] tabular-nums text-[#7C8494] sm:flex">
            <label className="flex items-center gap-1">
              <span>v₀</span>
              <input
                type="number"
                min={1.8}
                max={4.2}
                step={0.1}
                value={synthConfig.launchSpeedMetersPerSec}
                onChange={(e) =>
                  onUpdateSynthConfig({
                    launchSpeedMetersPerSec: Math.max(
                      1.8,
                      Math.min(4.2, parseFloat(e.target.value) || 2.95)
                    ),
                  })
                }
                className="w-12 border border-[#22262E] bg-[#0B0C0E] px-1 py-0.5 text-[#E8EAED] outline-none rounded-[2px]"
              />
              <span>m/s</span>
            </label>
            <label className="flex items-center gap-1">
              <span>ω</span>
              <input
                type="number"
                min={3.5}
                max={20}
                step={0.5}
                value={synthConfig.spinRateHz}
                onChange={(e) =>
                  onUpdateSynthConfig({
                    spinRateHz: Math.max(3.5, Math.min(20, parseFloat(e.target.value) || 11.5)),
                  })
                }
                className="w-12 border border-[#22262E] bg-[#0B0C0E] px-1 py-0.5 text-[#E8EAED] outline-none rounded-[2px]"
              />
              <span>Hz</span>
            </label>
            <label className="flex items-center gap-1">
              <span>ψ</span>
              <input
                type="number"
                min={0}
                max={38}
                step={1}
                value={synthConfig.precessionDeg}
                onChange={(e) =>
                  onUpdateSynthConfig({
                    precessionDeg: Math.max(0, Math.min(38, parseFloat(e.target.value) || 0)),
                  })
                }
                className="w-11 border border-[#22262E] bg-[#0B0C0E] px-1 py-0.5 text-[#F59E0B] outline-none rounded-[2px]"
              />
              <span>°</span>
            </label>
          </div>
        ) : (
          <div className="flex items-center gap-2 font-mono text-[10.5px]">
            <span className="max-w-[140px] truncate text-[#7C8494]">
              {videoLoadedName ?? 'No clip loaded'}
            </span>
            <select
              value={calibration.videoTiming}
              onChange={(e) =>
                onUpdateCalibration({
                  videoTiming: e.target.value as VideoStreamTiming,
                })
              }
              className="border border-[#22262E] bg-[#0B0C0E] px-1.5 py-0.5 text-[#E8EAED] outline-none rounded-[2px]"
            >
              <option value="slowmo-30fps">30fps Slow-Mo</option>
              <option value="realtime">Native FPS</option>
            </select>
            <button
              type="button"
              disabled={!videoLoadedName || isAnalyzing}
              onClick={onStepOrAnalyzeVideo}
              className="border border-[#10B981]/60 bg-[#10B981]/15 px-2 py-0.5 font-semibold text-[#10B981] rounded-[2px] disabled:opacity-40"
            >
              Analyze Clip
            </button>
          </div>
        )}
      </div>

      {/* Optical Canvas Container */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center bg-[#07080A] p-2">
        <div
          className="relative max-h-full max-w-full border border-[#22262E] bg-[#0B0C0E] select-none"
          style={{
            aspectRatio: `${frameWidth} / ${frameHeight}`,
            width: frameWidth >= frameHeight ? '100%' : 'auto',
            height: frameHeight > frameWidth ? '100%' : 'auto',
          }}
          onPointerDown={(e) => {
            if (!hudOptions.showCatchLine) return;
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
            className="block h-full w-full object-contain"
          />
          <canvas
            ref={overlayCanvasRef}
            width={frameWidth}
            height={frameHeight}
            className="pointer-events-none absolute inset-0 h-full w-full object-contain"
          />
        </div>
      </div>

      {/* Precision Scrub Timeline */}
      <div className="shrink-0 border-t border-[#22262E] bg-[#121418] px-3 py-2">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          {/* Transport */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={clampedIndex <= 0 || isAnalyzing}
              onClick={() => onScrubIndex(Math.max(0, clampedIndex - 1))}
              className="flex items-center gap-1 border border-[#22262E] bg-[#0B0C0E] px-2 py-1 font-mono text-[11px] text-[#E8EAED] transition hover:border-[#7C8494] disabled:opacity-35 rounded-[2px]"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Prev Frame
            </button>
            <button
              type="button"
              disabled={samples.length < 2 || isAnalyzing}
              onClick={onToggleSlowPlay}
              className={`flex items-center gap-1 border px-2.5 py-1 font-mono text-[11px] font-semibold transition rounded-[2px] disabled:opacity-35 ${
                isPlayingSlow
                  ? 'border-[#F59E0B] bg-[#F59E0B]/15 text-[#F59E0B]'
                  : 'border-[#22262E] bg-[#0B0C0E] text-[#E8EAED] hover:border-[#7C8494]'
              }`}
            >
              {isPlayingSlow ? (
                <>
                  <Pause className="h-3 w-3 fill-current" />
                  Pause
                </>
              ) : (
                <>
                  <Play className="h-3 w-3 fill-current" />
                  Play 0.1x
                </>
              )}
            </button>
            <button
              type="button"
              disabled={clampedIndex < 0 || clampedIndex >= samples.length - 1 || isAnalyzing}
              onClick={() => onScrubIndex(Math.min(samples.length - 1, clampedIndex + 1))}
              className="flex items-center gap-1 border border-[#22262E] bg-[#0B0C0E] px-2 py-1 font-mono text-[11px] text-[#E8EAED] transition hover:border-[#7C8494] disabled:opacity-35 rounded-[2px]"
            >
              Next Frame
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onResetRun}
              className="ml-1 flex items-center gap-1 border border-[#22262E] bg-[#0B0C0E] px-2 py-1 font-mono text-[11px] text-[#7C8494] hover:text-[#E8EAED] rounded-[2px]"
              title="Clear trace and reset"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          </div>

          {/* Scrub Legend + Readout */}
          <div className="flex items-center gap-3 font-mono text-[10.5px] tabular-nums">
            <span className="hidden items-center gap-2 text-[#7C8494] sm:inline-flex">
              <span><i className="mr-1 inline-block h-2 w-0.5 bg-[#E8EAED]" />REL</span>
              <span><i className="mr-1 inline-block h-2 w-0.5 bg-[#10B981]" />35% LOCK / CATCH</span>
              <span><i className="mr-1 inline-block h-2 w-0.5 bg-[#F59E0B]" />EDGE-ON</span>
            </span>
            <span className="text-[#E8EAED]">
              {currentSample
                ? `FRM ${String(currentSample.frameIndex).padStart(3, '0')} • ${(currentSample.tSec * 1000).toFixed(1)} ms`
                : 'FRM 000 • 0.0 ms'}
            </span>
          </div>
        </div>

        {/* Scrubber Track with Event Tick Marks */}
        <div className="relative flex h-6 items-center">
          <div className="pointer-events-none absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 border border-[#22262E] bg-[#0B0C0E]">
            {cutoffLockIdx !== null && maxIdx > 0 && (
              <div
                className="h-full bg-[#10B981]/15"
                style={{ width: `${pct(cutoffLockIdx)}%` }}
              />
            )}
          </div>

          {/* Release Frame Tick */}
          {releaseIdx !== null && (
            <div
              className="pointer-events-none absolute top-0.5 bottom-0.5 w-[2px] bg-[#E8EAED]"
              style={{ left: `${pct(releaseIdx)}%` }}
              title="Release Frame"
            />
          )}

          {/* Edge-On Crossing Ticks */}
          {crossingIndices.map((idx) => (
            <div
              key={idx}
              className="pointer-events-none absolute top-1 bottom-1 w-[2px] bg-[#F59E0B]"
              style={{ left: `${pct(idx)}%` }}
              title={`Edge-On Crossing (Frame ${samples[idx]?.frameIndex})`}
            />
          ))}

          {/* 35% Prediction Lock Tick */}
          {cutoffLockIdx !== null && (
            <div
              className="pointer-events-none absolute top-0 bottom-0 w-[2px] bg-[#10B981]"
              style={{ left: `${pct(cutoffLockIdx)}%` }}
              title="Prediction Lock Frame (35% Cutoff)"
            />
          )}

          {/* Catch Frame Tick */}
          {catchIdx !== null && (
            <div
              className="pointer-events-none absolute top-0 bottom-0 w-[2px] -translate-x-full bg-[#10B981]"
              style={{ left: `${pct(catchIdx)}%` }}
              title="Catch Frame"
            />
          )}

          <input
            type="range"
            min={0}
            max={maxIdx}
            step={1}
            value={Math.max(0, clampedIndex)}
            disabled={samples.length < 2 || isAnalyzing}
            onChange={(e) => onScrubIndex(parseInt(e.target.value, 10))}
            className="relative z-10 w-full cursor-pointer appearance-none bg-transparent accent-[#F59E0B] disabled:cursor-default"
          />
        </div>
      </div>
    </section>
  );
};
