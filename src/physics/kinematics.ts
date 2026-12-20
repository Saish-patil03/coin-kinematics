import { GRAVITY_M_S2 } from '../constants/coins';
import type {
  CalibrationState,
  CoinDetection,
  CoinFace,
  KinematicsPrediction,
  TrackedSample,
} from '../types/kinematics';

/**
 * Abramowitz & Stegun 7.1.26 rational approximation for error function erf(x).
 * Maximum error < 1.5e-7.
 */
function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t *
      Math.exp(-ax * ax);
  return sign * y;
}

function normalCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

/**
 * Solve 3x3 linear system A * x = b using Gaussian elimination with partial pivoting.
 */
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
    if (maxAbs < 1e-10) {
      return null;
    }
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

function fitQuadratic(
  ts: number[],
  ys: number[],
  priorC2Px: number
): { c0: number; c1: number; c2: number; rSquared: number; usedPrior: boolean } | null {
  const n = ts.length;
  if (n < 3) {
    return null;
  }

  // Fit y(t) = c0 + c1*t + c2*t^2 with slightly higher weight on recent frames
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
    const w = 0.65 + 0.35 * (i / Math.max(1, n - 1));
    const t2 = t * t;
    s0 += w;
    s1 += w * t;
    s2 += w * t2;
    s3 += w * t2 * t;
    s4 += w * t2 * t2;
    b0 += w * y;
    b1 += w * t * y;
    b2 += w * t2 * y;
  }

  const solved = solve3x3(
    [
      [s0, s1, s2],
      [s1, s2, s3],
      [s2, s3, s4],
    ],
    [b0, b1, b2]
  );

  let c0: number;
  let c1: number;
  let c2: number;
  let usedPrior = false;

  // Early in flight or under noise, unconstrained c2 can dip negative/small; regularize with g prior.
  if (!solved || (n < 10 && solved[2] < priorC2Px * 0.25) || solved[2] <= 5) {
    usedPrior = true;
    c2 = priorC2Px;
    // Fit y - c2*t^2 = c0 + c1*t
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
    if (Math.abs(denom) < 1e-9) {
      return null;
    }
    c1 = (n * sumTZ - sumT * sumZ) / denom;
    c0 = (sumZ - c1 * sumT) / n;
  } else {
    [c0, c1, c2] = solved;
  }

  let meanY = 0;
  for (let i = 0; i < n; i++) meanY += ys[i];
  meanY /= n;

  let ssTot = 0;
  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    const pred = c0 + c1 * ts[i] + c2 * ts[i] * ts[i];
    ssRes += (ys[i] - pred) ** 2;
    ssTot += (ys[i] - meanY) ** 2;
  }
  const rSquared = ssTot > 1e-6 ? Math.max(0, 1 - ssRes / ssTot) : 0.99;

  return { c0, c1, c2, rSquared, usedPrior };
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

export interface CrossingEvent {
  sampleIndex: number;
  tSec: number;
  minAspect: number;
}

/**
 * Detect local minima in b/a aspect ratio corresponding to edge-on half-flips (theta = (k - 0.5) * pi).
 * Applies 3-point parabolic sub-sample interpolation for accurate crossing timestamps.
 */
export function detectHalfFlipCrossings(samples: TrackedSample[]): CrossingEvent[] {
  if (samples.length < 4) return [];

  const smoothed = samples.map((s, i) => {
    const prev = samples[Math.max(0, i - 1)].aspectRatio;
    const next = samples[Math.min(samples.length - 1, i + 1)].aspectRatio;
    return 0.2 * prev + 0.6 * s.aspectRatio + 0.2 * next;
  });

  const crossings: CrossingEvent[] = [];
  let lastAcceptedIdx = -10;

  for (let i = 1; i < samples.length - 1; i++) {
    const rPrev = smoothed[i - 1];
    const rCurr = smoothed[i];
    const rNext = smoothed[i + 1];

    const isLocalMin = rCurr <= rPrev && rCurr < rNext;
    const isEdgeLike = rCurr < 0.64 && (rPrev - rCurr > 0.015 || rNext - rCurr > 0.015);

    if (isLocalMin && isEdgeLike && i - lastAcceptedIdx >= 3) {
      // Parabolic vertex offset in sample index units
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
      lastAcceptedIdx = i;
    }
  }

  return crossings;
}

