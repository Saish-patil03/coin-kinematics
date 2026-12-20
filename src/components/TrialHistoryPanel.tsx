import React from 'react';
import { CheckCircle2, Download, History, Trash2, XCircle } from 'lucide-react';
import type { CoinFace, TrialRecord } from '../types/kinematics';

interface TrialHistoryPanelProps {
  trials: TrialRecord[];
  onSetActualFace: (id: string, face: CoinFace) => void;
  onClearHistory: () => void;
}

export const TrialHistoryPanel: React.FC<TrialHistoryPanelProps> = ({
  trials,
  onSetActualFace,
  onClearHistory,
}) => {
  const verified = trials.filter((t) => t.actualFace !== null);
  const hits = verified.filter((t) => t.actualFace === t.predictedFace).length;
  const accuracyPct = verified.length > 0 ? (hits / verified.length) * 100 : null;

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(trials, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `coin-kinematics-trials-${Date.now()}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-cyan-400" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            Logged Tosses &amp; 35%-Cutoff Accuracy
          </h2>
          {accuracyPct !== null && (
            <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300 tabular-nums">
              {hits}/{verified.length} ({accuracyPct.toFixed(1)}%)
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {trials.length > 0 && (
            <>
              <button
                type="button"
                onClick={exportJson}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
              >
                <Download className="h-3.5 w-3.5" />
                Export JSON
              </button>
              <button
                type="button"
                onClick={onClearHistory}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-rose-300 hover:bg-slate-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            </>
          )}
        </div>
      </div>

      {trials.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-800 bg-slate-950/60 py-5 text-center text-xs text-slate-400">
          No completed tosses logged yet. Click &ldquo;Run 240fps Toss&rdquo; or analyze an uploaded slow-motion video.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
                <th className="pb-2 pr-3">FPS</th>
                <th className="pb-2 pr-3">Start</th>
                <th className="pb-2 pr-3">Spin</th>
                <th className="pb-2 pr-3">Half-Turns N</th>
                <th className="pb-2 pr-3">35% Pred</th>
                <th className="pb-2 pr-3">ORB</th>
                <th className="pb-2 pr-3">Actual</th>
                <th className="pb-2">Match</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {trials.map((trial) => {
                const isHit = trial.actualFace !== null && trial.actualFace === trial.predictedFace;
                return (
                  <tr key={trial.id} className="text-slate-200">
                    <td className="py-2 pr-3 text-slate-400 tabular-nums">{trial.captureFps}</td>
                    <td className="py-2 pr-3">{trial.initialFace}</td>
                    <td className="py-2 pr-3 tabular-nums">
                      {trial.flipHz !== null ? `${trial.flipHz.toFixed(1)} Hz` : '—'}
                      {trial.wobbleFlag && (
                        <span className="ml-1 text-[10px] text-amber-300">(Wobble)</span>
                      )}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">
                      {trial.predictedHalfTurnsN !== null ? trial.predictedHalfTurnsN : '—'}
                    </td>
                    <td className="py-2 pr-3">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                          trial.predictedFace === 'HEADS'
                            ? 'bg-amber-500/20 text-amber-200'
                            : 'bg-slate-700 text-slate-100'
                        }`}
                      >
                        {trial.predictedFace} ({trial.confidenceScore}%)
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-violet-300">
                      {trial.orbVerifiedFace ?? '—'}
                    </td>
                    <td className="py-2 pr-3">
                      <div className="inline-flex gap-1">
                        {(['HEADS', 'TAILS'] as CoinFace[]).map((f) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => onSetActualFace(trial.id, f)}
                            className={`rounded px-1.5 py-0.5 text-[10.5px] transition ${
                              trial.actualFace === f
                                ? 'bg-cyan-500 font-bold text-slate-950'
                                : 'bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-slate-200'
                            }`}
                          >
                            {f[0]}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td className="py-2">
                      {trial.actualFace === null ? (
                        <span className="text-slate-500">Pending</span>
                      ) : isHit ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          HIT
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-400">
                          <XCircle className="h-3.5 w-3.5" />
                          MISS
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
