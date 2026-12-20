import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FolderOpen, Play, Square } from 'lucide-react';
import { CoinViewport } from './components/CoinViewport';
import {
  CAPTURE_FPS_OPTIONS,
  COIN_PRESETS,
  DEFAULT_CV_CONFIG,
  DEFAULT_SYNTHETIC_CONFIG,
} from './constants/coins';
import {
  computeKinematicsPrediction,
  createIdlePrediction,
  createTrackedSample,
} from './physics/kinematics';
import { DeterministicCoinSimulator } from './simulator/coinSimulator';
import type {
  CalibrationState,
  CaptureFps,
  CoinFace,
  CvFrameTelemetry,
  InputSourceMode,
  KinematicsPrediction,
  TrackedSample,
  WorkerInitStatus,
  WorkerOutboundMessage,
} from './types/kinematics';

const CANVAS_WIDTH = 720;
const CANVAS_HEIGHT = 540;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function seekVideoTo(video: HTMLVideoElement, targetSec: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const clamped = Math.max(0, Math.min(video.duration || targetSec, targetSec));
    if (Math.abs(video.currentTime - clamped) < 0.0005 && video.readyState >= 2) {
      resolve();
      return;
    }
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('Failed to seek video frame'));
    };
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);
    video.currentTime = clamped;
  });
}

