import React from 'react';
import {
  Camera,
  CheckCircle2,
  Film,
  FlaskConical,
  Play,
  RotateCcw,
  ScanSearch,
  Square,
  StepForward,
  Target,
  Upload,
} from 'lucide-react';
import { CAPTURE_FPS_OPTIONS, COIN_PRESETS } from '../constants/coins';
import type {
  CalibrationState,
  CaptureFps,
  CoinFace,
  InputSourceMode,
  OrbTemplateStatus,
  OrbVerificationResult,
  SyntheticConfig,
  VideoStreamTiming,
} from '../types/kinematics';

interface ControlSidebarProps {
  sourceMode: InputSourceMode;
  onSelectSourceMode: (mode: InputSourceMode) => void;
  calibration: CalibrationState;
  onUpdateCalibration: (patch: Partial<CalibrationState>) => void;
  synthConfig: SyntheticConfig;
  onUpdateSynthConfig: (patch: Partial<SyntheticConfig>) => void;
  isAnalyzing: boolean;
  onRunAnalysis: () => void;
  onStepOneFrame: () => void;
  onStopAndReset: () => void;
  onUploadVideo: (file: File) => void;
  videoLoadedName: string | null;
  videoDurationSec: number | null;
  onCaptureFrame0Background: () => void;
  orbStatus: OrbTemplateStatus;
  orbResult: OrbVerificationResult | null;
  onUploadOrbTemplate: (face: CoinFace, file: File) => void;
  onCaptureCurrentOrbTemplate: (face: CoinFace) => void;
  onLoadSyntheticOrbTemplates: () => void;
  onVerifyLandedOrb: () => void;
  onClearOrbTemplates: () => void;
}

