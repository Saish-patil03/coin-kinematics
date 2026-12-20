import {
  GRAVITY_M_S2,
  NYQUIST_MIN_RECOMMENDED_MARGIN,
  PREDICTION_CUTOFF_FRACTION,
  WOBBLE_MIN_ASPECT_THRESHOLD,
} from '../constants/coins';
import type {
  CalibrationState,
  CoinDetection,
  CoinFace,
  ConfidenceBreakdown,
  KinematicsPrediction,
  TrackedSample,
} from '../types/kinematics';

function solve3x3(a: number[][], b: number[]): [number, number, number] | null {
  const m = [
    [a[0][0], a[0][1], a[0][2], b[0]],
    [a[1][0], a[1][1], a[1][2], b[1]],
    [a[2][0], a[2][1], a[2][2], b[2]],
  ];

  for (let col = 0; col < 3; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(m[col][col]);
    for (let row = col + 1; row < 3; row++) {
      const val = Math.abs(m[row][col]);
      if (val > maxAbs) {
        maxAbs = val;
        pivotRow = row;
      }
    }
    if (maxAbs < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = m[col];
      m[col] = m[pivotRow];
      m[pivotRow] = tmp;
    }

    const pivot = m[col][col];
    for (let row = col + 1; row < 3; row++) {
      const factor = m[row][col] / pivot;
      for (let k = col; k < 4; k++) {
        m[row][k] -= factor * m[col][k];
      }
    }
  }

  const x2 = m[2][3] / m[2][2];
  const x1 = (m[1][3] - m[1][2] * x2) / m[1][1];
  const x0 = (m[0][3] - m[0][1] * x1 - m[0][2] * x2) / m[0][0];

  if (!Number.isFinite(x0) || !Number.isFinite(x1) || !Number.isFinite(x2)) {
    return null;
  }
  return [x0, x1, x2];
}

function fitLinear(xs: number[], ys: number[]): { slope: number; intercept: number } | null {
  const n = xs.length;
  if (n < 2) return null;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sx += xs[i];
    sy += ys[i];
    sxx += xs[i] * xs[i];
    sxy += xs[i] * ys[i];
  }
  const denom = n * sxx - sx * sx;
  if (Math.abs(denom) < 1e-9) return null;
  const slope = (n * sxy - sx * sy) / denom;
  const intercept = (sy - slope * sx) / n;
  return { slope, intercept };
}

/**
 * Fit y(t) = y0 + vyPx * t + 0.5 * gPx * t^2 using least squares.
 */
function fitParabola(
  ts: number[],
  ys: number[],
  priorGPx: number
): { y0: number; vyPx: number; gPx: number; rSquared: number; usedPrior: boolean } | null {
  const n = ts.length;
  if (n < 3) return null;

  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  let s4 = 0;
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;

  for (let i = 0; i < n; i++) {
    const t = ts[i];
    const y = ys[i];
    const t2 = t * t;
    s0 += 1;
    s1 += t;
    s2 += t2;
    s3 += t2 * t;
    s4 += t2 * t2;
    b0 += y;
    b1 += t * y;
    b2 += t2 * y;
  }

  const solved = solve3x3(
    [
      [s0, s1, s2],
      [s1, s2, s3],
      [s2, s3, s4],
    ],
    [b0, b1, b2]
  );

  let y0: number;
  let vyPx: number;
  let c2: number;
  let usedPrior = false;

  // In image coordinates (+y downward), physical gravity gPx > 0 => c2 = 0.5 * gPx > 0
  if (!solved || solved[2] <= 15 || (n < 8 && solved[2] < priorGPx * 0.15)) {
    usedPrior = true;
    c2 = 0.5 * priorGPx;
    let sumT = 0;
    let sumT2 = 0;
    let sumZ = 0;
    let sumTZ = 0;
    for (let i = 0; i < n; i++) {
      const t = ts[i];
      const z = ys[i] - c2 * t * t;
      sumT += t;
      sumT2 += t * t;
      sumZ += z;
      sumTZ += t * z;
    }
    const denom = n * sumT2 - sumT * sumT;
    if (Math.abs(denom) < 1e-9) return null;
    vyPx = (n * sumTZ - sumT * sumZ) / denom;
    y0 = (sumZ - vyPx * sumT) / n;
  } else {
    [y0, vyPx, c2] = solved;
  }

  const gPx = 2 * c2;

  let meanY = 0;
  for (let i = 0; i < n; i++) meanY += ys[i];
  meanY /= n;

  let ssTot = 0;
  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    const pred = y0 + vyPx * ts[i] + c2 * ts[i] * ts[i];
    ssRes += (ys[i] - pred) ** 2;
    ssTot += (ys[i] - meanY) ** 2;
  }
  const rSquared = ssTot > 1e-6 ? Math.max(0, 1 - ssRes / ssTot) : 0.99;

  return { y0, vyPx, gPx, rSquared, usedPrior };
}

