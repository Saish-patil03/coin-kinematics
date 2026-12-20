import React from 'react';
import type { KinematicsPrediction, TrackedSample } from '../types/kinematics';

interface TelemetryChartsProps {
  samples: TrackedSample[];
  prediction: KinematicsPrediction;
}

export const TelemetryCharts: React.FC<TelemetryChartsProps> = ({ samples, prediction }) => {
  const width = 360;
  const height = 148;
  const padL = 36;
  const padR = 12;
  const padT = 14;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxT = Math.max(
    0.45,
    prediction.totalFlightSec ?? 0,
    samples.length > 0 ? samples[samples.length - 1].tSec : 0.45
  );

  // 1. Height Trajectory y(t) chart
  const maxHeightCm = Math.max(
    25,
    ...(samples.map((s) => s.heightMeters * 100)),
    (prediction.apexHeightMeters ?? 0) * 100 * 1.15
  );

  const mapX = (t: number) => padL + Math.max(0, Math.min(1, t / maxT)) * plotW;
  const mapHeightY = (cm: number) =>
    padT + plotH - Math.max(0, Math.min(1, cm / maxHeightCm)) * plotH;

  const heightObservedPath = samples
    .map((s, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(s.tSec).toFixed(1)} ${mapHeightY(s.heightMeters * 100).toFixed(1)}`)
    .join(' ');

  // 2. Aspect Ratio b/a chart
  const mapRatioY = (r: number) => padT + plotH - Math.max(0, Math.min(1, r)) * plotH;
  const ratioPath = samples
    .map((s, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(s.tSec).toFixed(1)} ${mapRatioY(s.aspectRatio).toFixed(1)}`)
    .join(' ');

  const precessionFloor =
    prediction.precessionAngleDeg !== null
      ? Math.sin((prediction.precessionAngleDeg * Math.PI) / 180)
      : null;

  // 3. Probability Evolution chart
  const probHistory = prediction.probabilityHistory;
  const probHeadsPath = probHistory
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(p.tSec).toFixed(1)} ${mapRatioY(p.pHeads).toFixed(1)}`)
    .join(' ');
  const probTailsPath = probHistory
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(p.tSec).toFixed(1)} ${mapRatioY(p.pTails).toFixed(1)}`)
    .join(' ');

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
      {/* Altitude Trajectory */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-200">Vertical Trajectory h(t)</span>
          <span className="font-mono text-[11px] text-cyan-300 tabular-nums">
            Apex: {prediction.apexHeightMeters !== null ? `${(prediction.apexHeightMeters * 100).toFixed(1)} cm` : '—'}
          </span>
        </div>
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto overflow-visible">
          <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="#334155" strokeWidth="1" />
          <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="#334155" strokeWidth="1" />
          <line x1={padL} y1={padT + plotH * 0.5} x2={padL + plotW} y2={padT + plotH * 0.5} stroke="#1e293b" strokeDasharray="3 3" />
          <text x={4} y={padT + 8} fill="#94a3b8" fontSize="9.5" fontFamily="monospace">
            {Math.round(maxHeightCm)}cm
          </text>
          <text x={4} y={padT + plotH} fill="#94a3b8" fontSize="9.5" fontFamily="monospace">
            0cm
          </text>
          <text x={padL + plotW - 34} y={height - 5} fill="#94a3b8" fontSize="9.5" fontFamily="monospace">
            {maxT.toFixed(2)}s
          </text>
          {heightObservedPath && (
            <path d={heightObservedPath} fill="none" stroke="#22d3ee" strokeWidth="2.2" strokeLinecap="round" />
          )}
          {samples.map((s) => (
            <circle
              key={s.id}
              cx={mapX(s.tSec)}
              cy={mapHeightY(s.heightMeters * 100)}
              r={s.isHalfFlipCrossing ? 3.5 : 2}
              fill={s.isHalfFlipCrossing ? '#fbbf24' : '#38bdf8'}
            />
          ))}
        </svg>
      </div>

      {/* Aspect Ratio b/a */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-200">Ellipse Ratio b/a = |cos θ(t)|</span>
          <span className="font-mono text-[11px] text-amber-300 tabular-nums">
            Half-Flips: {prediction.observedHalfFlips}
          </span>
        </div>
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto overflow-visible">
          <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="#334155" strokeWidth="1" />
          <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="#334155" strokeWidth="1" />
          <line x1={padL} y1={padT + plotH * 0.5} x2={padL + plotW} y2={padT + plotH * 0.5} stroke="#1e293b" strokeDasharray="3 3" />
          {precessionFloor !== null && (
            <line
              x1={padL}
              y1={mapRatioY(precessionFloor)}
              x2={padL + plotW}
              y2={mapRatioY(precessionFloor)}
              stroke="#f59e0b"
              strokeOpacity="0.45"
              strokeDasharray="4 3"
            />
          )}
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

      {/* Probability Evolution */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-200">Posterior P(HEADS) vs P(TAILS)</span>
          <div className="flex items-center gap-2 font-mono text-[10.5px]">
            <span className="text-amber-300">● H</span>
            <span className="text-slate-300">● T</span>
          </div>
        </div>
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto overflow-visible">
          <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="#334155" strokeWidth="1" />
          <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="#334155" strokeWidth="1" />
          <line x1={padL} y1={padT + plotH * 0.5} x2={padL + plotW} y2={padT + plotH * 0.5} stroke="#334155" strokeDasharray="3 3" />
          <text x={2} y={padT + 8} fill="#94a3b8" fontSize="9.5" fontFamily="monospace">
            100%
          </text>
          <text x={6} y={padT + plotH * 0.5 + 3} fill="#94a3b8" fontSize="9.5" fontFamily="monospace">
            50%
          </text>
          <text x={12} y={padT + plotH} fill="#94a3b8" fontSize="9.5" fontFamily="monospace">
            0%
          </text>
          <text x={padL + plotW - 34} y={height - 5} fill="#94a3b8" fontSize="9.5" fontFamily="monospace">
            {maxT.toFixed(2)}s
          </text>
          {probTailsPath && (
            <path d={probTailsPath} fill="none" stroke="#94a3b8" strokeWidth="1.9" strokeLinecap="round" />
          )}
          {probHeadsPath && (
            <path d={probHeadsPath} fill="none" stroke="#fbbf24" strokeWidth="2.2" strokeLinecap="round" />
          )}
        </svg>
      </div>
    </div>
  );
};