export function createIdlePrediction(initialFace: CoinFace): KinematicsPrediction {
  return {
    phase: 'IDLE',
    sampleCount: 0,
    flightTimeSec: 0,
    parabolaPx: null,
    vyMetersPerSec: null,
    vxMetersPerSec: null,
    gEffMetersPerSec2: null,
    apexHeightMeters: null,
    timeToCatchSec: null,
    totalFlightSec: null,
    omegaRadPerSec: null,
    omegaSigmaRadPerSec: null,
    spinHz: null,
    observedHalfFlips: 0,
    predictedTotalHalfFlips: null,
    precessionAngleDeg: null,
    currentPhaseRad: null,
    pHeads: initialFace === 'HEADS' ? 0.508 : 0.492,
    pTails: initialFace === 'TAILS' ? 0.508 : 0.492,
    predictedFace: initialFace,
    predictionConfidence: 50.8,
    predictedArcPx: [],
    predictedCatchPointPx: null,
    probabilityHistory: [],
  };
}

export function computeKinematicsPrediction(
  samples: TrackedSample[],
  calibration: CalibrationState,
  frameWidth: number,
  frameHeight: number,
  previousProbHistory: Array<{ tSec: number; pHeads: number; pTails: number }>
): {
  prediction: KinematicsPrediction;
  crossingIndices: Set<number>;
} {
  if (samples.length === 0) {
    return {
      prediction: createIdlePrediction(calibration.initialFace),
      crossingIndices: new Set(),
    };
  }

  const latest = samples[samples.length - 1];
  const catchY = calibration.catchPlaneNormalizedY * frameHeight;
  const mPerPx = calibration.metersPerPixel;
  const priorC2Px = (0.5 * GRAVITY_M_S2) / Math.max(1e-6, mPerPx);

  const ts = samples.map((s) => s.tSec);
  const xs = samples.map((s) => s.cxPx);
  const ys = samples.map((s) => s.cyPx);

  // 1. Vertical parabolic fit & horizontal drift
  const quad = fitQuadratic(ts, ys, priorC2Px);
  const xFit = fitLinear(ts, xs);

  let vyMetersPerSec: number | null = null;
  let vxMetersPerSec: number | null = null;
  let gEffMetersPerSec2: number | null = null;
  let apexHeightMeters: number | null = null;
  let timeToCatchSec: number | null = null;
  let totalFlightSec: number | null = null;
  let predictedCatchPointPx: { x: number; y: number } | null = null;
  const predictedArcPx: Array<{ x: number; y: number }> = [];

  if (xFit) {
    vxMetersPerSec = xFit.slope * mPerPx;
  }

  if (quad) {
    const { c0, c1, c2 } = quad;
    // Current vertical speed (positive upwards, image Y is downward)
    const vyPxPerSecNow = -(c1 + 2 * c2 * latest.tSec);
    vyMetersPerSec = vyPxPerSecNow * mPerPx;
    gEffMetersPerSec2 = 2 * c2 * mPerPx;

    const tApex = -c1 / (2 * c2);
    const yApexPx = c0 + c1 * tApex + c2 * tApex * tApex;
    apexHeightMeters = Math.max(0, (catchY - yApexPx) * mPerPx);

    // Solve c0 + c1*t + c2*t^2 = catchY
    const disc = c1 * c1 - 4 * c2 * (c0 - catchY);
    if (disc >= 0) {
      const sqrtDisc = Math.sqrt(disc);
      const tCatch = (-c1 + sqrtDisc) / (2 * c2);
      if (tCatch >= latest.tSec) {
        totalFlightSec = tCatch;
        timeToCatchSec = Math.max(0, tCatch - latest.tSec);
      } else {
        totalFlightSec = latest.tSec;
        timeToCatchSec = 0;
      }

      const endT = Math.max(latest.tSec, totalFlightSec ?? latest.tSec);
      const steps = 26;
      for (let i = 0; i <= steps; i++) {
        const tSample = latest.tSec + ((endT - latest.tSec) * i) / steps;
        const pxY = c0 + c1 * tSample + c2 * tSample * tSample;
        const pxX = xFit ? xFit.intercept + xFit.slope * tSample : latest.cxPx;
        predictedArcPx.push({
          x: Math.max(0, Math.min(frameWidth, pxX)),
          y: Math.max(0, Math.min(frameHeight, pxY)),
        });
      }
      const catchX = xFit ? xFit.intercept + xFit.slope * endT : latest.cxPx;
      predictedCatchPointPx = {
        x: Math.max(0, Math.min(frameWidth, catchX)),
        y: catchY,
      };
    }
  }

  // 2. Angular velocity, precession cone angle, and half-flip counting
  const crossings = detectHalfFlipCrossings(samples);
  const crossingIndices = new Set(crossings.map((c) => c.sampleIndex));
  const observedHalfFlips = crossings.length;

  let minObservedAspect = 1;
  for (const s of samples) {
    if (s.aspectRatio < minObservedAspect) {
      minObservedAspect = s.aspectRatio;
    }
  }
  const precessionAngleDeg =
    samples.length >= 4
      ? (Math.asin(Math.max(0, Math.min(0.95, minObservedAspect))) * 180) / Math.PI
      : null;

  let omegaRadPerSec: number | null = null;
  let omegaSigmaRadPerSec: number | null = null;
  let currentPhaseRad: number | null = null;

  if (crossings.length >= 2) {
    // Fit linear phase: crossing k (0-indexed) corresponds to phase (k + 0.5) * pi
    const tCross = crossings.map((c) => c.tSec);
    const phiCross = crossings.map((_, idx) => (idx + 0.5) * Math.PI);
    const omegaFit = fitLinear(tCross, phiCross);
    if (omegaFit && omegaFit.slope > 1) {
      omegaRadPerSec = omegaFit.slope;
      // Estimate spin rate uncertainty from inter-crossing period jitter
      const periods: number[] = [];
      for (let i = 1; i < crossings.length; i++) {
        const dt = crossings[i].tSec - crossings[i - 1].tSec;
        if (dt > 0.005) {
          periods.push(Math.PI / dt);
        }
      }
      if (periods.length >= 2) {
        const meanW = periods.reduce((acc, v) => acc + v, 0) / periods.length;
        const variance =
          periods.reduce((acc, v) => acc + (v - meanW) ** 2, 0) / periods.length;
        omegaSigmaRadPerSec = Math.max(1.2, Math.sqrt(variance) / Math.sqrt(periods.length));
      } else {
        omegaSigmaRadPerSec = Math.max(2.5, omegaRadPerSec * 0.08);
      }

      const lastCross = crossings[crossings.length - 1];
      const lastCrossPhase = (crossings.length - 0.5) * Math.PI;
      currentPhaseRad = lastCrossPhase + omegaRadPerSec * (latest.tSec - lastCross.tSec);
    }
  } else if (samples.length >= 3) {
    // Early-flight derivative estimate using arccos(r) unwrapped monotonically
    const rFloor = crossings.length === 1 ? crossings[0].minAspect * 0.9 : 0.04;
    const normCos = (r: number) => {
      const denom = Math.max(0.15, 1 - rFloor * rFloor);
      return Math.sqrt(Math.max(0, Math.min(1, (r * r - rFloor * rFloor) / denom)));
    };

    const windowStart = Math.max(0, samples.length - 6);
    const rates: number[] = [];
    for (let i = windowStart + 1; i < samples.length; i++) {
      const dt = samples[i].tSec - samples[i - 1].tSec;
      if (dt > 0.001) {
        const a0 = Math.acos(normCos(samples[i - 1].aspectRatio));
        const a1 = Math.acos(normCos(samples[i].aspectRatio));
        const dTheta = Math.abs(a1 - a0);
        if (dTheta > 0.03) {
          rates.push(dTheta / dt);
        }
      }
    }
    if (rates.length > 0) {
      const avgRate = rates.reduce((a, b) => a + b, 0) / rates.length;
      omegaRadPerSec = Math.max(4, Math.min(220, avgRate));
      omegaSigmaRadPerSec = Math.max(8, omegaRadPerSec * 0.28);
      if (crossings.length === 1) {
        currentPhaseRad = 0.5 * Math.PI + omegaRadPerSec * (latest.tSec - crossings[0].tSec);
      } else {
        currentPhaseRad = Math.acos(normCos(latest.aspectRatio));
      }
    }
  }

  // 3. Probabilistic Gaussian parity integration at catch time
  let pSameFace = 0.508; // Diaconis dynamical bias prior for starting face
  let predictedTotalHalfFlips: number | null = null;

  if (
    omegaRadPerSec !== null &&
    currentPhaseRad !== null &&
    timeToCatchSec !== null
  ) {
    const thetaCatch = currentPhaseRad + omegaRadPerSec * timeToCatchSec;
    predictedTotalHalfFlips = thetaCatch / Math.PI;

    const r2Penalty = quad ? (1 - quad.rSquared) * 0.35 : 0.12;
    const tCatchSigma = Math.max(0.004, r2Penalty + (quad?.usedPrior ? 0.025 : 0.006));
    const wSigma = omegaSigmaRadPerSec ?? omegaRadPerSec * 0.15;

    const sigmaTheta = Math.max(
      0.16,
      Math.hypot(0.18, wSigma * timeToCatchSec, omegaRadPerSec * tCatchSigma)
    );

    const centerN = Math.round(thetaCatch / Math.PI);
    let massSame = 0;
    let massOpp = 0;
    for (let n = centerN - 14; n <= centerN + 14; n++) {
      const lower = (n - 0.5) * Math.PI;
      const upper = (n + 0.5) * Math.PI;
      const prob = normalCdf((upper - thetaCatch) / sigmaTheta) - normalCdf((lower - thetaCatch) / sigmaTheta);
      if (Math.abs(n) % 2 === 0) {
        massSame += prob;
      } else {
        massOpp += prob;
      }
    }

    const totalMass = massSame + massOpp;
    if (totalMass > 1e-6) {
      pSameFace = massSame / totalMass;
    }
  }

  const pHeads =
    calibration.initialFace === 'HEADS' ? pSameFace : 1 - pSameFace;
  const pTails = 1 - pHeads;
  const predictedFace: CoinFace = pHeads >= pTails ? 'HEADS' : 'TAILS';
  const predictionConfidence = Math.max(pHeads, pTails) * 100;

  let phase: KinematicsPrediction['phase'] = 'TRACKING';
  if (timeToCatchSec !== null && timeToCatchSec <= 0.035 && samples.length >= 6) {
    phase = 'LOCKED';
  } else if (crossings.length >= 2 && predictionConfidence >= 72) {
    phase = 'CONVERGING';
  }

  const probabilityHistory = [
    ...previousProbHistory,
    { tSec: latest.tSec, pHeads, pTails },
  ].slice(-180);

  return {
    crossingIndices,
    prediction: {
      phase,
      sampleCount: samples.length,
      flightTimeSec: latest.tSec,
      parabolaPx: quad
        ? {
            c0: quad.c0,
            c1: quad.c1,
            c2: quad.c2,
            rSquared: quad.rSquared,
          }
        : null,
      vyMetersPerSec,
      vxMetersPerSec,
      gEffMetersPerSec2,
      apexHeightMeters,
      timeToCatchSec,
      totalFlightSec,
      omegaRadPerSec,
      omegaSigmaRadPerSec,
      spinHz: omegaRadPerSec !== null ? omegaRadPerSec / (2 * Math.PI) : null,
      observedHalfFlips,
      predictedTotalHalfFlips,
      precessionAngleDeg,
      currentPhaseRad,
      pHeads,
      pTails,
      predictedFace,
      predictionConfidence,
      predictedArcPx,
      predictedCatchPointPx,
      probabilityHistory,
    },
  };
}

export function formatMeters(m: number | null): string {
  if (m === null || !Number.isFinite(m)) return '—';
  return `${(m * 100).toFixed(1)} cm`;
}

export function createDetectionSample(
  id: number,
  tSec: number,
  timestampMs: number,
  detection: CoinDetection,
  calibration: CalibrationState,
  frameHeight: number
): TrackedSample {
  const catchY = calibration.catchPlaneNormalizedY * frameHeight;
  return {
    id,
    tSec,
    timestampMs,
    cxPx: detection.cx,
    cyPx: detection.cy,
    heightMeters: (catchY - detection.cy) * calibration.metersPerPixel,
    majorAxisPx: detection.majorAxisPx,
    minorAxisPx: detection.minorAxisPx,
    aspectRatio: detection.aspectRatio,
    angleDeg: detection.angleDeg,
    meanIntensity: detection.meanIntensity,
    isHalfFlipCrossing: false,
  };
}
