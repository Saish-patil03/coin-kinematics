import type {
  CoinDetection,
  CvFrameTelemetry,
  CvPipelineConfig,
  WorkerInboundMessage,
  WorkerOutboundMessage,
} from '../types/kinematics';

interface CvPoint {
  x: number;
  y: number;
}

interface CvSizeInstance {
  width: number;
  height: number;
}

interface CvRotatedRect {
  center: CvPoint;
  size: CvSizeInstance;
  angle: number;
}

interface CvRectInstance {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface CvMat {
  readonly rows: number;
  readonly cols: number;
  readonly data: Uint8Array;
  readonly data32F: Float32Array;
  roi(rect: CvRectInstance): CvMat;
  clone(): CvMat;
  delete(): void;
}

interface CvMatVector {
  size(): number;
  get(index: number): CvMat;
  delete(): void;
}

interface OpenCvRuntime {
  CV_8U: number;
  CV_8UC4: number;
  COLOR_RGBA2GRAY: number;
  BORDER_DEFAULT: number;
  THRESH_BINARY: number;
  THRESH_OTSU: number;
  MORPH_CLOSE: number;
  MORPH_OPEN: number;
  RETR_EXTERNAL: number;
  CHAIN_APPROX_SIMPLE: number;
  HOUGH_GRADIENT: number;
  Mat: {
    new (): CvMat;
    new (rows: number, cols: number, type: number): CvMat;
    ones(rows: number, cols: number, type: number): CvMat;
  };
  MatVector: new () => CvMatVector;
  Size: new (width: number, height: number) => CvSizeInstance;
  Rect: new (x: number, y: number, width: number, height: number) => CvRectInstance;
  cvtColor(src: CvMat, dst: CvMat, code: number, dstCn?: number): void;
  GaussianBlur(
    src: CvMat,
    dst: CvMat,
    ksize: CvSizeInstance,
    sigmaX: number,
    sigmaY?: number,
    borderType?: number
  ): void;
  absdiff(src1: CvMat, src2: CvMat, dst: CvMat): void;
  threshold(src: CvMat, dst: CvMat, thresh: number, maxval: number, type: number): number;
  morphologyEx(src: CvMat, dst: CvMat, op: number, kernel: CvMat): void;
  Canny(src: CvMat, dst: CvMat, t1: number, t2: number, apertureSize?: number, L2gradient?: boolean): void;
  findContours(
    image: CvMat,
    contours: CvMatVector,
    hierarchy: CvMat,
    mode: number,
    method: number
  ): void;
  contourArea(contour: CvMat, oriented?: boolean): number;
  fitEllipse(points: CvMat): CvRotatedRect;
  minAreaRect(points: CvMat): CvRotatedRect;
  HoughCircles(
    image: CvMat,
    circles: CvMat,
    method: number,
    dp: number,
    minDist: number,
    param1: number,
    param2: number,
    minRadius: number,
    maxRadius: number
  ): void;
  mean(src: CvMat, mask?: CvMat): [number, number, number, number];
  getBuildInformation?: () => string;
  onRuntimeInitialized?: () => void;
}

interface WorkerScopeLike {
  importScripts: (...urls: string[]) => void;
  postMessage: (message: WorkerOutboundMessage, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent<WorkerInboundMessage>) => void) | null;
  cv?: OpenCvRuntime | Promise<OpenCvRuntime>;
  Module?: Record<string, unknown>;
}

const workerSelf = self as unknown as WorkerScopeLike;

const OPENCV_CDN_URLS = [
  'https://docs.opencv.org/4.10.0/opencv.js',
  'https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.10.0-release.1/dist/opencv.js',
];

let cv: OpenCvRuntime | null = null;
let initPromise: Promise<OpenCvRuntime> | null = null;
let backgroundFullGray: CvMat | null = null;
let prevRoiGray: CvMat | null = null;
let lastCentroid: { x: number; y: number } | null = null;

function postStatus(msg: Omit<Extract<WorkerOutboundMessage, { type: 'STATUS' }>, 'type'>): void {
  workerSelf.postMessage({ type: 'STATUS', ...msg });
}

function extractOpenCvVersion(runtime: OpenCvRuntime): string {
  try {
    const info = runtime.getBuildInformation?.() ?? '';
    const match = info.match(/General configuration for OpenCV\s+([0-9]+\.[0-9]+\.[0-9]+)/i);
    if (match?.[1]) {
      return match[1];
    }
  } catch {
    // Ignore optional build info failures
  }
  return '4.10.0-wasm';
}

