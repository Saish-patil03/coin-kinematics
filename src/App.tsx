import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Coins,
  Compass,
  Gauge,
  ShieldCheck,
  Sparkles,
  Timer,
} from 'lucide-react';
import { ControlSidebar } from './components/ControlSidebar';
import { TelemetryCharts } from './components/TelemetryCharts';
import { TrialHistoryPanel } from './components/TrialHistoryPanel';
import { VisionViewport } from './components/VisionViewport';
import {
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
  CoinFace,
  CvFrameTelemetry,
  InputSourceMode,
  KinematicsPrediction,
  OrbTemplateStatus,
  OrbVerificationResult,
  SyntheticConfig,
  TrackedSample,
  TrialRecord,
  WorkerOutboundMessage,
} from './types/kinematics';
import type { WorkerInitStatus } from './types/kinematics';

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

  const [synthConfig, setSynthConfig] = useState<SyntheticConfig>(DEFAULT_SYNTHETIC_CONFIG);
  const [workerStatus, setWorkerStatus] = useState<WorkerInitStatus>('booting');
  const [workerDetail, setWorkerDetail] = useState<string>('Initializing Web Worker...');
  const [opencvVersion, setOpencvVersion] = useState<string | null>(null);

  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [latestTelemetry, setLatestTelemetry] = useState<CvFrameTelemetry | null>(null);
  const [samples, setSamples] = useState<TrackedSample[]>([]);
  const [prediction, setPrediction] = useState<KinematicsPrediction>(() =>
    createIdlePrediction('HEADS', 240)
  );

  const [orbStatus, setOrbStatus] = useState<OrbTemplateStatus>({
    headsLoaded: false,
    tailsLoaded: false,
    headsKeypoints: 0,
    tailsKeypoints: 0,
  });
  const [orbResult, setOrbResult] = useState<OrbVerificationResult | null>(null);
  const [trials, setTrials] = useState<TrialRecord[]>([]);

  const [videoLoadedName, setVideoLoadedName] = useState<string | null>(null);
  const [videoDurationSec, setVideoDurationSec] = useState<number | null>(null);

  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);
  const hiddenVideoRef = useRef<HTMLVideoElement>(null);
  const videoUrlRef = useRef<string | null>(null);
  const workerRef = useRef<Worker | null>(null);

  const pendingTelemetryResolveRef = useRef<((tel: CvFrameTelemetry) => void) | null>(null);
  const pendingTelemetryRejectRef = useRef<((err: Error) => void) | null>(null);
  const pendingOrbResolveRef = useRef<((res: OrbVerificationResult) => void) | null>(null);

  const analysisRunIdRef = useRef<number>(0);
  const stepFrameIndexRef = useRef<number>(0);
  const launchOffsetSecRef = useRef<number | null>(null);
  const samplesRef = useRef<TrackedSample[]>([]);
  const predictionRef = useRef<KinematicsPrediction>(prediction);
  const calibrationRef = useRef<CalibrationState>(calibration);
  calibrationRef.current = calibration;

  const orbStatusRef = useRef<OrbTemplateStatus>(orbStatus);
  orbStatusRef.current = orbStatus;

  const synthConfigRef = useRef<SyntheticConfig>(synthConfig);
  synthConfigRef.current = synthConfig;

  const frameSizeRef = useRef(frameSize);
  frameSizeRef.current = frameSize;

  const simulatorRef = useRef<DeterministicCoinSimulator>(
    new DeterministicCoinSimulator(
      CANVAS_WIDTH,
      CANVAS_HEIGHT,
      0.84,
      COIN_PRESETS[0].diameterMm,
      DEFAULT_SYNTHETIC_CONFIG
    )
  );

  // Initialize dedicated OpenCV.js WASM Web Worker (src/workers/cvWorker.ts)
  useEffect(() => {
    const worker = new Worker(new URL('./workers/cvWorker.ts', import.meta.url));
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
      const msg = event.data;
      if (msg.type === 'STATUS') {
        setWorkerStatus(msg.status);
        setWorkerDetail(msg.detail);
        if (msg.opencvVersion) setOpencvVersion(msg.opencvVersion);
        return;
      }
      if (msg.type === 'TELEMETRY') {
        const resolve = pendingTelemetryResolveRef.current;
        pendingTelemetryResolveRef.current = null;
        pendingTelemetryRejectRef.current = null;
        resolve?.(msg.telemetry);
        return;
      }
      if (msg.type === 'ORB_TEMPLATE_ACK') {
        setOrbStatus(msg.templateStatus);
        return;
      }
      if (msg.type === 'ORB_RESULT') {
        setOrbResult(msg.result);
        const resolve = pendingOrbResolveRef.current;
        pendingOrbResolveRef.current = null;
        resolve?.(msg.result);
        return;
      }
      if (msg.type === 'ERROR') {
        setWorkerDetail(msg.message);
        const reject = pendingTelemetryRejectRef.current;
        pendingTelemetryResolveRef.current = null;
        pendingTelemetryRejectRef.current = null;
        reject?.(new Error(msg.message));
      }
    };

    worker.onerror = (err) => {
      setWorkerStatus('error');
      setWorkerDetail(err.message || 'Web Worker error');
    };

    worker.postMessage({ type: 'INIT' });

    return () => {
      analysisRunIdRef.current++;
      worker.terminate();
      workerRef.current = null;
      if (videoUrlRef.current) {
        URL.revokeObjectURL(videoUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {
    simulatorRef.current.updateConfig(synthConfig);
  }, [synthConfig]);

  useEffect(() => {
    simulatorRef.current.updateGeometry(
      calibration.catchPlaneNormalizedY,
      calibration.coinDiameterMm
    );
  }, [calibration.catchPlaneNormalizedY, calibration.coinDiameterMm]);

  const sendBackgroundBuffer = useCallback((img: ImageData) => {
    const worker = workerRef.current;
    if (!worker) return;
    worker.postMessage(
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
    const bgImg = ctx.getImageData(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    sendBackgroundBuffer(bgImg);

    const frame0 = simulatorRef.current.evaluateFrame(0, calibrationRef.current.captureFps);
    simulatorRef.current.renderFrame(ctx, frame0);
  }, [sendBackgroundBuffer]);

  // Seed clean Frame 0 synthetic background once OpenCV WASM becomes ready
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

  const verifyCurrentFrameWithOrb = useCallback((): Promise<OrbVerificationResult | null> => {
    return new Promise((resolve) => {
      const worker = workerRef.current;
      const canvas = sourceCanvasRef.current;
      if (!worker || !canvas || !orbStatusRef.current.headsLoaded || !orbStatusRef.current.tailsLoaded) {
        resolve(null);
        return;
      }
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        resolve(null);
        return;
      }
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const lastSample = samplesRef.current[samplesRef.current.length - 1];
      const maxAxis = predictionRef.current.maxMajorAxisPx ?? 56;
      const cropHint = lastSample
        ? { cx: lastSample.cxPx, cy: lastSample.cyPx, radiusPx: maxAxis * 0.5 }
        : undefined;

      pendingOrbResolveRef.current = resolve;
      worker.postMessage(
        {
          type: 'VERIFY_LANDED_ORB',
          width: canvas.width,
          height: canvas.height,
          buffer: img.data.buffer,
          cropHint,
        },
        [img.data.buffer]
      );
    });
  }, []);

  const ingestTelemetrySample = useCallback((tel: CvFrameTelemetry) => {
    setLatestTelemetry(tel);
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
    setPrediction(nextPred);
  }, []);

  const resetTracking = useCallback(() => {
    analysisRunIdRef.current++;
    stepFrameIndexRef.current = 0;
    launchOffsetSecRef.current = null;
    setIsAnalyzing(false);
    setOrbResult(null);
    samplesRef.current = [];
    setSamples([]);
    const idle = createIdlePrediction(
      calibrationRef.current.initialFace,
      calibrationRef.current.captureFps
    );
    predictionRef.current = idle;
    setPrediction(idle);
    setLatestTelemetry(null);

    if (sourceMode === 'synthetic') {
      prepareSynthPreviewAndBg();
    }
  }, [sourceMode, prepareSynthPreviewAndBg]);

  const logCompletedTrial = useCallback(
    (actualFace: CoinFace | null, orbVerdict: OrbVerificationResult | null) => {
      const pred = predictionRef.current;
      if (pred.totalSampleCount < 4) return;
      const cal = calibrationRef.current;
      const preset = COIN_PRESETS.find((p) => p.id === cal.coinPresetId);
      const record: TrialRecord = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
        sourceMode,
        captureFps: cal.captureFps,
        coinLabel: preset ? preset.label : `${cal.coinDiameterMm}mm`,
        initialFace: cal.initialFace,
        predictedFace: pred.predictedFace,
        actualFace,
        confidenceScore: pred.confidence.totalScore,
        flipHz: pred.flipHz,
        predictedHalfTurnsN: pred.predictedHalfTurnsN,
        wobbleFlag: pred.wobbleFlag,
        orbVerifiedFace: orbVerdict ? orbVerdict.matchedFace : null,
      };
      setTrials((prev) => [record, ...prev].slice(0, 30));
    },
    [sourceMode]
  );

  // Controlled sequential step execution (NO uncapped requestAnimationFrame)
  const executeSingleStep = useCallback(async (): Promise<{ done: boolean; trueFace: CoinFace | null }> => {
    const canvas = sourceCanvasRef.current;
    if (!canvas) return { done: true, trueFace: null };
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { done: true, trueFace: null };

    const cal = calibrationRef.current;

    if (sourceMode === 'synthetic') {
      const idx = stepFrameIndexRef.current;
      const state = simulatorRef.current.evaluateFrame(idx, cal.captureFps);
      simulatorRef.current.renderFrame(ctx, state);
      const tel = await processCanvasFrameInWorker(idx + 1, state.tSec);
      ingestTelemetrySample(tel);
      stepFrameIndexRef.current = idx + 1;
      return {
        done: state.finished,
        trueFace: state.finished ? state.trueFace : null,
      };
    }

    const video = hiddenVideoRef.current;
    if (!video || !videoDurationSec) return { done: true, trueFace: null };

    const idx = stepFrameIndexRef.current + 1;
    const videoDt = cal.videoTiming === 'slowmo-30fps' ? 1 / 30 : 1 / cal.captureFps;
    const targetVideoSec = idx * videoDt;
    if (targetVideoSec > videoDurationSec) {
      return { done: true, trueFace: null };
    }

    await seekVideoTo(video, targetVideoSec);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const physicalTimeSec = idx / cal.captureFps;
    const tel = await processCanvasFrameInWorker(idx, physicalTimeSec);
    ingestTelemetrySample(tel);
    stepFrameIndexRef.current = idx;

    return {
      done: targetVideoSec + videoDt > videoDurationSec,
      trueFace: null,
    };
  }, [sourceMode, videoDurationSec, processCanvasFrameInWorker, ingestTelemetrySample]);

  const handleRunAnalysis = useCallback(async () => {
    if (workerStatus !== 'ready' || isAnalyzing) return;

    resetTracking();
    const runId = ++analysisRunIdRef.current;
    setIsAnalyzing(true);

    try {
      let finished = false;
      let trueFace: CoinFace | null = null;

      while (!finished && analysisRunIdRef.current === runId) {
        const res = await executeSingleStep();
        finished = res.done;
        if (res.trueFace) trueFace = res.trueFace;
        if (!finished) {
          await sleep(synthConfigRef.current.stepDelayMs);
        }
      }

      if (analysisRunIdRef.current === runId) {
        const orbVerdict = await verifyCurrentFrameWithOrb();
        const finalActual =
          trueFace ?? (orbVerdict && orbVerdict.matchedFace !== 'INCONCLUSIVE' ? orbVerdict.matchedFace : null);
        logCompletedTrial(finalActual, orbVerdict);
      }
    } catch (err) {
      setWorkerDetail(err instanceof Error ? err.message : String(err));
    } finally {
      if (analysisRunIdRef.current === runId) {
        setIsAnalyzing(false);
      }
    }
  }, [
    workerStatus,
    isAnalyzing,
    resetTracking,
    executeSingleStep,
    verifyCurrentFrameWithOrb,
    logCompletedTrial,
  ]);

  const handleStepOneFrame = useCallback(async () => {
    if (workerStatus !== 'ready' || isAnalyzing) return;
    setIsAnalyzing(true);
    try {
      const res = await executeSingleStep();
      if (res.done) {
        const orbVerdict = await verifyCurrentFrameWithOrb();
        logCompletedTrial(res.trueFace, orbVerdict);
      }
    } finally {
      setIsAnalyzing(false);
    }
  }, [workerStatus, isAnalyzing, executeSingleStep, verifyCurrentFrameWithOrb, logCompletedTrial]);

  const handleCaptureVideoFrame0Bg = useCallback(async () => {
    const video = hiddenVideoRef.current;
    const canvas = sourceCanvasRef.current;
    if (!video || !canvas) return;
    await seekVideoTo(video, 0);
    const vw = video.videoWidth || 720;
    const vh = video.videoHeight || 540;
    setFrameSize({ width: vw, height: vh });
    canvas.width = vw;
    canvas.height = vh;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, vw, vh);
    const bgImg = ctx.getImageData(0, 0, vw, vh);
    sendBackgroundBuffer(bgImg);
  }, [sendBackgroundBuffer]);

  const handleUploadVideo = useCallback(
    async (file: File) => {
      resetTracking();
      if (videoUrlRef.current) {
        URL.revokeObjectURL(videoUrlRef.current);
      }
      const url = URL.createObjectURL(file);
      videoUrlRef.current = url;
      setVideoLoadedName(file.name);

      const video = hiddenVideoRef.current;
      if (!video) return;
      video.src = url;
      await new Promise<void>((resolve, reject) => {
        const onLoaded = () => {
          video.removeEventListener('loadeddata', onLoaded);
          video.removeEventListener('error', onErr);
          resolve();
        };
        const onErr = () => {
          video.removeEventListener('loadeddata', onLoaded);
          video.removeEventListener('error', onErr);
          reject(new Error('Unsupported video format'));
        };
        video.addEventListener('loadeddata', onLoaded);
        video.addEventListener('error', onErr);
        video.load();
      });

      setVideoDurationSec(Number.isFinite(video.duration) ? video.duration : null);
      await handleCaptureVideoFrame0Bg();
    },
    [resetTracking, handleCaptureVideoFrame0Bg]
  );

  const handleSelectSourceMode = useCallback(
    (mode: InputSourceMode) => {
      analysisRunIdRef.current++;
      stepFrameIndexRef.current = 0;
      launchOffsetSecRef.current = null;
      setIsAnalyzing(false);
      setSourceMode(mode);
      workerRef.current?.postMessage({ type: 'CLEAR_BACKGROUND' });
      if (mode === 'synthetic') {
        setFrameSize({ width: CANVAS_WIDTH, height: CANVAS_HEIGHT });
      }
      samplesRef.current = [];
      setSamples([]);
      const idle = createIdlePrediction(
        calibrationRef.current.initialFace,
        calibrationRef.current.captureFps
      );
      predictionRef.current = idle;
      setPrediction(idle);
      setLatestTelemetry(null);
      setOrbResult(null);
    },
    []
  );

  const handleLoadSyntheticOrbTemplates = useCallback(() => {
    const worker = workerRef.current;
    if (!worker || workerStatus !== 'ready') return;
    (['HEADS', 'TAILS'] as CoinFace[]).forEach((face) => {
      const img = simulatorRef.current.renderTemplateImageData(face, 140);
      worker.postMessage(
        {
          type: 'SET_ORB_TEMPLATE',
          face,
          width: img.width,
          height: img.height,
          buffer: img.data.buffer,
        },
        [img.data.buffer]
      );
    });
  }, [workerStatus]);

  const handleCaptureCurrentOrbTemplate = useCallback(
    (face: CoinFace) => {
      const canvas = sourceCanvasRef.current;
      const worker = workerRef.current;
      if (!canvas || !worker || workerStatus !== 'ready') return;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      const det = latestTelemetry?.detection;
      const size = det?.found ? Math.max(48, Math.round(det.majorAxisPx * 1.35)) : 128;
      const cx = det?.found ? det.cx : canvas.width * 0.5;
      const cy = det?.found ? det.cy : canvas.height * 0.5;
      const x0 = Math.max(0, Math.min(canvas.width - size, Math.round(cx - size * 0.5)));
      const y0 = Math.max(0, Math.min(canvas.height - size, Math.round(cy - size * 0.5)));

      const img = ctx.getImageData(x0, y0, size, size);
      worker.postMessage(
        {
          type: 'SET_ORB_TEMPLATE',
          face,
          width: img.width,
          height: img.height,
          buffer: img.data.buffer,
        },
        [img.data.buffer]
      );
    },
    [workerStatus, latestTelemetry]
  );

  const handleUploadOrbTemplate = useCallback(
    (face: CoinFace, file: File) => {
      const worker = workerRef.current;
      if (!worker || workerStatus !== 'ready') return;
      const url = URL.createObjectURL(file);
      const imgEl = new Image();
      imgEl.onload = () => {
        const size = 160;
        const off = document.createElement('canvas');
        off.width = size;
        off.height = size;
        const ctx = off.getContext('2d')!;
        ctx.drawImage(imgEl, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size);
        worker.postMessage(
          {
            type: 'SET_ORB_TEMPLATE',
            face,
            width: data.width,
            height: data.height,
            buffer: data.data.buffer,
          },
          [data.data.buffer]
        );
        URL.revokeObjectURL(url);
      };
      imgEl.onerror = () => URL.revokeObjectURL(url);
      imgEl.src = url;
    },
    [workerStatus]
  );

  const telemetryCards = useMemo(
    () => [
      {
        label: 'Angular Spin ω',
        value: prediction.flipHz !== null ? `${prediction.flipHz.toFixed(2)} Hz` : '—',
        sub:
          prediction.omegaRadPerSec !== null
            ? `${prediction.omegaRadPerSec.toFixed(1)} rad/s`
            : 'Needs ≥2 edge crossings',
        icon: Compass,
        accent: 'text-cyan-300',
      },
      {
        label: 'Launch Speed v₀',
        value:
          prediction.vyMetersPerSec !== null
            ? `${prediction.vyMetersPerSec.toFixed(2)} m/s`
            : '—',
        sub:
          prediction.gEffMetersPerSec2 !== null
            ? `g_eff: ${prediction.gEffMetersPerSec2.toFixed(2)} m/s²`
            : '35% cutoff fit',
        icon: Gauge,
        accent: 'text-emerald-300',
      },
      {
        label: 'Solved Catch Time',
        value:
          prediction.tCatchSec !== null
            ? `${(prediction.tCatchSec * 1000).toFixed(0)} ms`
            : '—',
        sub:
          prediction.cutoffTimeSec !== null
            ? `35% window: ${(prediction.cutoffTimeSec * 1000).toFixed(0)} ms`
            : 'Predicting from early arc',
        icon: Timer,
        accent: 'text-amber-300',
      },
      {
        label: 'Half-Turns N',
        value:
          prediction.predictedHalfTurnsN !== null
            ? `${prediction.predictedHalfTurnsN}`
            : '—',
        sub:
          prediction.predictedHalfTurnsN !== null
            ? Math.abs(prediction.predictedHalfTurnsN) % 2 === 0
              ? 'Even -> SAME as start'
              : 'Odd -> OPPOSITE face'
            : `Min r(t): ${prediction.minAspectRatio !== null ? prediction.minAspectRatio.toFixed(2) : '—'}`,
        icon: Sparkles,
        accent: 'text-violet-300',
      },
    ],
    [prediction]
  );

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <video ref={hiddenVideoRef} playsInline muted className="hidden" />

      <header className="border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-cyan-500/40 bg-cyan-500/15 text-cyan-300">
              <Coins className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-slate-100">
                coin-kinematics
              </h1>
              <p className="text-xs text-slate-400">
                Diaconis-Keller 35%-Cutoff OpenCV.js WASM Predictor &amp; ORB Verifier
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs font-mono">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900 px-3 py-1 text-slate-300">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              On-Demand Worker • Zero Idle Loop
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-4 px-4 py-4 lg:grid-cols-12">
        <div className="lg:col-span-4 xl:col-span-3">
          <ControlSidebar
            sourceMode={sourceMode}
            onSelectSourceMode={handleSelectSourceMode}
            calibration={calibration}
            onUpdateCalibration={(patch) =>
              setCalibration((prev) => ({ ...prev, ...patch }))
            }
            synthConfig={synthConfig}
            onUpdateSynthConfig={(patch) =>
              setSynthConfig((prev) => ({ ...prev, ...patch }))
            }
            isAnalyzing={isAnalyzing}
            onRunAnalysis={handleRunAnalysis}
            onStepOneFrame={handleStepOneFrame}
            onStopAndReset={resetTracking}
            onUploadVideo={handleUploadVideo}
            videoLoadedName={videoLoadedName}
            videoDurationSec={videoDurationSec}
            onCaptureFrame0Background={handleCaptureVideoFrame0Bg}
            orbStatus={orbStatus}
            orbResult={orbResult}
            onUploadOrbTemplate={handleUploadOrbTemplate}
            onCaptureCurrentOrbTemplate={handleCaptureCurrentOrbTemplate}
            onLoadSyntheticOrbTemplates={handleLoadSyntheticOrbTemplates}
            onVerifyLandedOrb={() => {
              void verifyCurrentFrameWithOrb();
            }}
            onClearOrbTemplates={() => {
              setOrbResult(null);
              workerRef.current?.postMessage({ type: 'CLEAR_ORB_TEMPLATES' });
            }}
          />
        </div>

        <div className="flex flex-col gap-4 lg:col-span-8 xl:col-span-9">
          {/* Mid-Air Prediction Hero */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 shadow-lg">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-wider text-slate-400">
                  First-35% Flight Deterministic Outcome Prediction
                </p>
                <div className="mt-1 flex flex-wrap items-baseline gap-2.5">
                  <span
                    className={`text-2xl font-extrabold tracking-tight ${
                      prediction.predictedFace === 'HEADS'
                        ? 'text-amber-300'
                        : 'text-slate-100'
                    }`}
                  >
                    {prediction.predictedFace}
                  </span>
                  <span className="font-mono text-sm font-semibold text-cyan-300 tabular-nums">
                    {prediction.confidence.totalScore}% Physics Confidence
                  </span>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    ({prediction.cutoffSampleCount} cutoff / {prediction.totalSampleCount} total frames)
                  </span>
                </div>
              </div>

              <div className="flex flex-col items-end gap-1 font-mono text-xs">
                {prediction.wobbleFlag && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/50 bg-amber-500/20 px-2 py-0.5 text-amber-200">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Diaconis Non-Flip Wobble (r &ge; 0.35)
                  </span>
                )}
                {prediction.confidence.lowNyquistWarning && prediction.totalSampleCount > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-rose-200">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Low Nyquist Margin (&lt; 6x)
                  </span>
                )}
              </div>
            </div>

            <div className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {telemetryCards.map(({ label, value, sub, icon: Icon, accent }) => (
                <div
                  key={label}
                  className="rounded-lg border border-slate-800/90 bg-slate-950/75 p-2.5"
                >
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <Icon className={`h-3.5 w-3.5 ${accent}`} />
                    <span>{label}</span>
                  </div>
                  <div className={`mt-1 font-mono text-base font-bold tabular-nums ${accent}`}>
                    {value}
                  </div>
                  <div className="mt-0.5 font-mono text-[10.5px] text-slate-500 tabular-nums">
                    {sub}
                  </div>
                </div>
              ))}
            </div>
          </section>

          <VisionViewport
            sourceCanvasRef={sourceCanvasRef}
            frameWidth={frameSize.width}
            frameHeight={frameSize.height}
            workerStatus={workerStatus}
            workerDetail={workerDetail}
            opencvVersion={opencvVersion}
            isAnalyzing={isAnalyzing}
            latestTelemetry={latestTelemetry}
            samples={samples}
            prediction={prediction}
            calibration={calibration}
            cvConfig={DEFAULT_CV_CONFIG}
            onChangeCatchPlane={(normalizedY) =>
              setCalibration((prev) => ({ ...prev, catchPlaneNormalizedY: normalizedY }))
            }
          />

          <TelemetryCharts samples={samples} prediction={prediction} />

          <TrialHistoryPanel
            trials={trials}
            onSetActualFace={(id, face) =>
              setTrials((prev) =>
                prev.map((t) => (t.id === id ? { ...t, actualFace: face } : t))
              )
            }
            onClearHistory={() => setTrials([])}
          />
        </div>
      </main>
    </div>
  );
};

export default App;