export const ControlSidebar: React.FC<ControlSidebarProps> = ({
  sourceMode,
  onSelectSourceMode,
  calibration,
  onUpdateCalibration,
  synthConfig,
  onUpdateSynthConfig,
  isAnalyzing,
  onRunAnalysis,
  onStepOneFrame,
  onStopAndReset,
  onUploadVideo,
  videoLoadedName,
  videoDurationSec,
  onCaptureFrame0Background,
  orbStatus,
  orbResult,
  onUploadOrbTemplate,
  onCaptureCurrentOrbTemplate,
  onLoadSyntheticOrbTemplates,
  onVerifyLandedOrb,
  onClearOrbTemplates,
}) => {
  const handlePresetChange = (presetId: string) => {
    const preset = COIN_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    onUpdateCalibration({
      coinPresetId: presetId,
      coinDiameterMm: preset.diameterMm,
    });
  };

  return (
    <aside className="flex flex-col gap-3">
      {/* Mode Selector */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 text-xs">
        <h2 className="mb-2.5 flex items-center gap-1.5 font-semibold uppercase tracking-wider text-slate-300">
          <FlaskConical className="h-3.5 w-3.5 text-cyan-400" />
          Analysis Mode
        </h2>

        <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-slate-950 p-1">
          <button
            type="button"
            onClick={() => onSelectSourceMode('synthetic')}
            className={`flex items-center justify-center gap-1 rounded-md py-1.5 font-medium transition ${
              sourceMode === 'synthetic'
                ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <FlaskConical className="h-3.5 w-3.5" />
            Mode B: 240fps Synth
          </button>
          <button
            type="button"
            onClick={() => onSelectSourceMode('slowmo-video')}
            className={`flex items-center justify-center gap-1 rounded-md py-1.5 font-medium transition ${
              sourceMode === 'slowmo-video'
                ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Film className="h-3.5 w-3.5" />
            Mode A: Slow-Mo Clip
          </button>
        </div>

        {/* Execution Buttons (Controlled Step-Rate, No Uncapped rAF) */}
        <div className="mt-3 flex gap-1.5">
          {isAnalyzing ? (
            <button
              type="button"
              onClick={onStopAndReset}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-rose-500 px-3 py-2 font-semibold text-white transition hover:bg-rose-400"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              Stop &amp; Idle
            </button>
          ) : (
            <button
              type="button"
              onClick={onRunAnalysis}
              disabled={sourceMode === 'slowmo-video' && !videoLoadedName}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-2 font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              {sourceMode === 'synthetic' ? 'Run 240fps Toss' : 'Analyze Clip'}
            </button>
          )}
          <button
            type="button"
            onClick={onStepOneFrame}
            disabled={isAnalyzing || (sourceMode === 'slowmo-video' && !videoLoadedName)}
            className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-2 text-slate-200 hover:bg-slate-700 disabled:opacity-40"
            title="Step +1 frame on demand"
          >
            <StepForward className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onStopAndReset}
            className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-2 text-slate-200 hover:bg-slate-700"
            title="Reset & set worker idle"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Mode B Synth Controls */}
        {sourceMode === 'synthetic' && (
          <div className="mt-3 space-y-2.5 border-t border-slate-800/80 pt-3">
            <div>
              <div className="mb-1 flex justify-between text-slate-300">
                <span>Launch Speed v₀</span>
                <span className="font-mono text-cyan-300">{synthConfig.launchSpeedMetersPerSec.toFixed(2)} m/s</span>
              </div>
              <input
                type="range"
                min={1.8}
                max={4.2}
                step={0.05}
                value={synthConfig.launchSpeedMetersPerSec}
                onChange={(e) =>
                  onUpdateSynthConfig({ launchSpeedMetersPerSec: parseFloat(e.target.value) })
                }
                className="w-full accent-cyan-400"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-slate-300">
                <span>Spin Rate</span>
                <span className="font-mono text-cyan-300">{synthConfig.spinRateHz.toFixed(1)} Hz</span>
              </div>
              <input
                type="range"
                min={3.5}
                max={20.0}
                step={0.5}
                value={synthConfig.spinRateHz}
                onChange={(e) =>
                  onUpdateSynthConfig({ spinRateHz: parseFloat(e.target.value) })
                }
                className="w-full accent-cyan-400"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-slate-300">
                <span>Precession Tilt (ψ)</span>
                <span className="font-mono text-amber-300">
                  {synthConfig.precessionDeg.toFixed(0)}° {synthConfig.precessionDeg >= 21 ? '(Wobble)' : ''}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={38}
                step={1}
                value={synthConfig.precessionDeg}
                onChange={(e) =>
                  onUpdateSynthConfig({ precessionDeg: parseFloat(e.target.value) })
                }
                className="w-full accent-amber-400"
              />
            </div>
          </div>
        )}

        {/* Mode A Video Upload Controls */}
        {sourceMode === 'slowmo-video' && (
          <div className="mt-3 space-y-2.5 border-t border-slate-800/80 pt-3">
            <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-700 bg-slate-950/80 px-3 py-2 font-medium text-cyan-300 hover:border-cyan-500/50">
              <Upload className="h-3.5 w-3.5" />
              <span className="truncate">
                {videoLoadedName ?? 'Upload 120/240fps MP4 / WebM'}
              </span>
              <input
                type="file"
                accept="video/mp4,video/webm,video/quicktime,video/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onUploadVideo(file);
                }}
              />
            </label>

            {videoDurationSec !== null && (
              <div className="flex justify-between font-mono text-[11px] text-slate-400">
                <span>Duration: {videoDurationSec.toFixed(2)}s</span>
                <button
                  type="button"
                  onClick={onCaptureFrame0Background}
                  className="text-cyan-300 underline hover:text-cyan-200"
                >
                  Re-capture Frame 0 BG
                </button>
              </div>
            )}

            <div>
              <label className="mb-1 block text-slate-400">Video File Timing</label>
              <select
                value={calibration.videoTiming}
                onChange={(e) =>
                  onUpdateCalibration({ videoTiming: e.target.value as VideoStreamTiming })
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200 outline-none focus:border-cyan-500"
              >
                <option value="slowmo-30fps">Slow-Mo Container (30fps stream)</option>
                <option value="realtime">Native High-FPS Stream</option>
              </select>
            </div>
          </div>
        )}
      </section>

      {/* Capture FPS & Calibration */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 text-xs">
        <h2 className="mb-2.5 flex items-center gap-1.5 font-semibold uppercase tracking-wider text-slate-300">
          <Target className="h-3.5 w-3.5 text-emerald-400" />
          Capture &amp; Coin Calibration
        </h2>

        <div className="space-y-2.5">
          <div>
            <label className="mb-1 block text-slate-400">Capture FPS</label>
            <div className="grid grid-cols-4 gap-1 rounded-lg bg-slate-950 p-1 font-mono">
              {CAPTURE_FPS_OPTIONS.map((fps: CaptureFps) => (
                <button
                  key={fps}
                  type="button"
                  onClick={() => onUpdateCalibration({ captureFps: fps })}
                  className={`rounded py-1 text-[11px] font-semibold transition ${
                    calibration.captureFps === fps
                      ? 'bg-cyan-500/25 text-cyan-200 ring-1 ring-cyan-400/50'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {fps}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-slate-400">Initial Face Up</label>
            <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-slate-950 p-1">
              {(['HEADS', 'TAILS'] as CoinFace[]).map((face) => (
                <button
                  key={face}
                  type="button"
                  onClick={() => {
                    onUpdateCalibration({ initialFace: face });
                    onUpdateSynthConfig({ initialFace: face });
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
            <label className="mb-1 block text-slate-400">Coin Diameter Preset</label>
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
              <label className="mb-1 block text-slate-400">Diameter (mm)</label>
              <input
                type="number"
                min={10}
                max={60}
                step={0.1}
                value={calibration.coinDiameterMm}
                onChange={(e) => {
                  const mm = Math.max(10, Math.min(60, parseFloat(e.target.value) || 27));
                  onUpdateCalibration({
                    coinPresetId: 'custom',
                    coinDiameterMm: mm,
                  });
                }}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-slate-200 outline-none focus:border-cyan-500"
              />
            </div>

            <div>
              <label className="mb-1 block text-slate-400">Catch Line Y</label>
              <input
                type="number"
                min={0.25}
                max={0.95}
                step={0.01}
                value={Number(calibration.catchPlaneNormalizedY.toFixed(2))}
                onChange={(e) => {
                  const val = Math.max(0.25, Math.min(0.95, parseFloat(e.target.value) || 0.84));
                  onUpdateCalibration({ catchPlaneNormalizedY: val });
                }}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-slate-200 outline-none focus:border-cyan-500"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Post-Landing ORB Verification */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 text-xs">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-slate-300">
            <ScanSearch className="h-3.5 w-3.5 text-violet-400" />
            ORB Landing Verification
          </h2>
          {(orbStatus.headsLoaded || orbStatus.tailsLoaded) && (
            <button
              type="button"
              onClick={onClearOrbTemplates}
              className="text-[11px] text-slate-400 hover:text-rose-300"
            >
              Clear
            </button>
          )}
        </div>

        <div className="space-y-2">
          {sourceMode === 'synthetic' && (
            <button
              type="button"
              onClick={onLoadSyntheticOrbTemplates}
              className="w-full rounded-lg border border-violet-500/40 bg-violet-500/15 px-2.5 py-1.5 font-medium text-violet-200 hover:bg-violet-500/25"
            >
              Load Synth H/T ORB Templates
            </button>
          )}

          {(['HEADS', 'TAILS'] as CoinFace[]).map((face) => {
            const loaded = face === 'HEADS' ? orbStatus.headsLoaded : orbStatus.tailsLoaded;
            const kp = face === 'HEADS' ? orbStatus.headsKeypoints : orbStatus.tailsKeypoints;
            return (
              <div
                key={face}
                className="flex items-center justify-between gap-1.5 rounded-lg border border-slate-800 bg-slate-950/75 px-2.5 py-1.5"
              >
                <div className="font-mono">
                  <span className={face === 'HEADS' ? 'text-amber-300' : 'text-slate-200'}>
                    {face}
                  </span>
                  <span className="ml-1.5 text-[10.5px] text-slate-400">
                    {loaded ? `${kp} kp` : 'No template'}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onCaptureCurrentOrbTemplate(face)}
                    className="rounded border border-slate-700 bg-slate-800 px-1.5 py-1 text-[10.5px] text-slate-200 hover:bg-slate-700"
                    title={`Capture current coin frame as ${face}`}
                  >
                    <Camera className="h-3 w-3" />
                  </button>
                  <label className="cursor-pointer rounded border border-slate-700 bg-slate-800 px-1.5 py-1 text-[10.5px] text-cyan-300 hover:bg-slate-700">
                    Upload
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) onUploadOrbTemplate(face, file);
                      }}
                    />
                  </label>
                </div>
              </div>
            );
          })}

          <button
            type="button"
            disabled={!orbStatus.headsLoaded || !orbStatus.tailsLoaded}
            onClick={onVerifyLandedOrb}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            Verify Settled Frame (cv.ORB)
          </button>

          {orbResult && (
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-2 font-mono text-[11px]">
              <div className="flex justify-between">
                <span className="text-slate-400">ORB Verdict:</span>
                <span className="font-bold text-cyan-300">{orbResult.matchedFace}</span>
              </div>
              <div className="mt-1 flex justify-between text-slate-400">
                <span>H matches: {orbResult.headsGoodMatches}</span>
                <span>T matches: {orbResult.tailsGoodMatches}</span>
              </div>
            </div>
          )}
        </div>
      </section>
    </aside>
  );
};