function isRuntimeReady(candidate: unknown): candidate is OpenCvRuntime {
  if (!candidate || typeof candidate !== 'object') {
    return false;
  }
  const obj = candidate as Partial<OpenCvRuntime>;
  return typeof obj.Mat === 'function' && typeof obj.cvtColor === 'function';
}

async function initOpenCvWasm(): Promise<OpenCvRuntime> {
  if (cv) {
    return cv;
  }
  if (initPromise) {
    return initPromise;
  }

  initPromise = new Promise<OpenCvRuntime>((resolve, reject) => {
    let settled = false;
    let pollHandle: ReturnType<typeof setInterval> | null = null;
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

    const cleanupTimers = () => {
      if (pollHandle !== null) {
        clearInterval(pollHandle);
        pollHandle = null;
      }
      if (timeoutHandle !== null) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
    };

    const finish = (runtime: OpenCvRuntime) => {
      if (settled) return;
      settled = true;
      cleanupTimers();
      cv = runtime;
      const version = extractOpenCvVersion(runtime);
      postStatus({
        status: 'ready',
        detail: `OpenCV ${version} WebAssembly runtime active in worker`,
        opencvVersion: version,
      });
      resolve(runtime);
    };

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanupTimers();
      initPromise = null;
      const message = err instanceof Error ? err.message : String(err);
      postStatus({
        status: 'error',
        detail: `OpenCV.js WASM failed to initialize: ${message}`,
      });
      reject(new Error(message));
    };

    postStatus({
      status: 'loading-wasm',
      detail: 'Loading OpenCV.js WebAssembly runtime in dedicated worker...',
    });

    workerSelf.Module = {
      onRuntimeInitialized: () => {
        if (isRuntimeReady(workerSelf.cv)) {
          finish(workerSelf.cv);
        } else if (isRuntimeReady(workerSelf.Module)) {
          finish(workerSelf.Module);
        }
      },
    };

    let loadedScript = false;
    let lastError: unknown = null;

    for (const url of OPENCV_CDN_URLS) {
      try {
        workerSelf.importScripts(url);
        loadedScript = true;
        break;
      } catch (err) {
        lastError = err;
      }
    }

    if (!loadedScript) {
      fail(lastError ?? new Error('Unable to fetch OpenCV.js from CDN'));
      return;
    }

    const exportedCv = workerSelf.cv;
    if (exportedCv && typeof (exportedCv as Promise<OpenCvRuntime>).then === 'function') {
      (exportedCv as Promise<OpenCvRuntime>).then(finish).catch(fail);
      return;
    }

    if (isRuntimeReady(exportedCv)) {
      finish(exportedCv);
      return;
    }

    pollHandle = setInterval(() => {
      if (isRuntimeReady(workerSelf.cv)) {
        finish(workerSelf.cv);
      } else if (isRuntimeReady(workerSelf.Module)) {
        finish(workerSelf.Module);
      }
    }, 50);

    timeoutHandle = setTimeout(() => {
      fail(new Error('Timed out waiting for OpenCV WASM runtime initialization'));
    }, 30000);
  });

  return initPromise;
}

function emptyDetection(): CoinDetection {
  return {
    found: false,
    methodUsed: 'none',
    cx: 0,
    cy: 0,
    majorAxisPx: 0,
    minorAxisPx: 0,
    aspectRatio: 0,
    angleDeg: 0,
    areaPx: 0,
    meanIntensity: 0,
    edgeEnergy: 0,
    confidence: 0,
  };
}

function computeRoiRect(width: number, height: number, config: CvPipelineConfig): CvRectInstance {
  const runtime = cv!;
  const rx = Math.max(0, Math.min(width - 16, Math.floor(config.roi.x * width)));
  const ry = Math.max(0, Math.min(height - 16, Math.floor(config.roi.y * height)));
  const rw = Math.max(16, Math.min(width - rx, Math.floor(config.roi.width * width)));
  const rh = Math.max(16, Math.min(height - ry, Math.floor(config.roi.height * height)));
  return new runtime.Rect(rx, ry, rw, rh);
}

function clampOddKernel(k: number): number {
  const rounded = Math.max(3, Math.min(11, Math.round(k)));
  return rounded % 2 === 0 ? rounded + 1 : rounded;
}