export interface CrossingEvent {
  sampleIndex: number;
  tSec: number;
  minAspect: number;
}

/**
 * Detect local minima of r(t) = b/a with sub-frame parabolic interpolation.
 */
export function detectAspectMinima(samples: TrackedSample[]): CrossingEvent[] {
  if (samples.length < 4) return [];

  const smoothed = samples.map((s, i) => {
    const prev = samples[Math.max(0, i - 1)].aspectRatio;
    const next = samples[Math.min(samples.length - 1, i + 1)].aspectRatio;
    return 0.15 * prev + 0.7 * s.aspectRatio + 0.15 * next;
  });

  const crossings: CrossingEvent[] = [];
  let lastIdx = -10;

  for (let i = 1; i < samples.length - 1; i++) {
    const rPrev = smoothed[i - 1];
    const rCurr = smoothed[i];
    const rNext = smoothed[i + 1];

    const isMin = rCurr <= rPrev && rCurr < rNext;
    const isDrop = rCurr < 0.65 && (rPrev - rCurr > 0.012 || rNext - rCurr > 0.012);

    if (isMin && isDrop && i - lastIdx >= 3) {
      const denom = rPrev - 2 * rCurr + rNext;
      let offset = 0;
      if (Math.abs(denom) > 1e-6) {
        offset = Math.max(-0.5, Math.min(0.5, (0.5 * (rPrev - rNext)) / denom));
      }
      const dtLeft = samples[i].tSec - samples[i - 1].tSec;
      const dtRight = samples[i + 1].tSec - samples[i].tSec;
      const tInterp =
        offset >= 0
          ? samples[i].tSec + offset * dtRight
          : samples[i].tSec + offset * dtLeft;

      crossings.push({
        sampleIndex: i,
        tSec: Math.max(0, tInterp),
        minAspect: samples[i].aspectRatio,
      });
      lastIdx = i;
    }
  }

  return crossings;
}

function solveCatchTime(
  y0: number,
  vyPx: number,
  gPx: number,
  catchY: number
): number | null {
  const c2 = 0.5 * gPx;
  if (c2 <= 1e-6) return null;
  const disc = vyPx * vyPx - 4 * c2 * (y0 - catchY);
  if (disc < 0) return null;
  const tCatch = (-vyPx + Math.sqrt(disc)) / (2 * c2);
  return Number.isFinite(tCatch) && tCatch > 0.04 ? tCatch : null;
}

function emptyConfidence(captureFps: number): ConfidenceBreakdown {
  return {
    totalScore: 0,
    ellipseScore: 0,
    meanEllipseResidual: 0,
    parabolaScore: 0,
    parabolaRSquared: 0,
    nyquistScore: 0,
    nyquistMargin: null,
    lowNyquistWarning: captureFps < 60,
    boundaryScore: 0,
    halfTurnContinuous: null,
    distanceToHalfInt: null,
  };
}

export function createIdlePrediction(
  initialFace: CoinFace,
  captureFps: number
): KinematicsPrediction {
  return {
    phase: 'IDLE',
    cutoffFraction: PREDICTION_CUTOFF_FRACTION,
    cutoffTimeSec: null,
    cutoffSampleCount: 0,
    totalSampleCount: 0,
    maxMajorAxisPx: null,
    autoMetersPerPixel: null,
    parabolaPx: null,
    vyMetersPerSec: null,
    vxMetersPerSec: null,
    gEffMetersPerSec2: null,
    apexHeightMeters: null,
    tCatchSec: null,
    omegaRadPerSec: null,
    flipHz: null,
    observedCrossings: 0,
    minAspectRatio: null,
    wobbleFlag: false,
    predictedHalfTurnsN: null,
    predictedFace: initialFace,
    confidence: emptyConfidence(captureFps),
    fittedCutoffArcPx: [],
    projectedArcPx: [],
    predictedCatchPointPx: null,
  };
}