export const App: React.FC = () => {
  const [sourceMode, setSourceMode] = useState<InputSourceMode>('synthetic');
  const [frameSize, setFrameSize] = useState<{ width: number; height: number }>({
    width: CANVAS_WIDTH,
    height: CANVAS_HEIGHT,
  });

  const [calibration, setCalibration] = useState<CalibrationState>({
    coinPresetId: COIN_PRESETS[0].id,
    coinDiameterMm: COIN_PRESETS[0].diameterMm,
    captureFps: 240,
    videoTiming: 'slowmo-30fps',
    catchPlaneNormalizedY: 0.84,
    initialFace: 'HEADS',
  });

  const [workerStatus, setWorkerStatus] = useState<WorkerInitStatus>('booting');
  const [workerError, setWorkerError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [isPlayingSlow, setIsPlayingSlow] = useState<boolean>(false);
  const [videoName, setVideoName] = useState<string | null>(null);

  const [samples, setSamples] = useState<TrackedSample[]>([]);
  const [activeSampleIndex, setActiveSampleIndex] = useState<number>(-1);
  const [prediction, setPrediction] = useState<KinematicsPrediction>(() =>
    createIdlePrediction('HEADS', 240)
  );

  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);
  const hiddenVideoRef = useRef<HTMLVideoElement>(null);
  const videoUrlRef = useRef<string | null>(null);
  const workerRef = useRef<Worker | null>(null);

  const pendingTelemetryResolveRef = useRef<((tel: CvFrameTelemetry) => void) | null>(null);
  const pendingTelemetryRejectRef = useRef<((err: Error) => void) | null>(null);

  const analysisRunIdRef = useRef<number>(0);
  const slowPlayRunIdRef = useRef<number>(0);
  const stepFrameIndexRef = useRef<number>(0);
  const launchOffsetSecRef = useRef<number | null>(null);
  const pendingVideoAutoRunRef = useRef<boolean>(false);

  const samplesRef = useRef<TrackedSample[]>([]);
  const predictionRef = useRef<KinematicsPrediction>(prediction);
  const calibrationRef = useRef<CalibrationState>(calibration);
  calibrationRef.current = calibration;

  const frameSizeRef = useRef(frameSize);
  frameSizeRef.current = frameSize;

  const sourceModeRef = useRef<InputSourceMode>(sourceMode);
  sourceModeRef.current = sourceMode;

  const simulatorRef = useRef<DeterministicCoinSimulator>(
    new DeterministicCoinSimulator(
      CANVAS_WIDTH,
      CANVAS_HEIGHT,
      0.84,
      COIN_PRESETS[0].diameterMm,
      DEFAULT_SYNTHETIC_CONFIG
    )
  );

  useEffect(() => {
    const worker = new Worker(new URL('./workers/cvWorker.ts', import.meta.url), {
      type: 'classic',
    });
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
      const msg = event.data;
      if (msg.type === 'STATUS') {
        setWorkerStatus(msg.status);
        if (msg.status === 'error') setWorkerError(msg.detail);
        else if (msg.status === 'ready') setWorkerError(null);
        return;
      }
      if (msg.type === 'TELEMETRY') {
        const resolve = pendingTelemetryResolveRef.current;
        pendingTelemetryResolveRef.current = null;
        pendingTelemetryRejectRef.current = null;
        resolve?.(msg.telemetry);
        return;
      }
      if (msg.type === 'ERROR') {
        setWorkerStatus('error');
        setWorkerError(msg.message);
        const reject = pendingTelemetryRejectRef.current;
        pendingTelemetryResolveRef.current = null;
        pendingTelemetryRejectRef.current = null;
        reject?.(new Error(msg.message));
      }
    };

    worker.onerror = (err) => {
      setWorkerStatus('error');
      setWorkerError(err.message || 'OpenCV worker error');
    };

    worker.postMessage({ type: 'INIT' });

    return () => {
      analysisRunIdRef.current++;
      slowPlayRunIdRef.current++;
      worker.terminate();
      workerRef.current = null;
      if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
    };
  }, []);

  useEffect(() => {
    simulatorRef.current.updateConfig({
      ...DEFAULT_SYNTHETIC_CONFIG,
      initialFace: calibration.initialFace,
    });
    simulatorRef.current.updateGeometry(
      calibration.catchPlaneNormalizedY,
      calibration.coinDiameterMm
    );
  }, [calibration.initialFace, calibration.catchPlaneNormalizedY, calibration.coinDiameterMm]);

  const sendBackgroundBuffer = useCallback((img: ImageData) => {
    workerRef.current?.postMessage(
      {
        type: 'SET_BACKGROUND',
        frameId: 0,
        width: img.width,
        height: img.height,
        buffer: img.data.buffer,
      },
      [img.data.buffer]
    );
  }, []);

  const prepareSynthPreviewAndBg = useCallback(() => {
    const canvas = sourceCanvasRef.current;
    if (!canvas) return;
    if (canvas.width !== CANVAS_WIDTH || canvas.height !== CANVAS_HEIGHT) {
      canvas.width = CANVAS_WIDTH;
      canvas.height = CANVAS_HEIGHT;
    }
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    simulatorRef.current.renderBackground(ctx);
    sendBackgroundBuffer(ctx.getImageData(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT));
    const frame0 = simulatorRef.current.evaluateFrame(0, calibrationRef.current.captureFps);
    simulatorRef.current.renderFrame(ctx, frame0);
  }, [sendBackgroundBuffer]);

  useEffect(() => {
    if (workerStatus === 'ready' && sourceMode === 'synthetic' && samplesRef.current.length === 0) {
      prepareSynthPreviewAndBg();
    }
  }, [workerStatus, sourceMode, prepareSynthPreviewAndBg]);

  const processCanvasFrameInWorker = useCallback(
    (frameId: number, timestampSec: number): Promise<CvFrameTelemetry> => {
      return new Promise((resolve, reject) => {
        const canvas = sourceCanvasRef.current;
        const worker = workerRef.current;
        if (!canvas || !worker) {
          reject(new Error('Canvas or OpenCV worker unavailable'));
          return;
        }
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          reject(new Error('2D context unavailable'));
          return;
        }
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        pendingTelemetryResolveRef.current = resolve;
        pendingTelemetryRejectRef.current = reject;

        worker.postMessage(
          {
            type: 'PROCESS_FRAME',
            frameId,
            timestampSec,
            width: canvas.width,
            height: canvas.height,
            buffer: img.data.buffer,
            config: DEFAULT_CV_CONFIG,
          },
          [img.data.buffer]
        );
      });
    },
    []
  );

  const ingestTelemetrySample = useCallback(
    (tel: CvFrameTelemetry, frameIndex: number, videoTimeSec: number) => {
      if (!tel.detection.found) return;

      const cal = calibrationRef.current;
      const fSize = frameSizeRef.current;
      const catchY = cal.catchPlaneNormalizedY * fSize.height;

      const prevMaxMajor = samplesRef.current.reduce(
        (m, s) => Math.max(m, s.majorAxisPx),
        tel.detection.majorAxisPx
      );
      const estScale =
        prevMaxMajor > 4 ? cal.coinDiameterMm / 1000 / prevMaxMajor : 0.00055;

      if (launchOffsetSecRef.current === null) {
        launchOffsetSecRef.current = tel.timestampSec;
      }
      const flightTSec = Math.max(0, tel.timestampSec - launchOffsetSecRef.current);

      const nextSample = createTrackedSample(
        tel.frameId,
        frameIndex,
        videoTimeSec,
        flightTSec,
        tel.detection,
        estScale,
        catchY
      );

      const updated = [...samplesRef.current, nextSample];
      const {
        prediction: nextPred,
        crossingIndices,
        cutoffIndices,
      } = computeKinematicsPrediction(updated, cal, fSize.width, fSize.height);

      const annotated = updated.map((s) => ({
        ...s,
        isHalfFlipCrossing: crossingIndices.has(s.id),
        usedInCutoff: cutoffIndices.has(s.id),
      }));

      samplesRef.current = annotated;
      predictionRef.current = nextPred;
      setSamples(annotated);
      setActiveSampleIndex(annotated.length - 1);
      setPrediction(nextPred);
    },
    []
  );

  const resetRun = useCallback(
    (targetMode?: InputSourceMode) => {
      const mode = targetMode ?? sourceModeRef.current;
      analysisRunIdRef.current++;
      slowPlayRunIdRef.current++;
      stepFrameIndexRef.current = 0;
      launchOffsetSecRef.current = null;
      setIsAnalyzing(false);
      setIsPlayingSlow(false);
      samplesRef.current = [];
      setSamples([]);
      setActiveSampleIndex(-1);

      const idle = createIdlePrediction(
        calibrationRef.current.initialFace,
        calibrationRef.current.captureFps
      );
      predictionRef.current = idle;
      setPrediction(idle);

      if (mode === 'synthetic') {
        setFrameSize({ width: CANVAS_WIDTH, height: CANVAS_HEIGHT });
        prepareSynthPreviewAndBg();
      }
    },
    [prepareSynthPreviewAndBg]
  );

  const executeStepForMode = useCallback(
    async (mode: InputSourceMode): Promise<boolean> => {
      const canvas = sourceCanvasRef.current;
      if (!canvas) return true;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return true;

      const cal = calibrationRef.current;

      if (mode === 'synthetic') {
        const idx = stepFrameIndexRef.current;
        const state = simulatorRef.current.evaluateFrame(idx, cal.captureFps);
        simulatorRef.current.renderFrame(ctx, state);
        const tel = await processCanvasFrameInWorker(idx + 1, state.tSec);
        ingestTelemetrySample(tel, idx, state.tSec);
        stepFrameIndexRef.current = idx + 1;
        return state.finished;
      }

      const video = hiddenVideoRef.current;
      const duration = video?.duration;
      if (!video || !duration || !Number.isFinite(duration)) return true;

      const idx = stepFrameIndexRef.current + 1;
      const videoDt = cal.videoTiming === 'slowmo-30fps' ? 1 / 30 : 1 / cal.captureFps;
      const targetVideoSec = idx * videoDt;
      if (targetVideoSec > duration) return true;

      await seekVideoTo(video, targetVideoSec);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const physicalTimeSec = idx / cal.captureFps;
      const tel = await processCanvasFrameInWorker(idx, physicalTimeSec);
      ingestTelemetrySample(tel, idx, targetVideoSec);
      stepFrameIndexRef.current = idx;

      return targetVideoSec + videoDt > duration;
    },
    [processCanvasFrameInWorker, ingestTelemetrySample]
  );

  const runAnalysisSequence = useCallback(
    async (mode: InputSourceMode) => {
      if (workerStatus !== 'ready' || isAnalyzing) return;
      setSourceMode(mode);
      sourceModeRef.current = mode;
      resetRun(mode);

      const runId = ++analysisRunIdRef.current;
      setIsAnalyzing(true);

      try {
        if (mode === 'slowmo-video') {
          const video = hiddenVideoRef.current;
          const canvas = sourceCanvasRef.current;
          if (video && canvas && video.readyState >= 2) {
            await seekVideoTo(video, 0);
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              sendBackgroundBuffer(ctx.getImageData(0, 0, canvas.width, canvas.height));
            }
          }
        }

        let finished = false;
        while (!finished && analysisRunIdRef.current === runId) {
          finished = await executeStepForMode(mode);
          if (!finished) {
            await sleep(DEFAULT_SYNTHETIC_CONFIG.stepDelayMs);
          }
        }
      } finally {
        if (analysisRunIdRef.current === runId) {
          setIsAnalyzing(false);
        }
      }
    },
    [workerStatus, isAnalyzing, resetRun, executeStepForMode, sendBackgroundBuffer]
  );

  const handleUploadVideo = useCallback(
    async (file: File) => {
      setSourceMode('slowmo-video');
      sourceModeRef.current = 'slowmo-video';
      setWorkerError(null);
      resetRun('slowmo-video');
      setVideoName(file.name);

      if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
      const url = URL.createObjectURL(file);
      videoUrlRef.current = url;

      const video = hiddenVideoRef.current;
      if (!video) return;

      try {
        video.src = url;
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            cleanup();
            reject(new Error('Timed out decoding video'));
          }, 12000);
          const onLoaded = () => {
            cleanup();
            resolve();
          };
          const onErr = () => {
            cleanup();
            reject(new Error('Unsupported video format (use MP4 or WebM)'));
          };
          const cleanup = () => {
            clearTimeout(timer);
            video.removeEventListener('loadeddata', onLoaded);
            video.removeEventListener('canplay', onLoaded);
            video.removeEventListener('error', onErr);
          };
          video.addEventListener('loadeddata', onLoaded);
          video.addEventListener('canplay', onLoaded);
          video.addEventListener('error', onErr);
          video.load();
        });

        await seekVideoTo(video, 0);

        const rawW = video.videoWidth || CANVAS_WIDTH;
        const rawH = video.videoHeight || CANVAS_HEIGHT;
        const scale = Math.min(1, 720 / Math.max(rawW, rawH));
        const vw = Math.max(64, Math.round(rawW * scale));
        const vh = Math.max(64, Math.round(rawH * scale));

        const canvas = sourceCanvasRef.current;
        if (canvas) {
          if (canvas.width !== vw || canvas.height !== vh) {
            canvas.width = vw;
            canvas.height = vh;
          }
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, vw, vh);
            sendBackgroundBuffer(ctx.getImageData(0, 0, vw, vh));
          }
        }
        setFrameSize({ width: vw, height: vh });

        if (workerStatus === 'ready') {
          await runAnalysisSequence('slowmo-video');
        } else {
          pendingVideoAutoRunRef.current = true;
        }
      } catch (err) {
        setWorkerError(err instanceof Error ? err.message : 'Failed to load video');
      }
    },
    [resetRun, sendBackgroundBuffer, workerStatus, runAnalysisSequence]
  );

  useEffect(() => {
    if (workerStatus === 'ready' && pendingVideoAutoRunRef.current && sourceMode === 'slowmo-video') {
      pendingVideoAutoRunRef.current = false;
      void runAnalysisSequence('slowmo-video');
    }
  }, [workerStatus, sourceMode, runAnalysisSequence]);

  const renderScrubbedFrame = useCallback(async (idx: number) => {
    const list = samplesRef.current;
    if (idx < 0 || idx >= list.length) return;
    const sample = list[idx];
    setActiveSampleIndex(idx);

    const canvas = sourceCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    if (sourceModeRef.current === 'synthetic') {
      const state = simulatorRef.current.evaluateFrame(
        sample.frameIndex,
        calibrationRef.current.captureFps
      );
      simulatorRef.current.renderFrame(ctx, state);
      return;
    }

    const video = hiddenVideoRef.current;
    if (video && video.readyState >= 2) {
      await seekVideoTo(video, sample.videoTimeSec);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    }
  }, []);

  const handleToggleSlowPlay = useCallback(async () => {
    if (isPlayingSlow) {
      slowPlayRunIdRef.current++;
      setIsPlayingSlow(false);
      return;
    }
    const list = samplesRef.current;
    if (list.length < 2 || isAnalyzing) return;

    const playId = ++slowPlayRunIdRef.current;
    setIsPlayingSlow(true);

    let cursor =
      activeSampleIndex >= list.length - 1 || activeSampleIndex < 0 ? 0 : activeSampleIndex;
    const delayMs = Math.max(40, Math.round(1000 / (calibrationRef.current.captureFps * 0.1)));

    try {
      while (cursor < samplesRef.current.length && slowPlayRunIdRef.current === playId) {
        await renderScrubbedFrame(cursor);
        cursor++;
        if (cursor < samplesRef.current.length && slowPlayRunIdRef.current === playId) {
          await sleep(delayMs);
        }
      }
    } finally {
      if (slowPlayRunIdRef.current === playId) {
        setIsPlayingSlow(false);
      }
    }
  }, [isPlayingSlow, isAnalyzing, activeSampleIndex, renderScrubbedFrame]);

  // Simple native SVG aspect-ratio plot
  const svgW = 320;
  const svgH = 110;
  const pad = 12;
  const maxT = Math.max(
    0.45,
    prediction.tCatchSec ?? 0,
    samples.length > 0 ? samples[samples.length - 1].tSec : 0.45
  );
  const mapX = (t: number) => pad + Math.max(0, Math.min(1, t / maxT)) * (svgW - pad * 2);
  const mapY = (r: number) => pad + (1 - Math.max(0, Math.min(1, r))) * (svgH - pad * 2);
  const cutoffX = prediction.cutoffTimeSec !== null ? mapX(prediction.cutoffTimeSec) : null;
  const ratioPath = samples
    .map((s, i) => `${i === 0 ? 'M' : 'L'} ${mapX(s.tSec).toFixed(1)} ${mapY(s.aspectRatio).toFixed(1)}`)
    .join(' ');

  const hasError = workerStatus === 'error' || workerError !== null;
  const conf = prediction.confidence;

  return (
    <div className="min-h-screen bg-[#0B0C0E] text-[#E8EAED]">
      <video
        ref={hiddenVideoRef}
        playsInline
        muted
        preload="auto"
        className="pointer-events-none fixed left-0 top-0 h-[2px] w-[2px] opacity-[0.001]"
      />

      {/* Minimal Header */}
      <header className="border-b border-[#22262E] bg-[#121418]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex items-center gap-3">
            <span className="font-mono text-sm font-semibold tracking-wider text-[#E8EAED]">
              COIN.KINEMATICS
            </span>
            <span
              className={`font-mono text-xs ${
                hasError
                  ? 'text-[#EF4444]'
                  : isAnalyzing
                    ? 'text-[#F59E0B]'
                    : workerStatus === 'ready'
                      ? 'text-[#10B981]'
                      : 'text-[#7C8494]'
              }`}
            >
              ●{' '}
              {hasError
                ? workerError ?? 'WASM Error'
                : isAnalyzing
                  ? 'Analyzing...'
                  : workerStatus === 'ready'
                    ? 'OpenCV Ready'
                    : 'Loading OpenCV...'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
            <select
              value={calibration.captureFps}
              onChange={(e) =>
                setCalibration((prev) => ({
                  ...prev,
                  captureFps: parseInt(e.target.value, 10) as CaptureFps,
                }))
              }
              className="border border-[#22262E] bg-[#0B0C0E] px-2 py-1 text-[#E8EAED] rounded-[2px]"
              title="Capture FPS"
            >
              {CAPTURE_FPS_OPTIONS.map((fps) => (
                <option key={fps} value={fps}>
                  {fps} fps
                </option>
              ))}
            </select>

            <select
              value={calibration.coinPresetId}
              onChange={(e) => {
                const preset = COIN_PRESETS.find((p) => p.id === e.target.value);
                if (preset) {
                  setCalibration((prev) => ({
                    ...prev,
                    coinPresetId: preset.id,
                    coinDiameterMm: preset.diameterMm,
                  }));
                }
              }}
              className="border border-[#22262E] bg-[#0B0C0E] px-2 py-1 text-[#E8EAED] rounded-[2px]"
              title="Coin Diameter"
            >
              {COIN_PRESETS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label} ({c.diameterMm}mm)
                </option>
              ))}
            </select>

            <select
              value={calibration.initialFace}
              onChange={(e) =>
                setCalibration((prev) => ({
                  ...prev,
                  initialFace: e.target.value as CoinFace,
                }))
              }
              className="border border-[#22262E] bg-[#0B0C0E] px-2 py-1 text-[#E8EAED] rounded-[2px]"
              title="Initial Face Up"
            >
              <option value="HEADS">Start: Heads</option>
              <option value="TAILS">Start: Tails</option>
            </select>

            <label className="flex cursor-pointer items-center gap-1.5 border border-[#22262E] bg-[#0B0C0E] px-3 py-1 text-[#E8EAED] hover:border-[#7C8494] rounded-[2px]">
              <FolderOpen className="h-3.5 w-3.5 text-[#7C8494]" />
              <span>{videoName ? 'Change Video' : 'Load Video'}</span>
              <input
                type="file"
                accept="video/mp4,video/webm,video/quicktime,video/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleUploadVideo(file);
                  e.target.value = '';
                }}
              />
            </label>

            {isAnalyzing ? (
              <button
                type="button"
                onClick={() => {
                  analysisRunIdRef.current++;
                  setIsAnalyzing(false);
                }}
                className="flex items-center gap-1.5 border border-[#EF4444]/60 bg-[#EF4444]/15 px-3 py-1 font-semibold text-[#EF4444] rounded-[2px]"
              >
                <Square className="h-3 w-3 fill-current" />
                Stop
              </button>
            ) : (
              <button
                type="button"
                disabled={workerStatus !== 'ready'}
                onClick={() => void runAnalysisSequence('synthetic')}
                className="flex items-center gap-1.5 border border-[#F59E0B]/60 bg-[#F59E0B]/15 px-3 py-1 font-semibold text-[#F59E0B] hover:bg-[#F59E0B]/25 disabled:opacity-40 rounded-[2px]"
              >
                <Play className="h-3 w-3 fill-current" />
                Run 240fps Demo
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Clean 2-Column Main Content */}
      <main className="mx-auto grid max-w-6xl grid-cols-1 gap-4 p-4 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <CoinViewport
            sourceCanvasRef={sourceCanvasRef}
            frameWidth={frameSize.width}
            frameHeight={frameSize.height}
            samples={samples}
            activeSampleIndex={activeSampleIndex}
            prediction={prediction}
            calibration={calibration}
            isAnalyzing={isAnalyzing}
            isPlayingSlow={isPlayingSlow}
            onChangeCatchPlane={(normalizedY) =>
              setCalibration((prev) => ({ ...prev, catchPlaneNormalizedY: normalizedY }))
            }
            onScrubIndex={(idx) => {
              slowPlayRunIdRef.current++;
              setIsPlayingSlow(false);
              void renderScrubbedFrame(idx);
            }}
            onToggleSlowPlay={() => void handleToggleSlowPlay()}
            onReset={() => resetRun()}
          />
          {videoName && (
            <div className="mt-2 flex items-center justify-between font-mono text-xs text-[#7C8494]">
              <span>Loaded clip: {videoName}</span>
              <button
                type="button"
                disabled={isAnalyzing || workerStatus !== 'ready'}
                onClick={() => void runAnalysisSequence('slowmo-video')}
                className="text-[#10B981] underline hover:text-[#E8EAED] disabled:opacity-40"
              >
                Re-analyze video
              </button>
            </div>
          )}
        </div>

        {/* Simple Result Card */}
        <div className="flex flex-col gap-3 lg:col-span-4">
          <div className="border border-[#22262E] bg-[#121418] p-4 rounded-[4px]">
            <div className="micro-label">PREDICTION (FIRST 35% OF FLIGHT)</div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="font-mono text-3xl font-bold text-[#E8EAED]">
                {prediction.totalSampleCount === 0 ? '—' : prediction.predictedFace}
              </span>
              <span
                className={`font-mono text-lg font-bold tabular-nums ${
                  prediction.totalSampleCount === 0
                    ? 'text-[#7C8494]'
                    : conf.lowNyquistWarning
                      ? 'text-[#EF4444]'
                      : 'text-[#10B981]'
                }`}
              >
                {prediction.totalSampleCount === 0 ? '0%' : `${conf.totalScore}%`}
              </span>
            </div>

            {prediction.totalSampleCount > 0 && conf.lowNyquistWarning && (
              <p className="mt-2 font-mono text-[11px] text-[#EF4444]">
                Low FPS warning: Nyquist margin &lt; 6x ({conf.nyquistMargin?.toFixed(1) ?? '?'}x)
              </p>
            )}
            {prediction.wobbleFlag && (
              <p className="mt-2 font-mono text-[11px] text-[#F59E0B]">
                Diaconis wobble detected (r &ge; 0.35)
              </p>
            )}

            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-[#22262E] pt-3 font-mono text-xs tabular-nums">
              <div>
                <div className="micro-label">SPIN RATE</div>
                <div className="mt-0.5 text-sm font-semibold text-[#E8EAED]">
                  {prediction.flipHz !== null ? `${prediction.flipHz.toFixed(1)} Hz` : '—'}
                </div>
              </div>
              <div>
                <div className="micro-label">LAUNCH V_Y</div>
                <div className="mt-0.5 text-sm font-semibold text-[#E8EAED]">
                  {prediction.vyMetersPerSec !== null
                    ? `${prediction.vyMetersPerSec.toFixed(2)} m/s`
                    : '—'}
                </div>
              </div>
              <div>
                <div className="micro-label">FLIGHT TIME</div>
                <div className="mt-0.5 text-sm font-semibold text-[#E8EAED]">
                  {prediction.tCatchSec !== null
                    ? `${(prediction.tCatchSec * 1000).toFixed(0)} ms`
                    : '—'}
                </div>
              </div>
              <div>
                <div className="micro-label">HALF-TURNS</div>
                <div className="mt-0.5 text-sm font-semibold text-[#F59E0B]">
                  {prediction.predictedHalfTurnsN !== null ? prediction.predictedHalfTurnsN : '—'}
                </div>
              </div>
            </div>
          </div>

          <div className="border border-[#22262E] bg-[#121418] p-4 rounded-[4px]">
            <div className="mb-2 flex items-center justify-between">
              <span className="micro-label">ASPECT RATIO b/a</span>
              <span className="font-mono text-[11px] tabular-nums text-[#F59E0B]">
                {prediction.observedCrossings} crossings
              </span>
            </div>
            <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full border border-[#22262E] bg-[#0B0C0E] rounded-[2px]">
              {cutoffX !== null && (
                <>
                  <rect
                    x={pad}
                    y={pad}
                    width={Math.max(0, cutoffX - pad)}
                    height={svgH - pad * 2}
                    fill="rgba(16, 185, 129, 0.08)"
                  />
                  <line
                    x1={cutoffX}
                    y1={pad}
                    x2={cutoffX}
                    y2={svgH - pad}
                    stroke="#10B981"
                    strokeDasharray="3 2"
                  />
                </>
              )}
              {ratioPath && (
                <path d={ratioPath} fill="none" stroke="#E8EAED" strokeWidth="1.6" />
              )}
              {samples
                .filter((s) => s.isHalfFlipCrossing)
                .map((s) => (
                  <circle
                    key={s.id}
                    cx={mapX(s.tSec)}
                    cy={mapY(s.aspectRatio)}
                    r="2.8"
                    fill="#F59E0B"
                  />
                ))}
            </svg>
          </div>
        </div>
      </main>
    </div>
  );
};

export default App;
