import React, { useState } from 'react';
import { Camera, ChevronDown, ChevronUp, Upload } from 'lucide-react';
import { WOBBLE_MIN_ASPECT_THRESHOLD } from '../constants/coins';
import type {
  CoinFace,
  InputSourceMode,
  KinematicsPrediction,
  OrbTemplateStatus,
  OrbVerificationResult,
  TrackedSample,
  TrialRecord,
} from '../types/kinematics';

interface TelemetryInspectorProps {
  sourceMode: InputSourceMode;
  samples: TrackedSample[];
  activeSampleIndex: number;
  prediction: KinematicsPrediction;
  orbStatus: OrbTemplateStatus;
  orbResult: OrbVerificationResult | null;
  trials: TrialRecord[];
  onUploadOrbTemplate: (face: CoinFace, file: File) => void;
  onCaptureCurrentOrbTemplate: (face: CoinFace) => void;
  onLoadSyntheticOrbTemplates: () => void;
  onVerifyLandedOrb: () => void;
  onClearOrbTemplates: () => void;
  onMarkActualOutcome: (face: CoinFace) => void;
  onClearTrials: () => void;
}

export const TelemetryInspector: React.FC<TelemetryInspectorProps> = ({
  sourceMode,
  samples,
  activeSampleIndex,
  prediction,
  orbStatus,
  orbResult,
  trials,
  onUploadOrbTemplate,
  onCaptureCurrentOrbTemplate,
  onLoadSyntheticOrbTemplates,
  onVerifyLandedOrb,
  onClearOrbTemplates,
  onMarkActualOutcome,
  onClearTrials,
}) => {
  const [verifierOpen, setVerifierOpen] = useState<boolean>(false);

  const conf = prediction.confidence;
  const isLocked =
    prediction.phase === 'CUTOFF_LOCKED' || prediction.phase === 'LANDED';
  const isLowConfOrAliased =
    prediction.totalSampleCount > 0 &&
    (conf.lowNyquistWarning || conf.totalScore < 50);

  const verifiedTrials = trials.filter((t) => t.actualFace !== null);
  const hitsCount = verifiedTrials.filter(
    (t) => t.actualFace === t.predictedFace
  ).length;

  // Native SVG sparkline geometry for b/a aspect ratio
  const svgW = 340;
  const svgH = 128;
  const padL = 28;
  const padR = 8;
  const padT = 10;
  const padB = 20;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const maxT = Math.max(
    0.45,
    prediction.tCatchSec ?? 0,
    samples.length > 0 ? samples[samples.length - 1].tSec : 0.45
  );
  const mapX = (t: number) => padL + Math.max(0, Math.min(1, t / maxT)) * plotW;
  const mapY = (r: number) => padT + plotH - Math.max(0, Math.min(1, r)) * plotH;

  const cutoffX =
    prediction.cutoffTimeSec !== null ? mapX(prediction.cutoffTimeSec) : null;
  const ratioPath = samples
    .map(
      (s, i) =>
        `${i === 0 ? 'M' : 'L'} ${mapX(s.tSec).toFixed(1)} ${mapY(s.aspectRatio).toFixed(1)}`
    )
    .join(' ');
  const crossings = samples.filter((s) => s.isHalfFlipCrossing);
  const activeSample =
    activeSampleIndex >= 0 && activeSampleIndex < samples.length
      ? samples[activeSampleIndex]
      : null;

  const gridCells = [
    {
      label: 'INITIAL V_Y (m/s)',
      value:
        prediction.vyMetersPerSec !== null
          ? prediction.vyMetersPerSec.toFixed(2)
          : '—',
      accent: 'text-[#E8EAED]',
    },
    {
      label: 'ANGULAR VEL (rad/s)',
      value:
        prediction.omegaRadPerSec !== null
          ? prediction.omegaRadPerSec.toFixed(1)
          : '—',
      accent: 'text-[#E8EAED]',
    },
    {
      label: 'FLIGHT TIME (ms)',
      value:
        prediction.tCatchSec !== null
          ? (prediction.tCatchSec * 1000).toFixed(1)
          : '—',
      accent: 'text-[#E8EAED]',
    },
    {
      label: 'HALF-TURNS (N)',
      value:
        prediction.predictedHalfTurnsN !== null
          ? `${prediction.predictedHalfTurnsN}`
          : '—',
      accent: 'text-[#F59E0B]',
    },
    {
      label: 'PARABOLA R²',
      value: prediction.parabolaPx
        ? prediction.parabolaPx.rSquared.toFixed(4)
        : '—',
      accent: 'text-[#E8EAED]',
    },
    {
      label: 'PRECESSION FLAG',
      value:
        prediction.totalSampleCount === 0
          ? 'IDLE'
          : prediction.wobbleFlag
            ? 'WOBBLE'
            : 'NOMINAL',
      accent: prediction.wobbleFlag ? 'text-[#F59E0B]' : 'text-[#10B981]',
    },
  ];

  const latestTrial = trials[0] ?? null;

  return (
    <aside className="flex min-h-0 flex-col bg-[#121418]">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {/* 1. Verdict Block */}
        <div className="border-b border-[#22262E] p-3">
          <div className="flex items-center justify-between">
            <span className="micro-label">35% CUTOFF VERDICT</span>
            <span
              className={`border px-1.5 py-0.5 font-mono text-[10px] font-semibold rounded-[2px] ${
                prediction.totalSampleCount === 0
                  ? 'border-[#22262E] bg-[#0B0C0E] text-[#7C8494]'
                  : conf.lowNyquistWarning
                    ? 'border-[#EF4444]/70 bg-[#EF4444]/15 text-[#EF4444]'
                    : 'border-[#10B981]/60 bg-[#10B981]/10 text-[#10B981]'
              }`}
            >
              NYQUIST:{' '}
              {prediction.totalSampleCount === 0
                ? 'WAIT'
                : conf.lowNyquistWarning
                  ? `ALIASED (${conf.nyquistMargin ? conf.nyquistMargin.toFixed(1) : '?'}x)`
                  : `PASS (${conf.nyquistMargin ? conf.nyquistMargin.toFixed(1) : '—'}x)`}
            </span>
          </div>

          <div
            className={`mt-2 flex items-baseline justify-between border bg-[#0B0C0E] px-3 py-2.5 rounded-[2px] ${
              isLowConfOrAliased
                ? 'border-[#EF4444]/70'
                : isLocked
                  ? 'border-[#10B981]/70'
                  : 'border-[#22262E]'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <span
                className={`inline-block h-2.5 w-2.5 rounded-[1px] ${
                  prediction.totalSampleCount === 0
                    ? 'bg-[#7C8494]'
                    : isLocked
                      ? 'bg-[#10B981]'
                      : 'bg-[#F59E0B]'
                }`}
              />
              <span className="font-mono text-2xl font-bold tracking-tight text-[#E8EAED]">
                {prediction.totalSampleCount === 0 ? 'READY' : prediction.predictedFace}
              </span>
            </div>

            <div className="text-right font-mono tabular-nums">
              <div
                className={`text-lg font-bold ${
                  isLowConfOrAliased
                    ? 'text-[#EF4444]'
                    : isLocked
                      ? 'text-[#10B981]'
                      : 'text-[#F59E0B]'
                }`}
              >
                {prediction.totalSampleCount === 0 ? '0%' : `${conf.totalScore}%`}
              </div>
              <div className="micro-label">CONFIDENCE</div>
            </div>
          </div>

          <div className="mt-2 flex items-center justify-between font-mono text-[10.5px] tabular-nums text-[#7C8494]">
            <span>
              CUTOFF: {prediction.cutoffSampleCount}/{prediction.totalSampleCount} FRM
            </span>
            <span>
              SCALE:{' '}
              {prediction.autoMetersPerPixel !== null
                ? `${(prediction.autoMetersPerPixel * 1000).toFixed(3)} mm/px`
                : 'AUTO'}
            </span>
          </div>
        </div>

        {/* 2. Compact Telemetry Grid (2x3) */}
        <div className="grid grid-cols-2 border-b border-[#22262E] bg-[#0B0C0E] gap-px">
          {gridCells.map((cell) => (
            <div key={cell.label} className="bg-[#121418] px-3 py-2.5">
              <div className="micro-label">{cell.label}</div>
              <div className={`mt-1 font-mono text-sm font-semibold tabular-nums ${cell.accent}`}>
                {cell.value}
              </div>
            </div>
          ))}
        </div>

        {/* 3. Live Native SVG Signal Plot (b/a) */}
        <div className="border-b border-[#22262E] p-3">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="micro-label">SIGNAL PLOT // b/a ASPECT RATIO</span>
            <span className="font-mono text-[10.5px] tabular-nums text-[#F59E0B]">
              CROSSINGS: {crossings.length}
            </span>
          </div>

          <div className="border border-[#22262E] bg-[#0B0C0E] p-1.5 rounded-[2px]">
            <svg viewBox={`0 0 ${svgW} ${svgH}`} className="h-auto w-full overflow-visible">
              {/* Shaded 35% prediction window */}
              {cutoffX !== null && (
                <>
                  <rect
                    x={padL}
                    y={padT}
                    width={Math.max(0, cutoffX - padL)}
                    height={plotH}
                    fill="rgba(16, 185, 129, 0.08)"
                  />
                  <line
                    x1={cutoffX}
                    y1={padT}
                    x2={cutoffX}
                    y2={padT + plotH}
                    stroke="#10B981"
                    strokeWidth="1"
                    strokeDasharray="3 2"
                  />
                </>
              )}

              {/* Axes & 0.35 wobble threshold */}
              <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="#22262E" strokeWidth="1" />
              <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="#22262E" strokeWidth="1" />
              <line
                x1={padL}
                y1={mapY(WOBBLE_MIN_ASPECT_THRESHOLD)}
                x2={padL + plotW}
                y2={mapY(WOBBLE_MIN_ASPECT_THRESHOLD)}
                stroke="#7C8494"
                strokeOpacity="0.45"
                strokeDasharray="3 3"
              />

              {/* Edge-on crossing vertical markers */}
              {crossings.map((c) => (
                <line
                  key={c.id}
                  x1={mapX(c.tSec)}
                  y1={padT}
                  x2={mapX(c.tSec)}
                  y2={padT + plotH}
                  stroke="#F59E0B"
                  strokeOpacity="0.65"
                  strokeWidth="1"
                />
              ))}

              {/* Signal trace */}
              {ratioPath && (
                <path
                  d={ratioPath}
                  fill="none"
                  stroke="#E8EAED"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
              )}

              {/* Crossing dots */}
              {crossings.map((c) => (
                <circle
                  key={`dot-${c.id}`}
                  cx={mapX(c.tSec)}
                  cy={mapY(c.aspectRatio)}
                  r="2.8"
                  fill="#F59E0B"
                />
              ))}

              {/* Scrubbed active frame cursor */}
              {activeSample && (
                <line
                  x1={mapX(activeSample.tSec)}
                  y1={padT}
                  x2={mapX(activeSample.tSec)}
                  y2={padT + plotH}
                  stroke="#F59E0B"
                  strokeWidth="1.2"
                />
              )}

              {/* Labels */}
              <text x="3" y={padT + 7} fill="#7C8494" fontSize="8.5" fontFamily="JetBrains Mono, monospace">
                1.0
              </text>
              <text x="3" y={mapY(0.35) + 3} fill="#7C8494" fontSize="8.5" fontFamily="JetBrains Mono, monospace">
                .35
              </text>
              <text x="3" y={padT + plotH} fill="#7C8494" fontSize="8.5" fontFamily="JetBrains Mono, monospace">
                0.0
              </text>
              <text x={padL + plotW - 36} y={svgH - 4} fill="#7C8494" fontSize="8.5" fontFamily="JetBrains Mono, monospace">
                {maxT.toFixed(2)}s
              </text>
            </svg>
          </div>
        </div>
      </div>

      {/* 4. Collapsible Ground-Truth Verifier Drawer */}
      <div className="shrink-0 border-t border-[#22262E] bg-[#121418]">
        <button
          type="button"
          onClick={() => setVerifierOpen((prev) => !prev)}
          className="flex h-[36px] w-full items-center justify-between px-3 text-left hover:bg-[#171A20]"
        >
          <span className="micro-label text-[#E8EAED]">GROUND-TRUTH VERIFIER</span>
          <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
            <span className="text-[#10B981]">
              {hitsCount}/{verifiedTrials.length} HITS
            </span>
            {verifierOpen ? (
              <ChevronDown className="h-3.5 w-3.5 text-[#7C8494]" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5 text-[#7C8494]" />
            )}
          </div>
        </button>

        {verifierOpen && (
          <div className="max-h-[240px] space-y-2.5 overflow-y-auto border-t border-[#22262E] bg-[#0B0C0E] p-3 text-xs">
            {/* Reference Crop Controls */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="micro-label">ORB REFERENCE TEMPLATES</span>
                {(orbStatus.headsLoaded || orbStatus.tailsLoaded) && (
                  <button
                    type="button"
                    onClick={onClearOrbTemplates}
                    className="font-mono text-[10px] text-[#7C8494] hover:text-[#EF4444]"
                  >
                    CLEAR
                  </button>
                )}
              </div>

              {sourceMode === 'synthetic' && (
                <button
                  type="button"
                  onClick={onLoadSyntheticOrbTemplates}
                  className="w-full border border-[#22262E] bg-[#121418] px-2 py-1 font-mono text-[10.5px] text-[#E8EAED] hover:border-[#7C8494] rounded-[2px]"
                >
                  Load Synthetic H/T Templates
                </button>
              )}

              <div className="grid grid-cols-2 gap-1.5">
                {(['HEADS', 'TAILS'] as CoinFace[]).map((face) => {
                  const loaded = face === 'HEADS' ? orbStatus.headsLoaded : orbStatus.tailsLoaded;
                  const kp = face === 'HEADS' ? orbStatus.headsKeypoints : orbStatus.tailsKeypoints;
                  return (
                    <div
                      key={face}
                      className="flex items-center justify-between border border-[#22262E] bg-[#121418] px-2 py-1 font-mono text-[10px] rounded-[2px]"
                    >
                      <span className={loaded ? 'text-[#10B981]' : 'text-[#7C8494]'}>
                        {face[0]}: {loaded ? `${kp}kp` : '—'}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onCaptureCurrentOrbTemplate(face)}
                          className="border border-[#22262E] bg-[#0B0C0E] p-0.5 text-[#E8EAED] hover:border-[#F59E0B] rounded-[2px]"
                          title={`Capture current frame as ${face}`}
                        >
                          <Camera className="h-3 w-3" />
                        </button>
                        <label
                          className="cursor-pointer border border-[#22262E] bg-[#0B0C0E] p-0.5 text-[#E8EAED] hover:border-[#F59E0B] rounded-[2px]"
                          title={`Upload ${face} image`}
                        >
                          <Upload className="h-3 w-3" />
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) onUploadOrbTemplate(face, file);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                disabled={!orbStatus.headsLoaded || !orbStatus.tailsLoaded || samples.length === 0}
                onClick={onVerifyLandedOrb}
                className="w-full border border-[#10B981]/50 bg-[#10B981]/10 py-1 font-mono text-[10.5px] font-semibold text-[#10B981] rounded-[2px] disabled:opacity-35"
              >
                Run cv.ORB Landing Match
              </button>

              {orbResult && (
                <div className="flex items-center justify-between border border-[#22262E] bg-[#121418] px-2 py-1 font-mono text-[10.5px] tabular-nums rounded-[2px]">
                  <span className="text-[#7C8494]">
                    ORB: <strong className="text-[#E8EAED]">{orbResult.matchedFace}</strong>
                  </span>
                  <span className="text-[#7C8494]">
                    H:{orbResult.headsGoodMatches} / T:{orbResult.tailsGoodMatches}
                  </span>
                </div>
              )}
            </div>

            {/* Manual Ground-Truth Marking + Hit Rate */}
            <div className="border-t border-[#22262E] pt-2">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="micro-label">MARK ACTUAL OUTCOME</span>
                {trials.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearTrials}
                    className="font-mono text-[10px] text-[#7C8494] hover:text-[#EF4444]"
                  >
                    RESET LOG
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {(['HEADS', 'TAILS'] as CoinFace[]).map((face) => (
                  <button
                    key={face}
                    type="button"
                    disabled={!latestTrial}
                    onClick={() => onMarkActualOutcome(face)}
                    className={`border py-1 font-mono text-[10.5px] font-semibold rounded-[2px] disabled:opacity-35 ${
                      latestTrial?.actualFace === face
                        ? 'border-[#10B981] bg-[#10B981]/15 text-[#10B981]'
                        : 'border-[#22262E] bg-[#121418] text-[#E8EAED] hover:border-[#7C8494]'
                    }`}
                  >
                    MARK {face}
                  </button>
                ))}
              </div>

              {trials.length > 0 && (
                <div className="mt-2 space-y-1 font-mono text-[10px] tabular-nums">
                  {trials.slice(0, 5).map((t) => {
                    const hit = t.actualFace !== null && t.actualFace === t.predictedFace;
                    return (
                      <div
                        key={t.id}
                        className="flex items-center justify-between border border-[#22262E] bg-[#121418] px-2 py-1 rounded-[2px]"
                      >
                        <span className="text-[#7C8494]">
                          {t.captureFps}fps • PRED {t.predictedFace} ({t.confidenceScore}%)
                        </span>
                        <span
                          className={
                            t.actualFace === null
                              ? 'text-[#7C8494]'
                              : hit
                                ? 'text-[#10B981]'
                                : 'text-[#EF4444]'
                          }
                        >
                          {t.actualFace === null ? 'PENDING' : hit ? 'HIT' : 'MISS'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
