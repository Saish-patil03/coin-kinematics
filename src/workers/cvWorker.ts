import type {
  CoinDetection,
  CoinFace,
  CvFrameTelemetry,
  CvPipelineConfig,
  OrbTemplateStatus,
  OrbVerificationResult,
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

interface CvDMatch {
  queryIdx: number;
  trainIdx: number;
  imgIdx: number;
  distance: number;
}

interface CvMat {
  readonly rows: number;
  readonly cols: number;
  readonly data: Uint8Array;
  readonly data32S: Int32Array;
  roi(rect: CvRectInstance): CvMat;
  clone(): CvMat;
  delete(): void;
}

interface CvMatVector {
  size(): number;
  get(index: number): CvMat;
  delete(): void;
}

interface CvKeyPointVector {
  size(): number;
  delete(): void;
}

interface CvDMatchVector {
  size(): number;
  get(index: number): CvDMatch;
  delete(): void;
}

interface CvOrb {
  detectAndCompute(
    image: CvMat,
    mask: CvMat,
    keypoints: CvKeyPointVector,
    descriptors: CvMat,
    useProvidedKeypoints?: boolean
  ): void;
  delete(): void;
}

interface CvBFMatcher {
  match(queryDescriptors: CvMat, trainDescriptors: CvMat, matches: CvDMatchVector): void;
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
  NORM_HAMMING: number;
  Mat: {
    new (): CvMat;
    new (rows: number, cols: number, type: number): CvMat;
    ones(rows: number, cols: number, type: number): CvMat;
  };
  MatVector: new () => CvMatVector;
  KeyPointVector: new () => CvKeyPointVector;
  DMatchVector: new () => CvDMatchVector;
  ORB: new () => CvOrb;
  BFMatcher: new (normType?: number, crossCheck?: boolean) => CvBFMatcher;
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
  minMaxLoc(src: CvMat): { minVal: number; maxVal: number; minLoc: CvPoint; maxLoc: CvPoint };
  morphologyEx(src: CvMat, dst: CvMat, op: number, kernel: CvMat): void;
  findContours(
    image: CvMat,
    contours: CvMatVector,
    hierarchy: CvMat,
    mode: number,
    method: number
  ): void;
  contourArea(contour: CvMat, oriented?: boolean): number;
  convexHull(points: CvMat, hull: CvMat, clockwise?: boolean, returnPoints?: boolean): void;
  fitEllipse(points: CvMat): CvRotatedRect;
  minAreaRect(points: CvMat): CvRotatedRect;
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
let initPromise: Promise<{ runtime: OpenCvRuntime }> | null = null;

// Static Frame 0 background grayscale image
let backgroundGray: CvMat | null = null;
let lastCentroid: { x: number; y: number } | null = null;

// Optional ORB template descriptors for post-landing verification
let headsDesc: CvMat | null = null;
let tailsDesc: CvMat | null = null;
let headsKeypointsCount = 0;
let tailsKeypointsCount = 0;

function postStatus(msg: Omit<Extract<WorkerOutboundMessage, { type: 'STATUS' }>, 'type'>): void {
  workerSelf.postMessage({ type: 'STATUS', ...msg });
}

function getOrbTemplateStatus(): OrbTemplateStatus {
  return {
    headsLoaded: headsDesc !== null && headsDesc.rows > 0,
    tailsLoaded: tailsDesc !== null && tailsDesc.rows > 0,
    headsKeypoints: headsKeypointsCount,
    tailsKeypoints: tailsKeypointsCount,
  };
}

function extractOpenCvVersion(runtime: OpenCvRuntime): string {
  try {
    const info = runtime.getBuildInformation?.() ?? '';
    const match = info.match(/General configuration for OpenCV\s+([0-9]+\.[0-9]+\.[0-9]+)/i);
    if (match?.[1]) return match[1];
  } catch {
    // Ignore optional build string parse
  }
  return '4.10.0-wasm';
}

function isRuntimeReady(candidate: unknown): candidate is OpenCvRuntime {
  if (!candidate || typeof candidate !== 'object') return false;
  const obj = candidate as Partial<OpenCvRuntime>;
  return typeof obj.Mat === 'function' && typeof obj.cvtColor === 'function';
}

async function initOpenCvWasm(): Promise<{ runtime: OpenCvRuntime }> {
  if (cv) return { runtime: cv };
  if (initPromise) return initPromise;

  initPromise = (async (): Promise<{ runtime: OpenCvRuntime }> => {
    postStatus({
      status: 'loading-wasm',
      detail: 'Loading OpenCV.js WASM in dedicated worker...',
    });

    let resolveCallbackReady: ((wrapped: { runtime: OpenCvRuntime }) => void) | null = null;
    const callbackReadyPromise = new Promise<{ runtime: OpenCvRuntime }>((resolve) => {
      resolveCallbackReady = resolve;
    });

    const notifyRuntimeReady = () => {
      if (isRuntimeReady(workerSelf.cv)) {
        resolveCallbackReady?.({ runtime: workerSelf.cv });
      } else if (isRuntimeReady(workerSelf.Module)) {
        resolveCallbackReady?.({ runtime: workerSelf.Module });
      }
    };

    workerSelf.Module = {
      onRuntimeInitialized: notifyRuntimeReady,
    };

    let loadedScript = false;
    const loadErrors: string[] = [];

    for (const url of OPENCV_CDN_URLS) {
      try {
        workerSelf.importScripts(url);
        loadedScript = true;
        break;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        loadErrors.push(`${url}: ${msg}`);
      }
    }

    if (!loadedScript) {
      throw new Error(`Failed to import OpenCV.js (${loadErrors.join(' | ')})`);
    }

    const exportedCv = workerSelf.cv as unknown;
    let runtime: OpenCvRuntime;

    // Only await genuine Promises (or factory functions returning Promises).
    // Note: Emscripten Module defines a legacy `.then(cb)` hook that passes `Module`
    // back to `cb`, so awaiting it directly causes an infinite thenable unwrap loop.
    if (exportedCv instanceof Promise) {
      const awaited = await exportedCv;
      if (!isRuntimeReady(awaited)) {
        throw new Error('OpenCV Promise resolved without a valid cv.Mat runtime');
      }
      runtime = awaited;
    } else if (isRuntimeReady(exportedCv)) {
      runtime = exportedCv;
    } else {
      if (exportedCv && typeof exportedCv === 'object') {
        const cvObj = exportedCv as OpenCvRuntime & { then?: (cb: () => void) => void };
        const prevHook = cvObj.onRuntimeInitialized;
        cvObj.onRuntimeInitialized = () => {
          prevHook?.();
          notifyRuntimeReady();
        };
        if (typeof cvObj.then === 'function') {
          try {
            cvObj.then(() => notifyRuntimeReady());
          } catch {
            // Fall back to onRuntimeInitialized and polling
          }
        }
      }

      const wrapped = await new Promise<{ runtime: OpenCvRuntime }>((resolve, reject) => {
        let settled = false;
        const pollHandle = setInterval(() => {
          notifyRuntimeReady();
        }, 50);
        const timeoutHandle = setTimeout(() => {
          if (settled) return;
          settled = true;
          clearInterval(pollHandle);
          reject(new Error('Timed out waiting for OpenCV WASM onRuntimeInitialized'));
        }, 30000);

        callbackReadyPromise.then((readyWrapped) => {
          if (settled) return;
          settled = true;
          clearInterval(pollHandle);
          clearTimeout(timeoutHandle);
          resolve(readyWrapped);
        });
      });
      runtime = wrapped.runtime;
    }

    cv = runtime;
    const version = extractOpenCvVersion(runtime);
    postStatus({
      status: 'ready',
      detail: `OpenCV ${version} WASM ready in worker`,
      opencvVersion: version,
    });
    return { runtime };
  })().catch((err: unknown) => {
    initPromise = null;
    const message = err instanceof Error ? err.message : String(err);
    postStatus({
      status: 'error',
      detail: message,
    });
    workerSelf.postMessage({
      type: 'ERROR',
      message,
    });
    throw new Error(message);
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
    phiDeg: 0,
    areaPx: 0,
    solidity: 0,
    ellipseResidual: 1,
    confidence: 0,
  };
}

function clampOddKernel(k: number): number {
  const rounded = Math.max(3, Math.min(11, Math.round(k)));
  return rounded % 2 === 0 ? rounded + 1 : rounded;
}

function computeRoiRect(runtime: OpenCvRuntime, width: number, height: number, config: CvPipelineConfig): CvRectInstance {
  const rx = Math.max(0, Math.min(width - 16, Math.floor(config.roi.x * width)));
  const ry = Math.max(0, Math.min(height - 16, Math.floor(config.roi.y * height)));
  const rw = Math.max(16, Math.min(width - rx, Math.floor(config.roi.width * width)));
  const rh = Math.max(16, Math.min(height - ry, Math.floor(config.roi.height * height)));
  return new runtime.Rect(rx, ry, rw, rh);
}

/**
 * Compute mean normalized radial residual of contour points against fitted rotated ellipse.
 * 0.0 = perfect ellipse match; >0.25 = noisy/irregular shape.
 */
function computeEllipseResidual(contour: CvMat, rect: CvRotatedRect): number {
  const pts = contour.data32S;
  const count = Math.floor(pts.length / 2);
  if (count < 5) return 0.25;

  const semiA = Math.max(1.5, Math.max(rect.size.width, rect.size.height) * 0.5);
  const semiB = Math.max(1.5, Math.min(rect.size.width, rect.size.height) * 0.5);
  // OpenCV fitEllipse angle aligns with width axis (Wait: semi-major axis angle depends on width vs height)
  const baseRad = ((rect.angle || 0) * Math.PI) / 180;
  const rotRad = rect.size.width >= rect.size.height ? baseRad : baseRad + Math.PI * 0.5;
  const cosP = Math.cos(rotRad);
  const sinP = Math.sin(rotRad);

  let sumErr = 0;
  for (let i = 0; i < count; i++) {
    const dx = pts[i * 2] - rect.center.x;
    const dy = pts[i * 2 + 1] - rect.center.y;
    const xr = dx * cosP + dy * sinP;
    const yr = -dx * sinP + dy * cosP;
    const radial = Math.hypot(xr / semiA, yr / semiB);
    sumErr += Math.abs(radial - 1);
  }
  return Math.min(1, sumErr / count);
}

function handleSetBackground(width: number, height: number, buffer: ArrayBuffer): void {
  if (!cv) return;
  const runtime = cv;
  const rgba = new runtime.Mat(height, width, runtime.CV_8UC4);
  const gray = new runtime.Mat();
  const blurred = new runtime.Mat();
  try {
    rgba.data.set(new Uint8ClampedArray(buffer));
    runtime.cvtColor(rgba, gray, runtime.COLOR_RGBA2GRAY, 0);
    runtime.GaussianBlur(gray, blurred, new runtime.Size(5, 5), 0, 0, runtime.BORDER_DEFAULT);
    backgroundGray?.delete();
    backgroundGray = blurred.clone();
    lastCentroid = null;
    workerSelf.postMessage({ type: 'BACKGROUND_ACK', width, height });
  } finally {
    rgba.delete();
    gray.delete();
    blurred.delete();
  }
}

function handleProcessFrame(
  msg: Extract<WorkerInboundMessage, { type: 'PROCESS_FRAME' }>
): void {
  if (!cv) {
    workerSelf.postMessage({
      type: 'ERROR',
      message: 'OpenCV.js WASM runtime is not ready.',
      frameId: msg.frameId,
    });
    return;
  }

  const startMs = performance.now();
  const runtime = cv;
  const k = clampOddKernel(msg.config.blurKernel);

  const rgba = new runtime.Mat(msg.height, msg.width, runtime.CV_8UC4);
  const fullGray = new runtime.Mat();
  const roiBlurred = new runtime.Mat();
  const diff = new runtime.Mat();
  const binary = new runtime.Mat();
  const cleaned = new runtime.Mat();
  const kernel = runtime.Mat.ones(5, 5, runtime.CV_8U);
  const contours = new runtime.MatVector();
  const hierarchy = new runtime.Mat();

  let roiGray: CvMat | null = null;
  let bgRoi: CvMat | null = null;

  try {
    rgba.data.set(new Uint8ClampedArray(msg.buffer));
    runtime.cvtColor(rgba, fullGray, runtime.COLOR_RGBA2GRAY, 0);

    const roiRect = computeRoiRect(runtime, msg.width, msg.height, msg.config);
    roiGray = fullGray.roi(roiRect);
    runtime.GaussianBlur(
      roiGray,
      roiBlurred,
      new runtime.Size(k, k),
      0,
      0,
      runtime.BORDER_DEFAULT
    );

    let detection = emptyDetection();
    let hasSignal = true;

    if (
      backgroundGray &&
      backgroundGray.cols === msg.width &&
      backgroundGray.rows === msg.height
    ) {
      bgRoi = backgroundGray.roi(roiRect);
      runtime.absdiff(roiBlurred, bgRoi, diff);
      const minMax = runtime.minMaxLoc(diff);
      if (minMax.maxVal < msg.config.minDiffThreshold) {
        hasSignal = false;
      } else {
        const otsuThresh = runtime.threshold(
          diff,
          binary,
          0,
          255,
          runtime.THRESH_BINARY + runtime.THRESH_OTSU
        );
        if (otsuThresh < msg.config.minDiffThreshold) {
          runtime.threshold(
            diff,
            binary,
            msg.config.minDiffThreshold,
            255,
            runtime.THRESH_BINARY
          );
        }
      }
    } else {
      runtime.threshold(
        roiBlurred,
        binary,
        0,
        255,
        runtime.THRESH_BINARY + runtime.THRESH_OTSU
      );
    }

    if (hasSignal) {
      runtime.morphologyEx(binary, cleaned, runtime.MORPH_OPEN, kernel);
      runtime.morphologyEx(cleaned, cleaned, runtime.MORPH_CLOSE, kernel);
      runtime.findContours(
        cleaned,
        contours,
        hierarchy,
        runtime.RETR_EXTERNAL,
        runtime.CHAIN_APPROX_SIMPLE
      );

      let bestScore = -Infinity;
      const maxAxisBound = Math.max(roiRect.width, roiRect.height) * 0.68;
      const count = contours.size();

      for (let i = 0; i < count; i++) {
        const cnt = contours.get(i);
        const hull = new runtime.Mat();
        try {
          const area = runtime.contourArea(cnt, false);
          if (area < msg.config.minAreaPx || area > msg.config.maxAreaPx) {
            continue;
          }

          runtime.convexHull(cnt, hull, false, true);
          const hullArea = Math.max(1, runtime.contourArea(hull, false));
          const solidity = Math.min(1, area / hullArea);
          if (solidity < msg.config.minSolidity) {
            continue;
          }

          let rect: CvRotatedRect;
          let methodUsed: 'fitEllipse' | 'minAreaRect' = 'minAreaRect';
          if (cnt.rows >= 5) {
            try {
              rect = runtime.fitEllipse(cnt);
              methodUsed = 'fitEllipse';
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
          if (major > maxAxisBound || major < 6) {
            continue;
          }

          const residual = computeEllipseResidual(cnt, rect);
          const fullCx = roiRect.x + rect.center.x;
          const fullCy = roiRect.y + rect.center.y;
          const aspectRatio = Math.max(0.02, Math.min(1, minor / major));

          let continuityScore = 0.5;
          if (lastCentroid) {
            const dist = Math.hypot(fullCx - lastCentroid.x, fullCy - lastCentroid.y);
            continuityScore = Math.exp(-dist / 130);
          }

          const fitQuality = Math.max(0, 1 - residual * 2.5);
          const score = solidity * 0.4 + fitQuality * 0.35 + continuityScore * 0.25;

          if (score > bestScore) {
            bestScore = score;
            detection = {
              found: true,
              methodUsed,
              cx: fullCx,
              cy: fullCy,
              majorAxisPx: major,
              minorAxisPx: minor,
              aspectRatio,
              phiDeg: Number.isFinite(rect.angle) ? rect.angle : 0,
              areaPx: area,
              solidity,
              ellipseResidual: residual,
              confidence: Math.max(0.1, Math.min(0.99, score)),
            };
          }
        } finally {
          hull.delete();
          cnt.delete();
        }
      }
    }

    if (detection.found) {
      lastCentroid = { x: detection.cx, y: detection.cy };
    }

    const telemetry: CvFrameTelemetry = {
      frameId: msg.frameId,
      timestampSec: msg.timestampSec,
      width: msg.width,
      height: msg.height,
      processingMs: performance.now() - startMs,
      detection,
    };

    workerSelf.postMessage({ type: 'TELEMETRY', telemetry });
  } finally {
    bgRoi?.delete();
    roiGray?.delete();
    rgba.delete();
    fullGray.delete();
    roiBlurred.delete();
    diff.delete();
    binary.delete();
    cleaned.delete();
    kernel.delete();
    contours.delete();
    hierarchy.delete();
  }
}

function handleSetOrbTemplate(
  face: CoinFace,
  width: number,
  height: number,
  buffer: ArrayBuffer
): void {
  if (!cv) return;
  const runtime = cv;
  const rgba = new runtime.Mat(height, width, runtime.CV_8UC4);
  const gray = new runtime.Mat();
  const mask = new runtime.Mat();
  const orb = new runtime.ORB();
  const keypoints = new runtime.KeyPointVector();
  const descriptors = new runtime.Mat();

  try {
    rgba.data.set(new Uint8ClampedArray(buffer));
    runtime.cvtColor(rgba, gray, runtime.COLOR_RGBA2GRAY, 0);
    orb.detectAndCompute(gray, mask, keypoints, descriptors, false);

    if (face === 'HEADS') {
      headsDesc?.delete();
      headsDesc = descriptors.clone();
      headsKeypointsCount = keypoints.size();
    } else {
      tailsDesc?.delete();
      tailsDesc = descriptors.clone();
      tailsKeypointsCount = keypoints.size();
    }

    workerSelf.postMessage({
      type: 'ORB_TEMPLATE_ACK',
      templateStatus: getOrbTemplateStatus(),
    });
  } finally {
    rgba.delete();
    gray.delete();
    mask.delete();
    orb.delete();
    keypoints.delete();
    descriptors.delete();
  }
}

function scoreOrbMatches(
  runtime: OpenCvRuntime,
  matcher: CvBFMatcher,
  landedDesc: CvMat,
  templateDesc: CvMat | null
): { goodCount: number; avgDist: number | null } {
  if (!templateDesc || templateDesc.rows === 0 || landedDesc.rows === 0) {
    return { goodCount: 0, avgDist: null };
  }
  const matches = new runtime.DMatchVector();
  try {
    matcher.match(landedDesc, templateDesc, matches);
    const total = matches.size();
    let goodCount = 0;
    let distSum = 0;
    for (let i = 0; i < total; i++) {
      const m = matches.get(i);
      if (m.distance < 55) {
        goodCount++;
        distSum += m.distance;
      }
    }
    return {
      goodCount,
      avgDist: goodCount > 0 ? distSum / goodCount : null,
    };
  } finally {
    matches.delete();
  }
}

function handleVerifyLandedOrb(
  msg: Extract<WorkerInboundMessage, { type: 'VERIFY_LANDED_ORB' }>
): void {
  if (!cv) return;
  const startMs = performance.now();
  const runtime = cv;

  const rgba = new runtime.Mat(msg.height, msg.width, runtime.CV_8UC4);
  const fullGray = new runtime.Mat();
  const mask = new runtime.Mat();
  const orb = new runtime.ORB();
  const keypoints = new runtime.KeyPointVector();
  const landedDesc = new runtime.Mat();
  const matcher = new runtime.BFMatcher(runtime.NORM_HAMMING, true);
  let croppedGray: CvMat | null = null;

  try {
    rgba.data.set(new Uint8ClampedArray(msg.buffer));
    runtime.cvtColor(rgba, fullGray, runtime.COLOR_RGBA2GRAY, 0);

    let targetMat = fullGray;
    if (msg.cropHint) {
      const pad = Math.max(48, Math.round(msg.cropHint.radiusPx * 1.8));
      const x0 = Math.max(0, Math.round(msg.cropHint.cx - pad));
      const y0 = Math.max(0, Math.round(msg.cropHint.cy - pad));
      const w = Math.max(16, Math.min(msg.width - x0, pad * 2));
      const h = Math.max(16, Math.min(msg.height - y0, pad * 2));
      croppedGray = fullGray.roi(new runtime.Rect(x0, y0, w, h));
      targetMat = croppedGray;
    }

    orb.detectAndCompute(targetMat, mask, keypoints, landedDesc, false);

    const headsRes = scoreOrbMatches(runtime, matcher, landedDesc, headsDesc);
    const tailsRes = scoreOrbMatches(runtime, matcher, landedDesc, tailsDesc);

    let matchedFace: OrbVerificationResult['matchedFace'] = 'INCONCLUSIVE';
    if (headsRes.goodCount > tailsRes.goodCount && headsRes.goodCount >= 3) {
      matchedFace = 'HEADS';
    } else if (tailsRes.goodCount > headsRes.goodCount && tailsRes.goodCount >= 3) {
      matchedFace = 'TAILS';
    } else if (
      headsRes.goodCount === tailsRes.goodCount &&
      headsRes.goodCount >= 3 &&
      headsRes.avgDist !== null &&
      tailsRes.avgDist !== null
    ) {
      matchedFace = headsRes.avgDist <= tailsRes.avgDist ? 'HEADS' : 'TAILS';
    }

    workerSelf.postMessage({
      type: 'ORB_RESULT',
      result: {
        matchedFace,
        headsGoodMatches: headsRes.goodCount,
        tailsGoodMatches: tailsRes.goodCount,
        headsAvgDist: headsRes.avgDist,
        tailsAvgDist: tailsRes.avgDist,
        landedKeypoints: keypoints.size(),
        processingMs: performance.now() - startMs,
      },
    });
  } finally {
    croppedGray?.delete();
    rgba.delete();
    fullGray.delete();
    mask.delete();
    orb.delete();
    keypoints.delete();
    landedDesc.delete();
    matcher.delete();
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
    backgroundGray?.delete();
    backgroundGray = null;
    lastCentroid = null;
    return;
  }

  if (msg.type === 'CLEAR_ORB_TEMPLATES') {
    headsDesc?.delete();
    tailsDesc?.delete();
    headsDesc = null;
    tailsDesc = null;
    headsKeypointsCount = 0;
    tailsKeypointsCount = 0;
    workerSelf.postMessage({
      type: 'ORB_TEMPLATE_ACK',
      templateStatus: getOrbTemplateStatus(),
    });
    return;
  }

  const execute = () => {
    try {
      if (msg.type === 'SET_BACKGROUND') {
        handleSetBackground(msg.width, msg.height, msg.buffer);
      } else if (msg.type === 'PROCESS_FRAME') {
        handleProcessFrame(msg);
      } else if (msg.type === 'SET_ORB_TEMPLATE') {
        handleSetOrbTemplate(msg.face, msg.width, msg.height, msg.buffer);
      } else if (msg.type === 'VERIFY_LANDED_ORB') {
        handleVerifyLandedOrb(msg);
      }
    } catch (err) {
      workerSelf.postMessage({
        type: 'ERROR',
        message: err instanceof Error ? err.message : String(err),
        frameId: 'frameId' in msg ? msg.frameId : undefined,
      });
    }
  };

  if (!cv) {
    initOpenCvWasm()
      .then(execute)
      .catch((err: unknown) => {
        workerSelf.postMessage({
          type: 'ERROR',
          message: err instanceof Error ? err.message : String(err),
          frameId: 'frameId' in msg ? msg.frameId : undefined,
        });
      });
    return;
  }

  execute();
};
