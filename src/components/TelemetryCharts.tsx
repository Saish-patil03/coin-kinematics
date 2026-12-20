import React from 'react';
import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { WOBBLE_MIN_ASPECT_THRESHOLD } from '../constants/coins';
import type { KinematicsPrediction, TrackedSample } from '../types/kinematics';

interface TelemetryChartsProps {
  samples: TrackedSample[];
  prediction: KinematicsPrediction;
}

export const TelemetryCharts: React.FC<TelemetryChartsProps> = ({ samples, prediction }) => {
  const width = 380;
  const height = 152;
  const padL = 38;
  const padR = 14;
  const padT = 14;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxT = Math.max(
    0.45,
    prediction.tCatchSec ?? 0,
    samples.length > 0 ? samples[samples.length - 1].tSec : 0.45
  );

  const maxHeightCm = Math.max(
    25,
    ...samples.map((s) => s.heightMeters * 100),
    (prediction.apexHeightMeters ?? 0) * 100 * 1.15
  );

  const mapX = (t: number) => padL + Math.max(0, Math.min(1, t / maxT)) * plotW;
  const mapHeightY = (cm: number) =>
    padT + plotH - Math.max(0, Math.min(1, cm / maxHeightCm)) * plotH;
  const mapRatioY = (r: number) => padT + plotH - Math.max(0, Math.min(1, r)) * plotH;

  const cutoffX =
    prediction.cutoffTimeSec !== null ? mapX(prediction.cutoffTimeSec) : null;

  const cutoffSamples = samples.filter((s) => s.usedInCutoff);
  const heldOutSamples = samples.filter((s) => !s.usedInCutoff);

  const heightCutoffPath = cutoffSamples
    .map(
      (s, idx) =>
        `${idx === 0 ? 'M' : 'L'} ${mapX(s.tSec).toFixed(1)} ${mapHeightY(s.heightMeters * 100).toFixed(1)}`
    )
    .join(' ');

  const heightHeldOutPath =
    cutoffSamples.length > 0 && heldOutSamples.length > 0
      ? [cutoffSamples[cutoffSamples.length - 1], ...heldOutSamples]
          .map(
            (s, idx) =>
              `${idx === 0 ? 'M' : 'L'} ${mapX(s.tSec).toFixed(1)} ${mapHeightY(s.heightMeters * 100).toFixed(1)}`
          )
          .join(' ')
      : '';

  const ratioPath = samples
    .map(
      (s, idx) =>
        `${idx === 0 ? 'M' : 'L'} ${mapX(s.tSec).toFixed(1)} ${mapRatioY(s.aspectRatio).toFixed(1)}`
    )
    .join(' ');

  const conf = prediction.confidence;

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
      {/* 1. Trajectory h(t) & 35% Cutoff */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-200">Trajectory h(t) &amp; 35% Cutoff</span>
          <span className="font-mono text-[11px] text-cyan-300 tabular-nums">
            R²={prediction.parabolaPx ? prediction.parabolaPx.rSquared.toFixed(3) : '—'}
          </span>
        </div>
        <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full overflow-visible">
          {cutoffX !== null && (
            <>
              <rect
                x={padL}
                y={padT}
                width={Math.max(0, cutoffX - padL)}
                height={plotH}
                fill="rgba(34, 211, 238, 0.06)"
              />
              <line
                x1={cutoffX}
                y1={padT}
                x2={cutoffX}
                y2={padT + plotH}
                stroke="#22d3ee"
                strokeWidth="1.2"
                strokeDasharray="4 3"
              />
              <text
                x={Math.min(padL + plotW - 60, cutoffX + 3)}
                y={padT + 10}
                fill="#67e8f9"
                fontSize="9"
                fontFamily="monospace"
              >
                35% cutoff
              </text>
            </>
          )}
          <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="#334155" strokeWidth="1" />
          <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="#334155" strokeWidth="1" />
          <text x={3} y={padT + 8} fill="#94a3b8" fontSize="9.5" fontFamily="monospace">
            {Math.round(maxHeightCm)}cm
          </text>
          <text x={6} y={padT + plotH} fill="#94a3b8" fontSize="9.5" fontFamily="monospace">
            0cm
          </text>
          <text x={padL + plotW - 34} y={height - 5} fill="#94a3b8" fontSize="9.5" fontFamily="monospace">
            {maxT.toFixed(2)}s
          </text>
          {heightHeldOutPath && (
            <path
              d={heightHeldOutPath}
              fill="none"
              stroke="#64748b"
              strokeWidth="1.8"
              strokeDasharray="3 2"
            />
          )}
          {heightCutoffPath && (
            <path d={heightCutoffPath} fill="none" stroke="#22d3ee" strokeWidth="2.3" strokeLinecap="round" />
          )}
        </svg>
      </div>

      {/* 2. Aspect Ratio b/a & Wobble Line */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-200">Aspect Ratio r(t) = b/a</span>
          <span className="font-mono text-[11px] text-amber-300 tabular-nums">
            Crossings: {prediction.observedCrossings}
          </span>
        </div>
        <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full overflow-visible">
          {cutoffX !== null && (
            <line
              x1={cutoffX}
              y1={padT}
              x2={cutoffX}
              y2={padT + plotH}
              stroke="#22d3ee"
              strokeOpacity="0.6"
              strokeWidth="1"
              strokeDasharray="4 3"
            />
          )}
          {/* Diaconis wobble threshold r = 0.35 */}
          <line
            x1={padL}
            y1={mapRatioY(WOBBLE_MIN_ASPECT_THRESHOLD)}
            x2={padL + plotW}
            y2={mapRatioY(WOBBLE_MIN_ASPECT_THRESHOLD)}
            stroke="#f59e0b"
            strokeOpacity="0.5"
            strokeDasharray="4 3"
          />
          <text
            x={padL + 4}
            y={mapRatioY(WOBBLE_MIN_ASPECT_THRESHOLD) - 4}
            fill="#fbbf24"
            fontSize="8.5"
            fontFamily="monospace"
          >
            wobble floor 0.35
          </text>
          <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="#334155" strokeWidth="1" />
          <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="#334155" strokeWidth="1" />
          <text x={8} y={padT + 8} fill="#94a3b8" fontSize="9.5" fontFamily="monospace">
            1.0
          </text>
          <text x={8} y={padT + plotH} fill="#94a3b8" fontSize="9.5" fontFamily="monospace">
            0.0
          </text>
          <text x={padL + plotW - 34} y={height - 5} fill="#94a3b8" fontSize="9.5" fontFamily="monospace">
            {maxT.toFixed(2)}s
          </text>
          {ratioPath && (
            <path d={ratioPath} fill="none" stroke="#a78bfa" strokeWidth="2.1" strokeLinecap="round" />
          )}
          {samples
            .filter((s) => s.isHalfFlipCrossing)
            .map((s) => (
              <circle
                key={s.id}
                cx={mapX(s.tSec)}
                cy={mapRatioY(s.aspectRatio)}
                r={4}
                fill="#fbbf24"
                stroke="#020617"
                strokeWidth="1.2"
              />
            ))}
        </svg>
      </div>

      {/* 3. Transparent Physics Confidence Score Breakdown */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-xs">
        <div className="mb-2 flex items-center justify-between">
          <span className="font-semibold text-slate-200">Physics Confidence Breakdown</span>
          <span className="font-mono text-sm font-bold text-cyan-300 tabular-nums">
            {conf.totalScore}%
          </span>
        </div>

        <div className="space-y-1.5 font-mono text-[11px]">
          {[
            {
              label: 'Ellipse Residual',
              score: conf.ellipseScore,
              detail: `res ${conf.meanEllipseResidual.toFixed(3)}`,
              color: 'bg-cyan-400',
            },
            {
              label: 'Parabola Fit R²',
              score: conf.parabolaScore,
              detail: `R² ${conf.parabolaRSquared.toFixed(3)}`,
              color: 'bg-emerald-400',
            },
            {
              label: 'Nyquist Margin',
              score: conf.nyquistScore,
              detail: conf.nyquistMargin !== null ? `${conf.nyquistMargin.toFixed(1)}x` : '—',
              color: conf.lowNyquistWarning ? 'bg-amber-400' : 'bg-violet-400',
            },
            {
              label: 'Half-Int Margin',
              score: conf.boundaryScore,
              detail:
                conf.halfTurnContinuous !== null
                  ? `N=${conf.halfTurnContinuous.toFixed(2)}`
                  : '—',
              color: 'bg-amber-300',
            },
          ].map((row) => (
            <div key={row.label}>
              <div className="flex justify-between text-slate-300">
                <span>{row.label}</span>
                <span className="tabular-nums text-slate-400">
                  {row.detail} ({row.score.toFixed(0)}/25)
                </span>
              </div>
              <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-950">
                <div
                  className={`h-full ${row.color}`}
                  style={{ width: `${Math.max(0, Math.min(100, (row.score / 25) * 100))}%` }}
                />
              </div>
            </div>
          ))}
        </div>

        {conf.lowNyquistWarning ? (
          <div className="mt-2 flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-950/60 p-1.5 text-[10.5px] text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>
              Nyquist margin &lt; 6x ({conf.nyquistMargin ? `${conf.nyquistMargin.toFixed(1)}x` : 'low FPS'}). Use 120–240 fps capture to prevent aliasing.
            </span>
          </div>
        ) : (
          <div className="mt-2 flex items-center gap-1.5 text-[10.5px] text-emerald-300/90">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>Sampling satisfies &ge; 6x Nyquist margin for edge-on crossings.</span>
          </div>
        )}
      </div>
    </div>
  );
};
