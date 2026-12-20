import React from 'react';
import { FolderOpen, Play, Square } from 'lucide-react';
import { CAPTURE_FPS_OPTIONS, COIN_PRESETS } from '../constants/coins';
import type {
  CalibrationState,
  CaptureFps,
  CoinFace,
  WorkerInitStatus,
} from '../types/kinematics';

interface TopInstrumentBarProps {
  workerStatus: WorkerInitStatus;
  workerError: string | null;
  isAnalyzing: boolean;
  isPlayingSlow: boolean;
  calibration: CalibrationState;
  onUpdateCalibration: (patch: Partial<CalibrationState>) => void;
  onUploadVideo: (file: File) => void;
  onRunSyntheticTest: () => void;
  onStopAnalysis: () => void;
  onSyncInitialFace: (face: CoinFace) => void;
}

export const TopInstrumentBar: React.FC<TopInstrumentBarProps> = ({
  workerStatus,
  workerError,
  isAnalyzing,
  isPlayingSlow,
  calibration,
  onUpdateCalibration,
  onUploadVideo,
  onRunSyntheticTest,
  onStopAnalysis,
  onSyncInitialFace,
}) => {
  const hasError = workerStatus === 'error' || workerError !== null;

  const statusDotColor =
    hasError
      ? 'bg-[#EF4444]'
      : isAnalyzing
        ? 'bg-[#F59E0B]'
        : workerStatus === 'ready'
          ? 'bg-[#10B981]'
          : 'bg-[#7C8494]';

  const statusLabel =
    hasError
      ? `ERR: ${workerError ?? 'WASM failed'}`
      : isAnalyzing
        ? 'ANALYZING'
        : isPlayingSlow
          ? 'PLAY 0.1X'
          : workerStatus === 'ready'
            ? 'READY'
            : 'LOADING';

  const handlePresetChange = (presetId: string) => {
    const preset = COIN_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    onUpdateCalibration({
      coinPresetId: presetId,
      coinDiameterMm: preset.diameterMm,
    });
  };

  return (
    <header className="flex h-[44px] shrink-0 items-center justify-between border-b border-[#22262E] bg-[#121418] px-3">
      {/* Left: App Mark & WASM Status */}
      <div className="flex items-center gap-3">
        <span className="font-mono text-xs font-semibold tracking-wider text-[#E8EAED]">
          COIN.KINEMATICS // CV-01
        </span>
        <div className="h-3.5 w-px bg-[#22262E]" />
        <div
          className="flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-[#7C8494]"
          title={workerError ?? undefined}
        >
          <span className={`inline-block h-2 w-2 shrink-0 rounded-[1px] ${statusDotColor}`} />
          <span
            className={`max-w-[260px] truncate ${
              hasError ? 'text-[#EF4444]' : 'text-[#E8EAED]'
            }`}
          >
            {statusLabel}
          </span>
        </div>
      </div>

      {/* Right: Actions & Compact Instrument Selectors */}
      <div className="flex items-center gap-2">
        {/* Capture FPS */}
        <div className="hidden items-center gap-1.5 border border-[#22262E] bg-[#0B0C0E] px-2 py-1 rounded-[2px] md:flex">
          <span className="micro-label">FPS</span>
          <select
            value={calibration.captureFps}
            onChange={(e) =>
              onUpdateCalibration({ captureFps: parseInt(e.target.value, 10) as CaptureFps })
            }
            className="bg-transparent font-mono text-[11px] font-semibold tabular-nums text-[#E8EAED] outline-none"
          >
            {CAPTURE_FPS_OPTIONS.map((fps) => (
              <option key={fps} value={fps} className="bg-[#121418]">
                {fps}
              </option>
            ))}
          </select>
        </div>

        {/* Coin Diameter Preset + mm */}
        <div className="hidden items-center gap-1.5 border border-[#22262E] bg-[#0B0C0E] px-2 py-1 rounded-[2px] lg:flex">
          <span className="micro-label">COIN</span>
          <select
            value={calibration.coinPresetId}
            onChange={(e) => handlePresetChange(e.target.value)}
            className="bg-transparent font-mono text-[11px] text-[#E8EAED] outline-none"
          >
            {COIN_PRESETS.map((coin) => (
              <option key={coin.id} value={coin.id} className="bg-[#121418]">
                {coin.label}
              </option>
            ))}
          </select>
          <input
            type="number"
            min={10}
            max={60}
            step={0.1}
            value={calibration.coinDiameterMm}
            onChange={(e) =>
              onUpdateCalibration({
                coinPresetId: 'custom',
                coinDiameterMm: Math.max(10, Math.min(60, parseFloat(e.target.value) || 27)),
              })
            }
            className="w-12 border-l border-[#22262E] bg-transparent pl-1.5 font-mono text-[11px] tabular-nums text-[#F59E0B] outline-none"
            title="Coin diameter in mm"
          />
          <span className="font-mono text-[10px] text-[#7C8494]">mm</span>
        </div>

        {/* Start Face Toggle */}
        <div className="flex items-center border border-[#22262E] bg-[#0B0C0E] p-0.5 rounded-[2px]">
          {(['HEADS', 'TAILS'] as CoinFace[]).map((face) => {
            const active = calibration.initialFace === face;
            return (
              <button
                key={face}
                type="button"
                onClick={() => {
                  onUpdateCalibration({ initialFace: face });
                  onSyncInitialFace(face);
                }}
                className={`px-2 py-0.5 font-mono text-[10px] font-semibold transition rounded-[2px] ${
                  active
                    ? 'bg-[#22262E] text-[#E8EAED]'
                    : 'text-[#7C8494] hover:text-[#E8EAED]'
                }`}
              >
                {face === 'HEADS' ? 'H' : 'T'}
              </button>
            );
          })}
        </div>

        <div className="h-3.5 w-px bg-[#22262E]" />

        {/* Load Video */}
        <label className="flex cursor-pointer items-center gap-1.5 border border-[#22262E] bg-[#0B0C0E] px-2.5 py-1 font-mono text-[11px] font-medium text-[#E8EAED] transition hover:border-[#7C8494] rounded-[2px]">
          <FolderOpen className="h-3.5 w-3.5 text-[#7C8494]" />
          <span>Load Video</span>
          <input
            type="file"
            accept="video/mp4,video/webm,video/quicktime,video/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onUploadVideo(file);
              e.target.value = '';
            }}
          />
        </label>

        {/* Run 240fps Synthetic Test / Stop */}
        {isAnalyzing ? (
          <button
            type="button"
            onClick={onStopAnalysis}
            className="flex items-center gap-1.5 border border-[#EF4444]/60 bg-[#EF4444]/15 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#EF4444] rounded-[2px] hover:bg-[#EF4444]/25"
          >
            <Square className="h-3 w-3 fill-current" />
            Stop
          </button>
        ) : (
          <button
            type="button"
            disabled={workerStatus !== 'ready'}
            onClick={onRunSyntheticTest}
            className="flex items-center gap-1.5 border border-[#F59E0B]/60 bg-[#F59E0B]/15 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#F59E0B] transition hover:bg-[#F59E0B]/25 disabled:cursor-not-allowed disabled:opacity-40 rounded-[2px]"
          >
            <Play className="h-3 w-3 fill-current" />
            <span>Run 240fps Synthetic Test</span>
          </button>
        )}
      </div>
    </header>
  );
};