function measureBoxTelemetry(
  runtime: OpenCvRuntime,
  roiGray: CvMat,
  cxRoi: number,
  cyRoi: number,
  majorAxisPx: number
): { meanIntensity: number; edgeEnergy: number } {
  const half = Math.max(4, Math.min(64, Math.round(majorAxisPx * 0.5)));
  const x0 = Math.max(0, Math.floor(cxRoi - half));
  const y0 = Math.max(0, Math.floor(cyRoi - half));
  const w = Math.min(roiGray.cols - x0, half * 2);
  const h = Math.min(roiGray.rows - y0, half * 2);
  if (w < 4 || h < 4) {
    return { meanIntensity: 0, edgeEnergy: 0 };
  }

  let patch: CvMat | null = null;
  let edges: CvMat | null = null;
  try {
    patch = roiGray.roi(new runtime.Rect(x0, y0, w, h));
    const [meanVal] = runtime.mean(patch);
    edges = new runtime.Mat();
    runtime.Canny(patch, edges, 50, 150, 3, false);
    const [edgeMean] = runtime.mean(edges);
    const edgeEnergy = Math.min(1, edgeMean / 90);
    return {
      meanIntensity: meanVal,
      edgeEnergy,
    };
  } finally {
    patch?.delete();
    edges?.delete();
  }
}

function detectByContours(
  runtime: OpenCvRuntime,
  roiGray: CvMat,
  blurred: CvMat,
  roiRect: CvRectInstance,
  config: CvPipelineConfig
): CoinDetection {
  const diff = new runtime.Mat();
  const binary = new runtime.Mat();
  const closed = new runtime.Mat();
  const kernel = runtime.Mat.ones(5, 5, runtime.CV_8U);
  const contours = new runtime.MatVector();
  const hierarchy = new runtime.Mat();
  let bgCrop: CvMat | null = null;

  try {
    if (
      backgroundFullGray &&
      backgroundFullGray.cols >= roiRect.x + roiRect.width &&
      backgroundFullGray.rows >= roiRect.y + roiRect.height
    ) {
      bgCrop = backgroundFullGray.roi(roiRect);
      const bgBlur = new runtime.Mat();
      try {
        const k = clampOddKernel(config.blurKernel);
        runtime.GaussianBlur(bgCrop, bgBlur, new runtime.Size(k, k), 0, 0, runtime.BORDER_DEFAULT);
        runtime.absdiff(blurred, bgBlur, diff);
      } finally {
        bgBlur.delete();
      }
      runtime.threshold(diff, binary, config.diffThreshold, 255, runtime.THRESH_BINARY);
    } else if (
      prevRoiGray &&
      prevRoiGray.cols === blurred.cols &&
      prevRoiGray.rows === blurred.rows
    ) {
      runtime.absdiff(blurred, prevRoiGray, diff);
      runtime.threshold(diff, binary, Math.max(8, config.diffThreshold * 0.8), 255, runtime.THRESH_BINARY);
    } else {
      runtime.threshold(blurred, binary, 0, 255, runtime.THRESH_BINARY + runtime.THRESH_OTSU);
    }

    runtime.morphologyEx(binary, closed, runtime.MORPH_CLOSE, kernel);
    runtime.morphologyEx(closed, closed, runtime.MORPH_OPEN, kernel);
    runtime.findContours(closed, contours, hierarchy, runtime.RETR_EXTERNAL, runtime.CHAIN_APPROX_SIMPLE);

    let bestScore = -Infinity;
    let bestDetection = emptyDetection();

    const maxReasonableAxis = Math.max(roiRect.width, roiRect.height) * 0.68;
    const contourCount = contours.size();

    for (let i = 0; i < contourCount; i++) {
      const cnt = contours.get(i);
      try {
        const area = runtime.contourArea(cnt, false);
        if (area < config.minAreaPx || area > config.maxAreaPx) {
          continue;
        }

        let rect: CvRotatedRect;
        let methodUsed: 'ellipse-contour' | 'min-area-rect' = 'min-area-rect';

        if (cnt.rows >= 5) {
          try {
            rect = runtime.fitEllipse(cnt);
            methodUsed = 'ellipse-contour';
          } catch {
            rect = runtime.minAreaRect(cnt);
          }
        } else {
          rect = runtime.minAreaRect(cnt);
        }

        const w = rect.size.width;
        const h = rect.size.height;
        if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 2 || h <= 2) {
          continue;
        }

        const major = Math.max(w, h);
        const minor = Math.min(w, h);
        if (major > maxReasonableAxis || major < 6) {
          continue;
        }

        const ellipseArea = Math.PI * (major * 0.5) * (minor * 0.5);
        const fillRatio = ellipseArea > 0 ? area / ellipseArea : 0;
        if (fillRatio < 0.35 || fillRatio > 1.45) {
          continue;
        }

        const fullCx = roiRect.x + rect.center.x;
        const fullCy = roiRect.y + rect.center.y;
        const aspectRatio = Math.max(0.02, Math.min(1, minor / major));

        const solidityScore = Math.max(0, 1 - Math.abs(1 - fillRatio));
        const sizeScore = Math.min(1, area / Math.max(600, config.minAreaPx * 4));
        let continuityScore = 0.5;
        if (lastCentroid) {
          const dist = Math.hypot(fullCx - lastCentroid.x, fullCy - lastCentroid.y);
          continuityScore = Math.exp(-dist / 140);
        }

        const score = solidityScore * 0.45 + sizeScore * 0.25 + continuityScore * 0.3;
        if (score > bestScore) {
          bestScore = score;
          const metrics = measureBoxTelemetry(
            runtime,
            roiGray,
            rect.center.x,
            rect.center.y,
            major
          );
          bestDetection = {
            found: true,
            methodUsed,
            cx: fullCx,
            cy: fullCy,
            majorAxisPx: major,
            minorAxisPx: minor,
            aspectRatio,
            angleDeg: Number.isFinite(rect.angle) ? rect.angle : 0,
            areaPx: area,
            meanIntensity: metrics.meanIntensity,
            edgeEnergy: metrics.edgeEnergy,
            confidence: Math.max(0.1, Math.min(0.99, score)),
          };
        }
      } finally {
        cnt.delete();
      }
    }

    return bestDetection;
  } finally {
    bgCrop?.delete();
    diff.delete();
    binary.delete();
    closed.delete();
    kernel.delete();
    contours.delete();
    hierarchy.delete();
  }
}

