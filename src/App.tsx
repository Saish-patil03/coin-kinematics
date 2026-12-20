import React, { useCallback, useEffect, useRef, useState } from 'react';
import { OpticalViewport } from './components/OpticalViewport';
import { TelemetryInspector } from './components/TelemetryInspector';
import { TopInstrumentBar } from './components/TopInstrumentBar';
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
  HudOverlayOptions,
  InputSourceMode,
  KinematicsPrediction,
  OrbTemplateStatus,
  OrbVerificationResult,
  SyntheticConfig,
  TrackedSample,
  TrialRecord,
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

  const [synthConfig, setSynthConfig] = useState<SyntheticConfig>(DEFAULT_SYNTHETIC_CONFIG);
  const [hudOptions, setHudOptions] = useState<HudOverlayOptions>({
    showEllipse: true,
    showParabola: true,
    showCatchLine: true,
    showHudReadout: true,
  });

  const [workerStatus, setWorkerStatus] = useState<WorkerInitStatus>('booting');
  const [workerError, setWorkerError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [isPlayingSlow, setIsPlayingSlow] = useState<boolean>(false);
  const [lastCvProcessingMs, setLastCvProcessingMs] = useState<number | null>(null);

  const [samples, setSamples] = useState<TrackedSample[]>([]);
  const [activeSampleIndex, setActiveSampleIndex] = useState<number>(-1);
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

  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);
  const hiddenVideoRef = useRef<HTMLVideoElement>(null);
  const videoUrlRef = useRef<string | null>(null);
  const workerRef = useRef<Worker | null>(null);

  const pendingTelemetryResolveRef = useRef<((tel: CvFrameTelemetry) => void) | null>(null);
  const pendingTelemetryRejectRef = useRef<((err: Error) => void) | null>(null);
  const pendingOrbResolveRef = useRef<((res: OrbVerificationResult) => void) | null>(null);

  const analysisRunIdRef = useRef<number>(0);
  const slowPlayRunIdRef = useRef<number>(0);
  const stepFrameIndexRef = useRef<number>(0);
  const launchOffsetSecRef = useRef<number | null>(null);
  const pendingVideoAutoRunRef = useRef<boolean>(false);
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

  // Initialize OpenCV.js WASM Web Worker (classic IIFE worker matching vite.config.ts)
  useEffect(() => {
    const worker = new Worker(new URL('./workers/cvWorker.ts', import.meta.url), {
      type: 'classic',
    });
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
      const msg = event.data;
      if (msg.type === 'STATUS') {
        setWorkerStatus(msg.status);
        if (msg.status === 'error') {
          setWorkerError(msg.detail);
        } else if (msg.status === 'ready') {
          setWorkerError(null);
        }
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
      setWorkerError(err.message || 'Web Worker failed to load');
    };

    worker.postMessage({ type: 'INIT' });

    return () => {
      analysisRunIdRef.current++;
      slowPlayRunIdRef.current++;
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

  const ingestTelemetrySample = useCallback(
    (tel: CvFrameTelemetry, frameIndex: number, videoTimeSec: number) => {
      setLastCvProcessingMs(tel.processingMs);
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
      setOrbResult(null);
      setLastCvProcessingMs(null);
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
      } else {
        const video = hiddenVideoRef.current;
        const canvas = sourceCanvasRef.current;
        if (video && canvas && video.readyState >= 2) {
          const rawW = video.videoWidth || CANVAS_WIDTH;
          const rawH = video.videoHeight || CANVAS_HEIGHT;
          const scale = Math.min(1, 720 / Math.max(rawW, rawH));
          const vw = Math.max(64, Math.round(rawW * scale));
          const vh = Math.max(64, Math.round(rawH * scale));
          if (canvas.width !== vw || canvas.height !== vh) {
            canvas.width = vw;
            canvas.height = vh;
          }
          setFrameSize({ width: vw, height: vh });
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, vw, vh);
            sendBackgroundBuffer(ctx.getImageData(0, 0, vw, vh));
          }
        }
      }
    },
    [prepareSynthPreviewAndBg, sendBackgroundBuffer]
  );

  const logCompletedTrial = useCallback(
    (actualFace: CoinFace | null, orbVerdict: OrbVerificationResult | null) => {
      const pred = predictionRef.current;
      if (pred.totalSampleCount < 4) return;
      const cal = calibrationRef.current;
      const preset = COIN_PRESETS.find((p) => p.id === cal.coinPresetId);
      const record: TrialRecord = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
        sourceMode: sourceModeRef.current,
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
    []
  );

  const executeStepForMode = useCallback(
    async (mode: InputSourceMode): Promise<{ done: boolean; trueFace: CoinFace | null }> => {
      const canvas = sourceCanvasRef.current;
      if (!canvas) return { done: true, trueFace: null };
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return { done: true, trueFace: null };

      const cal = calibrationRef.current;

      if (mode === 'synthetic') {
        const idx = stepFrameIndexRef.current;
        const state = simulatorRef.current.evaluateFrame(idx, cal.captureFps);
        simulatorRef.current.renderFrame(ctx, state);
        const tel = await processCanvasFrameInWorker(idx + 1, state.tSec);
        ingestTelemetrySample(tel, idx, state.tSec);
        stepFrameIndexRef.current = idx + 1;
        return {
          done: state.finished,
          trueFace: state.finished ? state.trueFace : null,
        };
      }

      const video = hiddenVideoRef.current;
      const duration = video?.duration;
      if (!video || !duration || !Number.isFinite(duration)) return { done: true, trueFace: null };

      const idx = stepFrameIndexRef.current + 1;
      const videoDt = cal.videoTiming === 'slowmo-30fps' ? 1 / 30 : 1 / cal.captureFps;
      const targetVideoSec = idx * videoDt;
      if (targetVideoSec > duration) {
        return { done: true, trueFace: null };
      }

      await seekVideoTo(video, targetVideoSec);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const physicalTimeSec = idx / cal.captureFps;
      const tel = await processCanvasFrameInWorker(idx, physicalTimeSec);
      ingestTelemetrySample(tel, idx, targetVideoSec);
      stepFrameIndexRef.current = idx;

      return {
        done: targetVideoSec + videoDt > duration,
        trueFace: null,
      };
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
        let trueFace: CoinFace | null = null;

        while (!finished && analysisRunIdRef.current === runId) {
          const res = await executeStepForMode(mode);
          finished = res.done;
          if (res.trueFace) trueFace = res.trueFace;
          if (!finished) {
            await sleep(synthConfigRef.current.stepDelayMs);
          }
        }

        if (analysisRunIdRef.current === runId) {
          const orbVerdict = await verifyCurrentFrameWithOrb();
          const finalActual =
            trueFace ??
            (orbVerdict && orbVerdict.matchedFace !== 'INCONCLUSIVE'
              ? orbVerdict.matchedFace
              : null);
          logCompletedTrial(finalActual, orbVerdict);
        }
      } finally {
        if (analysisRunIdRef.current === runId) {
          setIsAnalyzing(false);
        }
      }
    },
    [
      workerStatus,
      isAnalyzing,
      resetRun,
      executeStepForMode,
      verifyCurrentFrameWithOrb,
      logCompletedTrial,
      sendBackgroundBuffer,
    ]
  );

  const handleUploadVideo = useCallback(
    async (file: File) => {
      setSourceMode('slowmo-video');
      sourceModeRef.current = 'slowmo-video';
      setWorkerError(null);
      resetRun('slowmo-video');

      if (videoUrlRef.current) {
        URL.revokeObjectURL(videoUrlRef.current);
      }
      const url = URL.createObjectURL(file);
      videoUrlRef.current = url;
      setVideoLoadedName(file.name);

      const video = hiddenVideoRef.current;
      if (!video) return;

      try {
        video.src = url;
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            cleanup();
            reject(new Error('Timed out decoding video file'));
          }, 12000);
          const onLoaded = () => {
            cleanup();
            resolve();
          };
          const onErr = () => {
            cleanup();
            reject(new Error('Unsupported video codec or format (try H.264 MP4 or WebM)'));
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

      const active =
        activeSampleIndex >= 0 && activeSampleIndex < samplesRef.current.length
          ? samplesRef.current[activeSampleIndex]
          : null;
      const size = active ? Math.max(96, Math.round(active.majorAxisPx * 1.8)) : 128;
      const cx = active ? active.cxPx : canvas.width * 0.5;
      const cy = active ? active.cyPx : canvas.height * 0.5;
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
    [workerStatus, activeSampleIndex]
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

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0B0C0E] text-[#E8EAED]">
      <video
        ref={hiddenVideoRef}
        playsInline
        muted
        preload="auto"
        className="pointer-events-none fixed left-0 top-0 h-[2px] w-[2px] opacity-[0.001]"
      />

      <TopInstrumentBar
        workerStatus={workerStatus}
        workerError={workerError}
        isAnalyzing={isAnalyzing}
        isPlayingSlow={isPlayingSlow}
        calibration={calibration}
        onUpdateCalibration={(patch) =>
          setCalibration((prev) => ({ ...prev, ...patch }))
        }
        onUploadVideo={(file) => {
          void handleUploadVideo(file);
        }}
        onRunSyntheticTest={() => {
          void runAnalysisSequence('synthetic');
        }}
        onStopAnalysis={() => {
          analysisRunIdRef.current++;
          setIsAnalyzing(false);
        }}
        onSyncInitialFace={(face) =>
          setSynthConfig((prev) => ({ ...prev, initialFace: face }))
        }
      />

      <main className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[68fr_32fr]">
        <OpticalViewport
          sourceCanvasRef={sourceCanvasRef}
          frameWidth={frameSize.width}
          frameHeight={frameSize.height}
          sourceMode={sourceMode}
          samples={samples}
          activeSampleIndex={activeSampleIndex}
          prediction={prediction}
          calibration={calibration}
          synthConfig={synthConfig}
          hudOptions={hudOptions}
          lastCvProcessingMs={lastCvProcessingMs}
          isAnalyzing={isAnalyzing}
          isPlayingSlow={isPlayingSlow}
          videoLoadedName={videoLoadedName}
          onToggleHudOption={(key) =>
            setHudOptions((prev) => ({ ...prev, [key]: !prev[key] }))
          }
          onChangeCatchPlane={(normalizedY) =>
            setCalibration((prev) => ({ ...prev, catchPlaneNormalizedY: normalizedY }))
          }
          onUpdateSynthConfig={(patch) =>
            setSynthConfig((prev) => ({ ...prev, ...patch }))
          }
          onUpdateCalibration={(patch) =>
            setCalibration((prev) => ({ ...prev, ...patch }))
          }
          onScrubIndex={(idx) => {
            slowPlayRunIdRef.current++;
            setIsPlayingSlow(false);
            void renderScrubbedFrame(idx);
          }}
          onToggleSlowPlay={() => {
            void handleToggleSlowPlay();
          }}
          onStepOrAnalyzeVideo={() => {
            void runAnalysisSequence('slowmo-video');
          }}
          onResetRun={() => resetRun()}
        />

        <TelemetryInspector
          sourceMode={sourceMode}
          samples={samples}
          activeSampleIndex={activeSampleIndex}
          prediction={prediction}
          orbStatus={orbStatus}
          orbResult={orbResult}
          trials={trials}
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
          onMarkActualOutcome={(face) => {
            setTrials((prev) => {
              if (prev.length === 0) return prev;
              const [first, ...rest] = prev;
              return [{ ...first, actualFace: face }, ...rest];
            });
          }}
          onClearTrials={() => setTrials([])}
        />
      </main>
    </div>
  );
};

export default App;