export function computeKinematicsPrediction(
  samples: TrackedSample[],
  calibration: CalibrationState,
  frameWidth: number,
  frameHeight: number
): {
  prediction: KinematicsPrediction;
  crossingIndices: Set<number>;
  cutoffIndices: Set<number>;
} {
  if (samples.length === 0) {
    return {
      prediction: createIdlePrediction(calibration.initialFace, calibration.captureFps),
      crossingIndices: new Set(),
      cutoffIndices: new Set(),
    };
  }

  const catchY = calibration.catchPlaneNormalizedY * frameHeight;

  // 1. Auto-calibrate scale from maximum observed major axis a_max
  let maxMajorAxisPx = 0;
  for (const s of samples) {
    if (s.majorAxisPx > maxMajorAxisPx) {
      maxMajorAxisPx = s.majorAxisPx;
    }
  }
  const autoMetersPerPixel =
    maxMajorAxisPx > 4 ? calibration.coinDiameterMm / 1000 / maxMajorAxisPx : 0.00055;
  const priorGPx = GRAVITY_M_S2 / Math.max(1e-6, autoMetersPerPixel);

  // 2. Iteratively determine the 35% prediction cutoff window ONLY
  // Start with full observed span (up to reasonable early window) to estimate t_catch, then restrict to t <= 0.35 * t_catch.
  let cutoffTimeSec: number | null = null;
  let cutoffSamples = samples;

  if (samples.length >= 6) {
    let estCatch: number | null = null;
    for (let iter = 0; iter < 3; iter++) {
      const subset =
        estCatch !== null
          ? samples.filter((s) => s.tSec <= estCatch! * PREDICTION_CUTOFF_FRACTION)
          : samples;
      const working = subset.length >= 5 ? subset : samples.slice(0, Math.min(samples.length, 10));
      const fit = fitParabola(
        working.map((s) => s.tSec),
        working.map((s) => s.cyPx),
        priorGPx
      );
      if (!fit) break;
      const solved = solveCatchTime(fit.y0, fit.vyPx, fit.gPx, catchY);
      if (solved === null) break;
      estCatch = solved;
    }

    if (estCatch !== null) {
      cutoffTimeSec = estCatch * PREDICTION_CUTOFF_FRACTION;
      const filtered = samples.filter((s) => s.tSec <= cutoffTimeSec!);
      if (filtered.length >= 5) {
        cutoffSamples = filtered;
      }
    }
  }

  const cutoffIndices = new Set(cutoffSamples.map((s) => s.id));

  // 3. Fit least-squares parabola y(t) = y0 + vy*t + 0.5*g_px*t^2 strictly on cutoffSamples
  const quad = fitParabola(
    cutoffSamples.map((s) => s.tSec),
    cutoffSamples.map((s) => s.cyPx),
    priorGPx
  );
  const xFit = fitLinear(
    cutoffSamples.map((s) => s.tSec),
    cutoffSamples.map((s) => s.cxPx)
  );

  let vyMetersPerSec: number | null = null;
  let vxMetersPerSec: number | null = null;
  let gEffMetersPerSec2: number | null = null;
  let apexHeightMeters: number | null = null;
  let tCatchSec: number | null = null;
  let predictedCatchPointPx: { x: number; y: number } | null = null;
  const fittedCutoffArcPx: Array<{ x: number; y: number }> = [];
  const projectedArcPx: Array<{ x: number; y: number }> = [];

  if (xFit) {
    vxMetersPerSec = xFit.slope * autoMetersPerPixel;
  }

  if (quad) {
    vyMetersPerSec = -quad.vyPx * autoMetersPerPixel;
    gEffMetersPerSec2 = quad.gPx * autoMetersPerPixel;

    const c2 = 0.5 * quad.gPx;
    const tApex = -quad.vyPx / (2 * c2);
    const yApexPx = quad.y0 + quad.vyPx * tApex + c2 * tApex * tApex;
    apexHeightMeters = Math.max(0, (catchY - yApexPx) * autoMetersPerPixel);

    tCatchSec = solveCatchTime(quad.y0, quad.vyPx, quad.gPx, catchY);
    if (tCatchSec !== null) {
      cutoffTimeSec = tCatchSec * PREDICTION_CUTOFF_FRACTION;
      const cutoffSteps = 16;
      for (let i = 0; i <= cutoffSteps; i++) {
        const t = (cutoffTimeSec * i) / cutoffSteps;
        const py = quad.y0 + quad.vyPx * t + c2 * t * t;
        const px = xFit ? xFit.intercept + xFit.slope * t : cutoffSamples[cutoffSamples.length - 1].cxPx;
        fittedCutoffArcPx.push({
          x: Math.max(0, Math.min(frameWidth, px)),
          y: Math.max(0, Math.min(frameHeight, py)),
        });
      }

      const projSteps = 22;
      for (let i = 0; i <= projSteps; i++) {
        const t = cutoffTimeSec + ((tCatchSec - cutoffTimeSec) * i) / projSteps;
        const py = quad.y0 + quad.vyPx * t + c2 * t * t;
        const px = xFit ? xFit.intercept + xFit.slope * t : cutoffSamples[cutoffSamples.length - 1].cxPx;
        projectedArcPx.push({
          x: Math.max(0, Math.min(frameWidth, px)),
          y: Math.max(0, Math.min(frameHeight, py)),
        });
      }

      const catchX = xFit
        ? xFit.intercept + xFit.slope * tCatchSec
        : cutoffSamples[cutoffSamples.length - 1].cxPx;
      predictedCatchPointPx = {
        x: Math.max(0, Math.min(frameWidth, catchX)),
        y: catchY,
      };
    }
  }

  // 4. Detect aspect-ratio minima inside cutoffSamples for omega & Diaconis wobble check
  const crossings = detectAspectMinima(cutoffSamples);
  const crossingIndices = new Set(crossings.map((c) => cutoffSamples[c.sampleIndex].id));

  let minAspectRatio = 1;
  let residualSum = 0;
  for (const s of cutoffSamples) {
    if (s.aspectRatio < minAspectRatio) minAspectRatio = s.aspectRatio;
    residualSum += s.ellipseResidual;
  }
  const meanEllipseResidual = residualSum / Math.max(1, cutoffSamples.length);

  const wobbleFlag =
    cutoffSamples.length >= 8 && minAspectRatio >= WOBBLE_MIN_ASPECT_THRESHOLD;

  let omegaRadPerSec: number | null = null;
  if (crossings.length >= 2) {
    const tCross = crossings.map((c) => c.tSec);
    const phiCross = crossings.map((_, idx) => (idx + 0.5) * Math.PI);
    const omegaFit = fitLinear(tCross, phiCross);
    if (omegaFit && omegaFit.slope > 1) {
      omegaRadPerSec = omegaFit.slope;
    }
  } else if (cutoffSamples.length >= 4 && !wobbleFlag) {
    // Fallback angular rate from unwrapped arccos(r) inside early cutoff samples
    const rates: number[] = [];
    for (let i = 1; i < cutoffSamples.length; i++) {
      const dt = cutoffSamples[i].tSec - cutoffSamples[i - 1].tSec;
      if (dt > 0.0005) {
        const a0 = Math.acos(Math.max(0, Math.min(1, cutoffSamples[i - 1].aspectRatio)));
        const a1 = Math.acos(Math.max(0, Math.min(1, cutoffSamples[i].aspectRatio)));
        const dTheta = Math.abs(a1 - a0);
        if (dTheta > 0.02) {
          rates.push(dTheta / dt);
        }
      }
    }
    if (rates.length > 0) {
      omegaRadPerSec = rates.reduce((a, b) => a + b, 0) / rates.length;
    }
  }

  const flipHz = omegaRadPerSec !== null ? omegaRadPerSec / (2 * Math.PI) : null;

  // 5. Predict half-turns N = round((omega * t_catch) / pi) and landing face
  let halfTurnContinuous: number | null = null;
  let predictedHalfTurnsN: number | null = null;
  let predictedFace: CoinFace = calibration.initialFace;

  if (wobbleFlag) {
    // Diaconis non-flip wobble preserves initial face (N = 0)
    predictedHalfTurnsN = 0;
    halfTurnContinuous = 0;
    predictedFace = calibration.initialFace;
  } else if (omegaRadPerSec !== null && tCatchSec !== null) {
    halfTurnContinuous = (omegaRadPerSec * tCatchSec) / Math.PI;
    predictedHalfTurnsN = Math.round(halfTurnContinuous);
    const sameFace = Math.abs(predictedHalfTurnsN) % 2 === 0;
    predictedFace = sameFace
      ? calibration.initialFace
      : calibration.initialFace === 'HEADS'
        ? 'TAILS'
        : 'HEADS';
  }

  // 6. Transparent Physics Confidence Score (0-100%)
  const ellipseScore = Math.max(0, Math.min(25, 25 * (1 - meanEllipseResidual * 4)));
  const r2 = quad ? quad.rSquared : 0;
  const parabolaScore = Math.max(0, Math.min(25, 25 * ((r2 - 0.72) / 0.28)));

  const nyquistMargin =
    flipHz !== null && flipHz > 0.1
      ? calibration.captureFps / flipHz
      : null;
  const lowNyquistWarning =
    nyquistMargin !== null
      ? nyquistMargin < NYQUIST_MIN_RECOMMENDED_MARGIN
      : calibration.captureFps < 60;
  const nyquistScore =
    nyquistMargin !== null
      ? Math.max(0, Math.min(25, 25 * ((nyquistMargin - 2) / 14)))
      : calibration.captureFps >= 120
        ? 18
        : 8;

  let distanceToHalfInt: number | null = null;
  let boundaryScore = 12;
  if (wobbleFlag) {
    distanceToHalfInt = 1;
    boundaryScore = 24;
  } else if (halfTurnContinuous !== null) {
    const frac = halfTurnContinuous - Math.floor(halfTurnContinuous);
    distanceToHalfInt = Math.min(1, Math.abs(frac - 0.5) * 2);
    boundaryScore = 25 * distanceToHalfInt;
  }

  const totalScore = Math.round(
    Math.max(0, Math.min(100, ellipseScore + parabolaScore + nyquistScore + boundaryScore))
  );

  const latestT = samples[samples.length - 1].tSec;
  let phase: KinematicsPrediction['phase'] = 'TRACKING';
  if (tCatchSec !== null && latestT >= tCatchSec * 0.96 && samples.length > 8) {
    phase = 'LANDED';
  } else if (cutoffTimeSec !== null && latestT >= cutoffTimeSec && cutoffSamples.length >= 5) {
    phase = 'CUTOFF_LOCKED';
  }

  return {
    crossingIndices,
    cutoffIndices,
    prediction: {
      phase,
      cutoffFraction: PREDICTION_CUTOFF_FRACTION,
      cutoffTimeSec,
      cutoffSampleCount: cutoffSamples.length,
      totalSampleCount: samples.length,
      maxMajorAxisPx,
      autoMetersPerPixel,
      parabolaPx: quad
        ? {
            y0: quad.y0,
            vyPx: quad.vyPx,
            gPx: quad.gPx,
            rSquared: quad.rSquared,
          }
        : null,
      vyMetersPerSec,
      vxMetersPerSec,
      gEffMetersPerSec2,
      apexHeightMeters,
      tCatchSec,
      omegaRadPerSec,
      flipHz,
      observedCrossings: crossings.length,
      minAspectRatio,
      wobbleFlag,
      predictedHalfTurnsN,
      predictedFace,
      confidence: {
        totalScore,
        ellipseScore,
        meanEllipseResidual,
        parabolaScore,
        parabolaRSquared: r2,
        nyquistScore,
        nyquistMargin,
        lowNyquistWarning,
        boundaryScore,
        halfTurnContinuous,
        distanceToHalfInt,
      },
      fittedCutoffArcPx,
      projectedArcPx,
      predictedCatchPointPx,
    },
  };
}

export function createTrackedSample(
  id: number,
  frameIndex: number,
  videoTimeSec: number,
  tSec: number,
  detection: CoinDetection,
  metersPerPixel: number,
  catchPlaneY: number
): TrackedSample {
  return {
    id,
    frameIndex,
    videoTimeSec,
    tSec,
    cxPx: detection.cx,
    cyPx: detection.cy,
    heightMeters: (catchPlaneY - detection.cy) * metersPerPixel,
    majorAxisPx: detection.majorAxisPx,
    minorAxisPx: detection.minorAxisPx,
    aspectRatio: detection.aspectRatio,
    phiDeg: detection.phiDeg,
    ellipseResidual: detection.ellipseResidual,
    solidity: detection.solidity,
    isHalfFlipCrossing: false,
    usedInCutoff: true,
  };
}
