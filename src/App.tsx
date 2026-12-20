import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Coins, Compass, Gauge, ShieldCheck, Sparkles, Timer } from 'lucide-react';
import { ControlSidebar } from './components/ControlSidebar';
import { TelemetryCharts } from './components/TelemetryCharts';
import { TrialHistoryPanel } from './components/TrialHistoryPanel';
import { VisionViewport } from './components/VisionViewport';
import {
  COIN_PRESETS,
  DEFAULT_CV_CONFIG,
  DEFAULT_SIMULATOR_CONFIG,
} from './constants/coins';
import {
  computeKinematicsPrediction,
  createDetectionSample,
  createIdlePrediction,
} from './physics/kinematics';
import { CoinFlipSimulator } from './simulator/coinSimulator';
import type {
  CalibrationState,
  CoinFace,
  CvFrameTelemetry,
  CvPipelineConfig,
  InputSourceMode,
  KinematicsPrediction,
  SimulatorConfig,
  TrackedSample,
  TrialRecord,
  WorkerOutboundMessage,
} from './types/kinematics';
import type { WorkerInitStatus } from './types/kinematics';

const SIM_WIDTH = 720;
const SIM_HEIGHT = 540;
const DEFAULT_COIN_PX = 48;

export const App: React.FC = () => {
  const [sourceMode, setSourceMode] = useState<InputSourceMode>('simulator');
  const [frameSize, setFrameSize] = useState<{ width: number; height: number }>({
    width: SIM_WIDTH,
    height: SIM_HEIGHT,
  });

  const [calibration, setCalibration] = useState<CalibrationState>(() => {
    const preset = COIN_PRESETS[0];
    return {
      coinPresetId: preset.id,
      coinDiameterMm: preset.diameterMm,
      coinDiameterPx: DEFAULT_COIN_PX,
      metersPerPixel: preset.diameterMm / 1000 / DEFAULT_COIN_PX,
      slowMoFactor: 1,
      catchPlaneNormalizedY: 0.84,
      initialFace: 'HEADS',
    };
  });

  const [cvConfig, setCvConfig] = useState<CvPipelineConfig>(DEFAULT_CV_CONFIG);
  const [simConfig, setSimConfig] = useState<SimulatorConfig>(DEFAULT_SIMULATOR_CONFIG);

  const [workerStatus, setWorkerStatus] = useState<WorkerInitStatus>('booting');
  const [workerDetail, setWorkerDetail] = useState<string>('Initializing Web Worker...');
  const [opencvVersion, setOpencvVersion] = useState<string | null>(null);
  const [hasBackground, setHasBackground] = useState<boolean>(false);

  const [latestTelemetry, setLatestTelemetry] = useState<CvFrameTelemetry | null>(null);
  const [samples, setSamples] = useState<TrackedSample[]>([]);
  const [prediction, setPrediction] = useState<KinematicsPrediction>(() =>
    createIdlePrediction('HEADS')
  );
  const [lastCalibrationCircle, setLastCalibrationCircle] = useState<{
    cx: number;
    cy: number;
    diameterPx: number;
  } | null>(null);
  const [trials, setTrials] = useState<TrialRecord[]>([]);

  // Camera & video states
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [videoLoadedName, setVideoLoadedName] = useState<string | null>(null);
  const [videoPlaying, setVideoPlaying] = useState<boolean>(false);

  // Refs for real-time loops without stale closures
  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);
  const hiddenVideoRef = useRef<HTMLVideoElement>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const videoUrlRef = useRef<string | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerBusyRef = useRef<boolean>(false);
  const frameCounterRef = useRef<number>(1);
  const flipStartTimestampRef = useRef<number | null>(null);
  const simActiveRef = useRef<boolean>(false);
  const simLoggedFinishRef = useRef<boolean>(false);
  const simAutoBgSentRef = useRef<boolean>(false);

  const calibrationRef = useRef(calibration);
  calibrationRef.current = calibration;

  const cvConfigRef = useRef(cvConfig);
  cvConfigRef.current = cvConfig;

  const sourceModeRef = useRef(sourceMode);
  sourceModeRef.current = sourceMode;

  const frameSizeRef = useRef(frameSize);
  frameSizeRef.current = frameSize;

  const samplesRef = useRef(samples);
  samplesRef.current = samples;

  const predictionRef = useRef(prediction);
  predictionRef.current = prediction;

  const simConfigRef = useRef(simConfig);
  simConfigRef.current = simConfig;

  const simulatorRef = useRef<CoinFlipSimulator>(
    new CoinFlipSimulator(
      SIM_WIDTH,
      SIM_HEIGHT,
      0.84,
      DEFAULT_COIN_PX,
      COIN_PRESETS[0].diameterMm / 1000 / DEFAULT_COIN_PX,
      DEFAULT_SIMULATOR_CONFIG
    )
  );

  const resetTracking = useCallback(() => {
    flipStartTimestampRef.current = null;
    samplesRef.current = [];
    setSamples([]);
    const idle = createIdlePrediction(calibrationRef.current.initialFace);
    predictionRef.current = idle;
    setPrediction(idle);
    setLatestTelemetry(null);
    if (sourceModeRef.current === 'simulator') {
      simActiveRef.current = false;
      simLoggedFinishRef.current = false;
      simulatorRef.current.resetToIdle();
    }
  }, []);

  const logCompletedTrial = useCallback(
    (actualFace: CoinFace | null) => {
      const pred = predictionRef.current;
      if (pred.sampleCount < 3) return;
      const cal = calibrationRef.current;
      const preset = COIN_PRESETS.find((p) => p.id === cal.coinPresetId);
      const record: TrialRecord = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: new Date().toISOString(),
        sourceMode: sourceModeRef.current,
        coinLabel: preset ? preset.label : `${cal.coinDiameterMm.toFixed(1)}mm`,
        initialFace: cal.initialFace,
        predictedFace: pred.predictedFace,
        actualFace,
        pHeads: pred.pHeads,
        pTails: pred.pTails,
        spinHz: pred.spinHz,
        apexHeightCm: pred.apexHeightMeters !== null ? pred.apexHeightMeters * 100 : null,
        precessionDeg: pred.precessionAngleDeg,
        totalHalfFlips: pred.predictedTotalHalfFlips,
      };
      setTrials((prev) => [record, ...prev].slice(0, 30));
    },
    []
  );

  // Initialize dedicated OpenCV.js WASM Web Worker
  useEffect(() => {
    const worker = new Worker(new URL('./workers/cv.worker.ts', import.meta.url));
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
      const msg = event.data;
      if (msg.type === 'STATUS') {
        setWorkerStatus(msg.status);
        setWorkerDetail(msg.detail);
        if (msg.opencvVersion) {
          setOpencvVersion(msg.opencvVersion);
        }
        return;
      }

      if (msg.type === 'BACKGROUND_ACK') {
        setHasBackground(true);
        return;
      }

      if (msg.type === 'ERROR') {
        workerBusyRef.current = false;
        setWorkerDetail(msg.message);
        return;
      }

      if (msg.type === 'TELEMETRY') {
        workerBusyRef.current = false;
        const tel = msg.telemetry;
        setLatestTelemetry(tel);

        // Handle calibration circle result if requested
        if (tel.calibrationCircle) {
          const circle = tel.calibrationCircle;
          setLastCalibrationCircle({
            cx: circle.cx,
            cy: circle.cy,
            diameterPx: circle.diameterPx,
          });
          setCalibration((prev) => ({
            ...prev,
            coinDiameterPx: circle.diameterPx,
            metersPerPixel: prev.coinDiameterMm / 1000 / Math.max(8, circle.diameterPx),
          }));
        }

        // Only append kinematics samples when actively flipping in simulator, or detected above catch noise in live/video
        const mode = sourceModeRef.current;
        if (mode === 'simulator' && !simActiveRef.current) {
          return;
        }

        if (tel.detection.found) {
          const cal = calibrationRef.current;
          const fSize = frameSizeRef.current;
          const catchY = cal.catchPlaneNormalizedY * fSize.height;

          // Ignore resting coin on catch line before launch in camera/video unless already tracking
          const alreadyTracking = samplesRef.current.length > 0;
          const aboveCatchMargin = tel.detection.cy < catchY - 6;

          if (alreadyTracking || aboveCatchMargin || mode === 'simulator') {
            if (flipStartTimestampRef.current === null) {
              flipStartTimestampRef.current = tel.timestampMs;
            }
            const tSec =
              (tel.timestampMs - flipStartTimestampRef.current) /
              (1000 * Math.max(1, cal.slowMoFactor));

            const nextSample = createDetectionSample(
              tel.frameId,
              Math.max(0, tSec),
              tel.timestampMs,
              tel.detection,
              cal,
              fSize.height
            );

            const updatedList = [...samplesRef.current, nextSample].slice(-240);
            const { prediction: nextPred, crossingIndices } = computeKinematicsPrediction(
              updatedList,
              cal,
              fSize.width,
              fSize.height,
              predictionRef.current.probabilityHistory
            );

            const annotated = updatedList.map((s, idx) => ({
              ...s,
              isHalfFlipCrossing: crossingIndices.has(idx),
            }));

            samplesRef.current = annotated;
            predictionRef.current = nextPred;
            setSamples(annotated);
            setPrediction(nextPred);
          }
        }
      }
    };

    worker.onerror = (err) => {
      workerBusyRef.current = false;
      setWorkerStatus('error');
      setWorkerDetail(err.message || 'Web Worker crashed');
    };

    worker.postMessage({ type: 'INIT' });

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  // Keep simulator configuration & geometry synchronized
  useEffect(() => {
    simulatorRef.current.updateConfig(simConfig);
  }, [simConfig]);

  useEffect(() => {
    simulatorRef.current.updateGeometry(
      calibration.catchPlaneNormalizedY,
      calibration.coinDiameterPx,
      calibration.metersPerPixel
    );
  }, [
    calibration.catchPlaneNormalizedY,
    calibration.coinDiameterPx,
    calibration.metersPerPixel,
  ]);

  const sendBackgroundFromCanvas = useCallback((includeCoinForSim = false) => {
    const canvas = sourceCanvasRef.current;
    const worker = workerRef.current;
    if (!canvas || !worker) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    if (sourceModeRef.current === 'simulator' && !includeCoinForSim) {
      const state = simulatorRef.current.step(0);
      simulatorRef.current.renderFrame(ctx, state, false);
    }

    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const id = frameCounterRef.current++;
    worker.postMessage(
      {
        type: 'SET_BACKGROUND',
        frameId: id,
        width: canvas.width,
        height: canvas.height,
        buffer: img.data.buffer,
      },
      [img.data.buffer]
    );

    if (sourceModeRef.current === 'simulator' && !includeCoinForSim) {
      const state = simulatorRef.current.step(0);
      simulatorRef.current.renderFrame(ctx, state, true);
    }
  }, []);

  // Auto-capture clean simulator background once OpenCV WASM becomes ready
  useEffect(() => {
    if (workerStatus === 'ready' && sourceMode === 'simulator' && !simAutoBgSentRef.current) {
      simAutoBgSentRef.current = true;
      sendBackgroundFromCanvas(false);
    }
  }, [workerStatus, sourceMode, sendBackgroundFromCanvas]);

  // Main animation & OpenCV dispatch loop
  useEffect(() => {
    let rafId = 0;
    let lastTickMs = performance.now();

    const loop = (nowMs: number) => {
      rafId = requestAnimationFrame(loop);
      const dtSec = Math.min(0.05, Math.max(0.001, (nowMs - lastTickMs) / 1000));
      lastTickMs = nowMs;

      const canvas = sourceCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      let shouldDispatch = false;
      let frameTimestampMs = nowMs;

      if (sourceModeRef.current === 'simulator') {
        const sim = simulatorRef.current;
        const state = sim.step(dtSec);
        sim.renderFrame(ctx, state, true);
        simActiveRef.current = state.active;

        if (state.finished && !simLoggedFinishRef.current) {
          simLoggedFinishRef.current = true;
          logCompletedTrial(state.trueFace);
        }

        shouldDispatch = state.active && workerStatus === 'ready';
        frameTimestampMs = state.elapsedSec * 1000;
      } else {
        const video = hiddenVideoRef.current;
        if (video && video.readyState >= 2 && !video.paused && !video.ended) {
          const vw = video.videoWidth || 640;
          const vh = video.videoHeight || 480;
          if (frameSizeRef.current.width !== vw || frameSizeRef.current.height !== vh) {
            setFrameSize({ width: vw, height: vh });
          }
          if (canvas.width !== vw || canvas.height !== vh) {
            canvas.width = vw;
            canvas.height = vh;
          }
          ctx.drawImage(video, 0, 0, vw, vh);
          shouldDispatch = workerStatus === 'ready';
          frameTimestampMs =
            sourceModeRef.current === 'video' ? video.currentTime * 1000 : nowMs;
        }
      }

      if (shouldDispatch && workerRef.current && !workerBusyRef.current) {
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const id = frameCounterRef.current++;
        workerBusyRef.current = true;
        workerRef.current.postMessage(
          {
            type: 'PROCESS_FRAME',
            frameId: id,
            timestampMs: frameTimestampMs,
            width: canvas.width,
            height: canvas.height,
            buffer: img.data.buffer,
            config: cvConfigRef.current,
          },
          [img.data.buffer]
        );
      }
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [workerStatus, logCompletedTrial]);

  // Cleanup camera & video object URLs on unmount
  useEffect(() => {
    return () => {
      cameraStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (videoUrlRef.current) {
        URL.revokeObjectURL(videoUrlRef.current);
      }
    };
  }, []);

  const stopCamera = useCallback(() => {
    cameraStreamRef.current?.getTracks().forEach((t) => t.stop());
    cameraStreamRef.current = null;
    if (hiddenVideoRef.current) {
      hiddenVideoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  const handleSelectSourceMode = useCallback(
    (mode: InputSourceMode) => {
      if (mode !== 'camera') {
        stopCamera();
      }
      if (mode !== 'video' && hiddenVideoRef.current) {
        hiddenVideoRef.current.pause();
        setVideoPlaying(false);
      }
      if (mode === 'simulator') {
        setFrameSize({ width: SIM_WIDTH, height: SIM_HEIGHT });
        simAutoBgSentRef.current = false;
      }
      setSourceMode(mode);
      setHasBackground(false);
      workerRef.current?.postMessage({ type: 'CLEAR_BACKGROUND' });
      resetTracking();
    },
    [stopCamera, resetTracking]
  );

  const handleToggleCamera = useCallback(async () => {
    if (cameraActive) {
      stopCamera();
      return;
    }
    setCameraError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 60, min: 24 },
          facingMode: 'environment',
        },
        audio: false,
      });
      cameraStreamRef.current = stream;
      if (hiddenVideoRef.current) {
        hiddenVideoRef.current.srcObject = stream;
        await hiddenVideoRef.current.play();
      }
      setCameraActive(true);
      resetTracking();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to access camera device';
      setCameraError(message);
      setCameraActive(false);
    }
  }, [cameraActive, stopCamera, resetTracking]);

  const handleUploadVideo = useCallback(
    async (file: File) => {
      stopCamera();
      if (videoUrlRef.current) {
        URL.revokeObjectURL(videoUrlRef.current);
      }
      const url = URL.createObjectURL(file);
      videoUrlRef.current = url;
      setVideoLoadedName(file.name);
      resetTracking();
      if (hiddenVideoRef.current) {
        hiddenVideoRef.current.src = url;
        hiddenVideoRef.current.load();
        try {
          await hiddenVideoRef.current.play();
          setVideoPlaying(true);
        } catch {
          setVideoPlaying(false);
        }
      }
    },
    [stopCamera, resetTracking]
  );

  const handleToggleVideoPlayback = useCallback(async () => {
    const video = hiddenVideoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      await video.play();
      setVideoPlaying(true);
    } else {
      video.pause();
      setVideoPlaying(false);
    }
  }, []);

  const handleRestartVideo = useCallback(async () => {
    const video = hiddenVideoRef.current;
    if (!video) return;
    resetTracking();
    video.currentTime = 0;
    await video.play();
    setVideoPlaying(true);
  }, [resetTracking]);

  const handleLaunchSimFlip = useCallback(() => {
    resetTracking();
    if (!hasBackground && workerStatus === 'ready') {
      sendBackgroundFromCanvas(false);
    }
    simLoggedFinishRef.current = false;
    simActiveRef.current = true;
    simulatorRef.current.launchFlip();
  }, [resetTracking, hasBackground, workerStatus, sendBackgroundFromCanvas]);

  const handleCalibrateCircle = useCallback(() => {
    const canvas = sourceCanvasRef.current;
    const worker = workerRef.current;
    if (!canvas || !worker || workerStatus !== 'ready') return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const id = frameCounterRef.current++;
    worker.postMessage(
      {
        type: 'CALIBRATE_CIRCLE',
        frameId: id,
        width: canvas.width,
        height: canvas.height,
        buffer: img.data.buffer,
        config: cvConfigRef.current,
      },
      [img.data.buffer]
    );
  }, [workerStatus]);

  const handleClearBackground = useCallback(() => {
    workerRef.current?.postMessage({ type: 'CLEAR_BACKGROUND' });
    setHasBackground(false);
  }, []);

  const headsPct = (prediction.pHeads * 100).toFixed(1);
  const tailsPct = (prediction.pTails * 100).toFixed(1);

  const telemetryCards = useMemo(
    () => [
      {
        label: 'Angular Spin ω',
        value:
          prediction.spinHz !== null
            ? `${prediction.spinHz.toFixed(1)} Hz`
            : '—',
        sub:
          prediction.omegaRadPerSec !== null
            ? `${prediction.omegaRadPerSec.toFixed(1)} rad/s`
            : 'Awaiting ≥2 half-flips',
        icon: Compass,
        accent: 'text-cyan-300',
      },
      {
        label: 'Vertical Speed v_y',
        value:
          prediction.vyMetersPerSec !== null
            ? `${prediction.vyMetersPerSec.toFixed(2)} m/s`
            : '—',
        sub:
          prediction.gEffMetersPerSec2 !== null
            ? `g_eff: ${prediction.gEffMetersPerSec2.toFixed(2)} m/s²`
            : 'Quadratic fit',
        icon: Gauge,
        accent: 'text-emerald-300',
      },
      {
        label: 'Time to Catch Δt',
        value:
          prediction.timeToCatchSec !== null
            ? `${(prediction.timeToCatchSec * 1000).toFixed(0)} ms`
            : '—',
        sub:
          prediction.totalFlightSec !== null
            ? `Total flight: ${(prediction.totalFlightSec * 1000).toFixed(0)} ms`
            : 'Solve parabola',
        icon: Timer,
        accent: 'text-amber-300',
      },
      {
        label: 'Precession Cone ψ',
        value:
          prediction.precessionAngleDeg !== null
            ? `${prediction.precessionAngleDeg.toFixed(1)}°`
            : '—',
        sub:
          prediction.predictedTotalHalfFlips !== null
            ? `Est. flips: ${prediction.predictedTotalHalfFlips.toFixed(2)} π`
            : `Observed: ${prediction.observedHalfFlips} half-flips`,
        icon: Sparkles,
        accent: 'text-violet-300',
      },
    ],
    [prediction]
  );

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <video
        ref={hiddenVideoRef}
        playsInline
        muted
        className="hidden"
        onEnded={() => {
          setVideoPlaying(false);
          logCompletedTrial(null);
        }}
      />

      {/* Top Header */}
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
                Client-Side OpenCV.js WASM Coin Flip Kinematics &amp; Deterministic Prediction
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs font-mono">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900 px-3 py-1 text-slate-300">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              100% Browser WebAssembly • Zero Backend
            </span>
          </div>
        </div>
      </header>

      {/* Main Grid */}
      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-4 px-4 py-4 lg:grid-cols-12">
        {/* Left Controls */}
        <div className="lg:col-span-4 xl:col-span-3">
          <ControlSidebar
            sourceMode={sourceMode}
            onSelectSourceMode={handleSelectSourceMode}
            calibration={calibration}
            onUpdateCalibration={(patch) =>
              setCalibration((prev) => ({ ...prev, ...patch }))
            }
            cvConfig={cvConfig}
            onUpdateCvConfig={(patch) => setCvConfig((prev) => ({ ...prev, ...patch }))}
            simConfig={simConfig}
            onUpdateSimConfig={(patch) => setSimConfig((prev) => ({ ...prev, ...patch }))}
            onLaunchSimFlip={handleLaunchSimFlip}
            onResetTracking={resetTracking}
            onCalibrateCircle={handleCalibrateCircle}
            onCaptureBackground={() => sendBackgroundFromCanvas(false)}
            onClearBackground={handleClearBackground}
            hasBackground={hasBackground}
            cameraActive={cameraActive}
            cameraError={cameraError}
            onToggleCamera={handleToggleCamera}
            onUploadVideo={handleUploadVideo}
            videoLoadedName={videoLoadedName}
            videoPlaying={videoPlaying}
            onToggleVideoPlayback={handleToggleVideoPlayback}
            onRestartVideo={handleRestartVideo}
          />
        </div>

        {/* Right Telemetry & Vision Viewport */}
        <div className="flex flex-col gap-4 lg:col-span-8 xl:col-span-9">
          {/* Prediction Banner */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 shadow-lg">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                  Live Bayesian Phase-Parity Prediction
                </p>
                <div className="mt-1 flex items-baseline gap-2.5">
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
                    {prediction.predictionConfidence.toFixed(1)}% confidence
                  </span>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    ({prediction.sampleCount} CV frames)
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-4 font-mono text-xs">
                <div className="text-right">
                  <div className="text-amber-300 font-semibold tabular-nums">
                    HEADS {headsPct}%
                  </div>
                  <div className="text-slate-400 tabular-nums">TAILS {tailsPct}%</div>
                </div>
              </div>
            </div>

            {/* Dual probability bar */}
            <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-slate-950 ring-1 ring-slate-800">
              <div
                className="bg-gradient-to-r from-amber-500 to-amber-300 transition-all duration-150"
                style={{ width: `${Math.max(2, Math.min(98, prediction.pHeads * 100))}%` }}
              />
              <div
                className="bg-gradient-to-r from-slate-500 to-slate-300 transition-all duration-150"
                style={{ width: `${Math.max(2, Math.min(98, prediction.pTails * 100))}%` }}
              />
            </div>

            {/* Kinematic Readouts */}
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

          {/* Vision Canvas + Overlays */}
          <VisionViewport
            sourceCanvasRef={sourceCanvasRef}
            frameWidth={frameSize.width}
            frameHeight={frameSize.height}
            workerStatus={workerStatus}
            workerDetail={workerDetail}
            opencvVersion={opencvVersion}
            latestTelemetry={latestTelemetry}
            samples={samples}
            prediction={prediction}
            calibration={calibration}
            cvConfig={cvConfig}
            lastCalibrationCircle={lastCalibrationCircle}
            onChangeCatchPlane={(normalizedY) =>
              setCalibration((prev) => ({ ...prev, catchPlaneNormalizedY: normalizedY }))
            }
          />

          {/* Time-Series Telemetry Charts */}
          <TelemetryCharts samples={samples} prediction={prediction} />

          {/* Trial History & Verification */}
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
