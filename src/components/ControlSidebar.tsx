import React from 'react';
import {
  Camera,
  Film,
  FlaskConical,
  Play,
  Pause,
  RotateCcw,
  Target,
  Sliders,
  Upload,
  Eraser,
} from 'lucide-react';
import { COIN_PRESETS, SLOW_MO_OPTIONS } from '../constants/coins';
import type {
  CalibrationState,
  CoinFace,
  CvDetectionMethod,
  CvPipelineConfig,
  InputSourceMode,
  SimulatorConfig,
} from '../types/kinematics';

interface ControlSidebarProps {
  sourceMode: InputSourceMode;
  onSelectSourceMode: (mode: InputSourceMode) => void;
  calibration: CalibrationState;
  onUpdateCalibration: (patch: Partial<CalibrationState>) => void;
  cvConfig: CvPipelineConfig;
  onUpdateCvConfig: (patch: Partial<CvPipelineConfig>) => void;
  simConfig: SimulatorConfig;
  onUpdateSimConfig: (patch: Partial<SimulatorConfig>) => void;
  onLaunchSimFlip: () => void;
  onResetTracking: () => void;
  onCalibrateCircle: () => void;
  onCaptureBackground: () => void;
  onClearBackground: () => void;
  hasBackground: boolean;
  cameraActive: boolean;
  cameraError: string | null;
  onToggleCamera: () => void;
  onUploadVideo: (file: File) => void;
  videoLoadedName: string | null;
  videoPlaying: boolean;
  onToggleVideoPlayback: () => void;
  onRestartVideo: () => void;
}