function detectByHoughCircle(
  runtime: OpenCvRuntime,
  roiGray: CvMat,
  blurred: CvMat,
  roiRect: CvRectInstance,
  config: CvPipelineConfig
): {
  detection: CoinDetection;
  circle: { cx: number; cy: number; diameterPx: number; confidence: number } | null;
} {
  const circles = new runtime.Mat();
  try {
    const minDist = Math.max(18, config.minRadiusPx * 2);
    runtime.HoughCircles(
      blurred,
      circles,
      runtime.HOUGH_GRADIENT,
      1.2,
      minDist,
      100,
      Math.max(12, config.houghParam2),
      Math.max(5, config.minRadiusPx),
      Math.max(config.minRadiusPx + 5, config.maxRadiusPx)
    );

    if (circles.cols <= 0 || circles.data32F.length < 3) {
      return { detection: emptyDetection(), circle: null };
    }

    const cxLocal = circles.data32F[0];
    const cyLocal = circles.data32F[1];
    const radius = circles.data32F[2];

    if (!Number.isFinite(cxLocal) || !Number.isFinite(cyLocal) || !Number.isFinite(radius) || radius <= 2) {
      return { detection: emptyDetection(), circle: null };
    }

    const diameter = radius * 2;
    const fullCx = roiRect.x + cxLocal;
    const fullCy = roiRect.y + cyLocal;
    const metrics = measureBoxTelemetry(runtime, roiGray, cxLocal, cyLocal, diameter);

    return {
      detection: {
        found: true,
        methodUsed: 'hough-circle',
        cx: fullCx,
        cy: fullCy,
        majorAxisPx: diameter,
        minorAxisPx: diameter,
        aspectRatio: 1,
        angleDeg: 0,
        areaPx: Math.PI * radius * radius,
        meanIntensity: metrics.meanIntensity,
        edgeEnergy: metrics.edgeEnergy,
        confidence: 0.85,
      },
      circle: {
        cx: fullCx,
        cy: fullCy,
        diameterPx: diameter,
        confidence: 0.85,
      },
    };
  } finally {
    circles.delete();
  }
}

function handleSetBackground(width: number, height: number, buffer: ArrayBuffer): void {
  if (!cv) return;
  const rgba = new cv.Mat(height, width, cv.CV_8UC4);
  const gray = new cv.Mat();
  try {
    rgba.data.set(new Uint8ClampedArray(buffer));
    cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY, 0);
    backgroundFullGray?.delete();
    backgroundFullGray = gray.clone();
    workerSelf.postMessage({ type: 'BACKGROUND_ACK', width, height });
  } finally {
    rgba.delete();
    gray.delete();
  }
}

function handleProcessFrame(
  msg: Extract<WorkerInboundMessage, { type: 'PROCESS_FRAME' | 'CALIBRATE_CIRCLE' }>
): void {
  if (!cv) {
    workerSelf.postMessage({
      type: 'ERROR',
      message: 'OpenCV.js WASM runtime is not ready yet.',
      frameId: msg.frameId,
    });
    return;
  }

  const startMs = performance.now();
  const runtime = cv;
  const rgba = new runtime.Mat(msg.height, msg.width, runtime.CV_8UC4);
  const fullGray = new runtime.Mat();
  const blurred = new runtime.Mat();
  let roiGray: CvMat | null = null;

  try {
    rgba.data.set(new Uint8ClampedArray(msg.buffer));
    runtime.cvtColor(rgba, fullGray, runtime.COLOR_RGBA2GRAY, 0);

    const roiRect = computeRoiRect(msg.width, msg.height, msg.config);
    roiGray = fullGray.roi(roiRect);

    const k = clampOddKernel(msg.config.blurKernel);
    runtime.GaussianBlur(roiGray, blurred, new runtime.Size(k, k), 0, 0, runtime.BORDER_DEFAULT);

    let detection = emptyDetection();
    let calibrationCircle: CvFrameTelemetry['calibrationCircle'] = null;

    if (msg.type === 'CALIBRATE_CIRCLE') {
      const hough = detectByHoughCircle(runtime, roiGray, blurred, roiRect, msg.config);
      detection = hough.detection;
      calibrationCircle = hough.circle;
    } else if (msg.config.method === 'hough-circle') {
      const hough = detectByHoughCircle(runtime, roiGray, blurred, roiRect, msg.config);
      detection = hough.detection;
    } else if (msg.config.method === 'motion-ellipse') {
      detection = detectByContours(runtime, roiGray, blurred, roiRect, msg.config);
    } else {
      // Hybrid: motion+ellipse first (captures tilted spinning coin), fallback to Hough circle
      detection = detectByContours(runtime, roiGray, blurred, roiRect, msg.config);
      if (!detection.found) {
        const hough = detectByHoughCircle(runtime, roiGray, blurred, roiRect, msg.config);
        if (hough.detection.found) {
          detection = hough.detection;
        }
      }
    }

    if (detection.found) {
      lastCentroid = { x: detection.cx, y: detection.cy };
    }

    prevRoiGray?.delete();
    prevRoiGray = blurred.clone();

    const telemetry: CvFrameTelemetry = {
      frameId: msg.frameId,
      timestampMs: msg.type === 'PROCESS_FRAME' ? msg.timestampMs : performance.now(),
      width: msg.width,
      height: msg.height,
      processingMs: performance.now() - startMs,
      detection,
      calibrationCircle,
    };

    workerSelf.postMessage({ type: 'TELEMETRY', telemetry });
  } finally {
    roiGray?.delete();
    rgba.delete();
    fullGray.delete();
    blurred.delete();
  }
}

workerSelf.onmessage = (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;
  if (msg.type === 'INIT') {
    initOpenCvWasm().catch((err: unknown) => {
      workerSelf.postMessage({
        type: 'ERROR',
        message: err instanceof Error ? err.message : String(err),
      });
    });
    return;
  }

  if (msg.type === 'CLEAR_BACKGROUND') {
    backgroundFullGray?.delete();
    backgroundFullGray = null;
    prevRoiGray?.delete();
    prevRoiGray = null;
    lastCentroid = null;
    return;
  }

  if (!cv) {
    initOpenCvWasm()
      .then(() => {
        if (msg.type === 'SET_BACKGROUND') {
          handleSetBackground(msg.width, msg.height, msg.buffer);
        } else {
          handleProcessFrame(msg);
        }
      })
      .catch((err: unknown) => {
        workerSelf.postMessage({
          type: 'ERROR',
          message: err instanceof Error ? err.message : String(err),
          frameId: 'frameId' in msg ? msg.frameId : undefined,
        });
      });
    return;
  }

  try {
    if (msg.type === 'SET_BACKGROUND') {
      handleSetBackground(msg.width, msg.height, msg.buffer);
    } else {
      handleProcessFrame(msg);
    }
  } catch (err) {
    workerSelf.postMessage({
      type: 'ERROR',
      message: err instanceof Error ? err.message : String(err),
      frameId: 'frameId' in msg ? msg.frameId : undefined,
    });
  }
};