export const ControlSidebar: React.FC<ControlSidebarProps> = ({
  sourceMode,
  onSelectSourceMode,
  calibration,
  onUpdateCalibration,
  cvConfig,
  onUpdateCvConfig,
  simConfig,
  onUpdateSimConfig,
  onLaunchSimFlip,
  onResetTracking,
  onCalibrateCircle,
  onCaptureBackground,
  onClearBackground,
  hasBackground,
  cameraActive,
  cameraError,
  onToggleCamera,
  onUploadVideo,
  videoLoadedName,
  videoPlaying,
  onToggleVideoPlayback,
  onRestartVideo,
}) => {
  const handlePresetChange = (presetId: string) => {
    const preset = COIN_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const diameterMm = preset.diameterMm;
    const metersPerPixel = diameterMm / 1000 / Math.max(8, calibration.coinDiameterPx);
    onUpdateCalibration({
      coinPresetId: presetId,
      coinDiameterMm: diameterMm,
      metersPerPixel,
    });
  };

  return (
    <aside className="flex flex-col gap-3">
      {/* Input Source Selector */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
        <h2 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
          <FlaskConical className="h-3.5 w-3.5 text-cyan-400" />
          Capture Source
        </h2>

        <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-slate-950 p-1">
          {(
            [
              { id: 'simulator', label: 'Sim Lab', icon: FlaskConical },
              { id: 'camera', label: 'Camera', icon: Camera },
              { id: 'video', label: 'Video', icon: Film },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = sourceMode === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectSourceMode(id)}
                className={`flex items-center justify-center gap-1 rounded-md py-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                    : 'text-slate-400 hover:bg-slate-900 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            );
          })}
        </div>

        {/* Source-specific controls */}
        {sourceMode === 'simulator' && (
          <div className="mt-3 space-y-2.5 text-xs">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onLaunchSimFlip}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-2 font-semibold text-slate-950 transition hover:bg-cyan-400"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Launch Coin Flip
              </button>
              <button
                type="button"
                onClick={() => onUpdateSimConfig({ paused: !simConfig.paused })}
                className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-2 text-slate-200 hover:bg-slate-700"
                title={simConfig.paused ? 'Resume' : 'Pause'}
              >
                {simConfig.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={onResetTracking}
                className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-2 text-slate-200 hover:bg-slate-700"
                title="Reset Flip"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>

            <div>
              <div className="mb-1 flex justify-between text-slate-300">
                <span>Launch Speed v₀</span>
                <span className="font-mono text-cyan-300">{simConfig.launchSpeedMetersPerSec.toFixed(2)} m/s</span>
              </div>
              <input
                type="range"
                min={1.8}
                max={4.2}
                step={0.05}
                value={simConfig.launchSpeedMetersPerSec}
                onChange={(e) =>
                  onUpdateSimConfig({ launchSpeedMetersPerSec: parseFloat(e.target.value) })
                }
                className="w-full accent-cyan-400"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-slate-300">
                <span>Angular Spin Rate</span>
                <span className="font-mono text-cyan-300">{simConfig.spinRateHz.toFixed(1)} Hz</span>
              </div>
              <input
                type="range"
                min={4.0}
                max={22.0}
                step={0.5}
                value={simConfig.spinRateHz}
                onChange={(e) => onUpdateSimConfig({ spinRateHz: parseFloat(e.target.value) })}
                className="w-full accent-cyan-400"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-slate-300">
                <span>Precession Tilt (ψ)</span>
                <span className="font-mono text-amber-300">{simConfig.precessionDeg.toFixed(0)}°</span>
              </div>
              <input
                type="range"
                min={0}
                max={42}
                step={1}
                value={simConfig.precessionDeg}
                onChange={(e) => onUpdateSimConfig({ precessionDeg: parseFloat(e.target.value) })}
                className="w-full accent-amber-400"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-slate-300">
                <span>Horizontal Drift</span>
                <span className="font-mono text-slate-300">{simConfig.horizontalDriftMetersPerSec.toFixed(2)} m/s</span>
              </div>
              <input
                type="range"
                min={-0.35}
                max={0.35}
                step={0.02}
                value={simConfig.horizontalDriftMetersPerSec}
                onChange={(e) =>
                  onUpdateSimConfig({ horizontalDriftMetersPerSec: parseFloat(e.target.value) })
                }
                className="w-full accent-cyan-400"
              />
            </div>
          </div>
        )}

        {sourceMode === 'camera' && (
          <div className="mt-3 space-y-2.5 text-xs">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onToggleCamera}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 font-semibold transition ${
                  cameraActive
                    ? 'bg-rose-500/90 text-white hover:bg-rose-500'
                    : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
                }`}
              >
                <Camera className="h-3.5 w-3.5" />
                {cameraActive ? 'Stop Webcam' : 'Start Webcam (60fps pref)'}
              </button>
              <button
                type="button"
                onClick={onResetTracking}
                className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-2 text-slate-200 hover:bg-slate-700"
                title="Reset Trial"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>
            {cameraError && (
              <p className="rounded-md border border-rose-500/30 bg-rose-950/60 p-2 text-[11px] text-rose-300">
                {cameraError}
              </p>
            )}
            <p className="text-[11px] text-slate-400">
              Capture an empty background frame first, then toss a coin vertically in front of a dark/plain backdrop.
            </p>
          </div>
        )}

        {sourceMode === 'video' && (
          <div className="mt-3 space-y-2.5 text-xs">
            <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-700 bg-slate-950/80 px-3 py-2.5 font-medium text-cyan-300 hover:border-cyan-500/50">
              <Upload className="h-3.5 w-3.5" />
              <span>{videoLoadedName ? 'Replace Slow-Mo Clip' : 'Load MP4 / MOV / WebM Clip'}</span>
              <input
                type="file"
                accept="video/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onUploadVideo(file);
                }}
              />
            </label>
            {videoLoadedName && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onToggleVideoPlayback}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-cyan-400"
                >
                  {videoPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  {videoPlaying ? 'Pause' : 'Play'}
                </button>
                <button
                  type="button"
                  onClick={onRestartVideo}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-slate-200 hover:bg-slate-700"
                  title="Restart clip & reset kinematics"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Calibration & Initial Face */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 text-xs">
        <h2 className="mb-2.5 flex items-center gap-1.5 font-semibold uppercase tracking-wider text-slate-300">
          <Target className="h-3.5 w-3.5 text-emerald-400" />
          Calibration & Initial State
        </h2>

        <div className="space-y-2.5">
          <div>
            <label className="mb-1 block text-slate-400">Starting Face at Launch</label>
            <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-slate-950 p-1">
              {(['HEADS', 'TAILS'] as CoinFace[]).map((face) => (
                <button
                  key={face}
                  type="button"
                  onClick={() => {
                    onUpdateCalibration({ initialFace: face });
                    onUpdateSimConfig({ initialFace: face });
                  }}
                  className={`rounded-md py-1.5 font-mono font-semibold transition ${
                    calibration.initialFace === face
                      ? face === 'HEADS'
                        ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50'
                        : 'bg-slate-700/70 text-slate-100 ring-1 ring-slate-400/50'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {face}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-slate-400">Coin Specification</label>
            <select
              value={calibration.coinPresetId}
              onChange={(e) => handlePresetChange(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200 outline-none focus:border-cyan-500"
            >
              {COIN_PRESETS.map((coin) => (
                <option key={coin.id} value={coin.id}>
                  {coin.label} ({coin.diameterMm} mm)
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-slate-400">Coin Diameter (mm)</label>
              <input
                type="number"
                min={10}
                max={60}
                step={0.1}
                value={calibration.coinDiameterMm}
                onChange={(e) => {
                  const mm = Math.max(10, Math.min(60, parseFloat(e.target.value) || 24.26));
                  onUpdateCalibration({
                    coinPresetId: 'custom',
                    coinDiameterMm: mm,
                    metersPerPixel: mm / 1000 / Math.max(8, calibration.coinDiameterPx),
                  });
                }}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-slate-200 outline-none focus:border-cyan-500"
              />
            </div>

            <div>
              <label className="mb-1 block text-slate-400">Ref Width (px)</label>
              <input
                type="number"
                min={12}
                max={260}
                step={1}
                value={Math.round(calibration.coinDiameterPx)}
                onChange={(e) => {
                  const px = Math.max(12, Math.min(260, parseFloat(e.target.value) || 44));
                  onUpdateCalibration({
                    coinDiameterPx: px,
                    metersPerPixel: calibration.coinDiameterMm / 1000 / px,
                  });
                }}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-slate-200 outline-none focus:border-cyan-500"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={onCalibrateCircle}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 font-medium text-amber-200 transition hover:bg-amber-500/25"
          >
            <Target className="h-3.5 w-3.5" />
            Auto-Calibrate Coin (Hough Circle)
          </button>

          <div>
            <label className="mb-1 block text-slate-400">Slow-Motion Time Scale</label>
            <select
              value={calibration.slowMoFactor}
              onChange={(e) =>
                onUpdateCalibration({ slowMoFactor: parseFloat(e.target.value) || 1 })
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200 outline-none focus:border-cyan-500"
            >
              {SLOW_MO_OPTIONS.map((opt) => (
                <option key={opt.factor} value={opt.factor}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* OpenCV Pipeline Tuning */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 text-xs">
        <h2 className="mb-2.5 flex items-center gap-1.5 font-semibold uppercase tracking-wider text-slate-300">
          <Sliders className="h-3.5 w-3.5 text-violet-400" />
          OpenCV.js Vision Pipeline
        </h2>

        <div className="space-y-2.5">
          <div>
            <label className="mb-1 block text-slate-400">Detection Mode</label>
            <select
              value={cvConfig.method}
              onChange={(e) =>
                onUpdateCvConfig({ method: e.target.value as CvDetectionMethod })
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200 outline-none focus:border-cyan-500"
            >
              <option value="hybrid">Hybrid (Motion Ellipse + Hough)</option>
              <option value="motion-ellipse">Motion AbsDiff + fitEllipse</option>
              <option value="hough-circle">Hough Circle Gradient</option>
            </select>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onCaptureBackground}
              className="flex-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 font-medium text-slate-200 hover:bg-slate-700"
            >
              {hasBackground ? 'Update Background' : 'Capture Background'}
            </button>
            {hasBackground && (
              <button
                type="button"
                onClick={onClearBackground}
                className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-slate-300 hover:bg-slate-700"
                title="Clear captured background"
              >
                <Eraser className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div>
            <div className="mb-1 flex justify-between text-slate-300">
              <span>Diff Threshold</span>
              <span className="font-mono text-violet-300">{cvConfig.diffThreshold}</span>
            </div>
            <input
              type="range"
              min={6}
              max={80}
              step={1}
              value={cvConfig.diffThreshold}
              onChange={(e) => onUpdateCvConfig({ diffThreshold: parseInt(e.target.value, 10) })}
              className="w-full accent-violet-400"
            />
          </div>

          <div>
            <div className="mb-1 flex justify-between text-slate-300">
              <span>Min Contour Area</span>
              <span className="font-mono text-violet-300">{cvConfig.minAreaPx} px²</span>
            </div>
            <input
              type="range"
              min={40}
              max={1200}
              step={20}
              value={cvConfig.minAreaPx}
              onChange={(e) => onUpdateCvConfig({ minAreaPx: parseInt(e.target.value, 10) })}
              className="w-full accent-violet-400"
            />
          </div>
        </div>
      </section>
    </aside>
  );
};
