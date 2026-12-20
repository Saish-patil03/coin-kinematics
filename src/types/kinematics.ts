export type CoinFace = 'HEADS' | 'TAILS';

export type InputSourceMode = 'synthetic' | 'slowmo-video';

export type CaptureFps = 30 | 60 | 120 | 240;

export type VideoStreamTiming = 'slowmo-30fps' | 'realtime';

export type WorkerInitStatus = 'booting' | 'loading-wasm' | 'ready' | 'error';

export interface CoinPreset {
  id: string;
  label: string;
  diameterMm: number;
}

export interface RoiBox {
  /** Normalized 0..1 coordinates within frame */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CvPipelineConfig {
  /** Odd Gaussian blur kernel size (3, 5, 7, 9) */
  blurKernel: number;
  /** Minimum diff threshold floor before/with Otsu */
  minDiffThreshold: number;
  /** Minimum contour area in pixels^2 */
  minAreaPx: number;
  /** Maximum contour area in pixels^2 */
  maxAreaPx: number;
  /** Minimum contour solidity (area / convexHullArea) */
  minSolidity: number;
  /** Normalized ROI box */
  roi: RoiBox;
}

export interface CoinDetection {
  found: boolean;
  methodUsed: 'fitEllipse' | 'minAreaRect' | 'none';
  cx: number;
  cy: number;
  majorAxisPx: number;
  minorAxisPx: number;
  /** Aspect ratio r = b / a in (0, 1], approximating |cos(theta)| */
  aspectRatio: number;
  /** Orientation angle phi in degrees */
  phiDeg: number;
  areaPx: number;
  solidity: number;
  /** Mean normalized radial residual of contour points against fitted ellipse */
  ellipseResidual: number;
  confidence: number;
}

export interface CvFrameTelemetry {
  frameId: number;
  timestampSec: number;
  width: number;
  height: number;
  processingMs: number;
  detection: CoinDetection;
}

export interface TrackedSample {
  id: number;
  /** Sequential analyzed frame index */
  frameIndex: number;
  /** Source video timestamp in seconds (or synthetic t) */
  videoTimeSec: number;
  /** Physical flight time in seconds since launch */
  tSec: number;
  cxPx: number;
  cyPx: number;
  /** Height above catch line in meters (positive upwards) */
  heightMeters: number;
  majorAxisPx: number;
  minorAxisPx: number;
  aspectRatio: number;
  phiDeg: number;
  ellipseResidual: number;
  solidity: number;
  isHalfFlipCrossing: boolean;
  usedInCutoff: boolean;
}

export interface HudOverlayOptions {
  showEllipse: boolean;
  showParabola: boolean;
  showCatchLine: boolean;
  showHudReadout: boolean;
}

export interface ConfidenceBreakdown {
  totalScore: number;
  ellipseScore: number;
  meanEllipseResidual: number;
  parabolaScore: number;
  parabolaRSquared: number;
  nyquistScore: number;
  nyquistMargin: number | null;
  lowNyquistWarning: boolean;
  boundaryScore: number;
  halfTurnContinuous: number | null;
  distanceToHalfInt: number | null;
}

export interface KinematicsPrediction {
  phase: 'IDLE' | 'TRACKING' | 'CUTOFF_LOCKED' | 'LANDED';
  cutoffFraction: number;
  cutoffTimeSec: number | null;
  cutoffSampleCount: number;
  totalSampleCount: number;
  /** Maximum observed major axis a_max in pixels */
  maxMajorAxisPx: number | null;
  /** Auto-calibrated spatial scale from a_max and coin diameter mm */
  autoMetersPerPixel: number | null;
  parabolaPx: {
    y0: number;
    vyPx: number;
    gPx: number;
    rSquared: number;
  } | null;
  vyMetersPerSec: number | null;
  vxMetersPerSec: number | null;
  gEffMetersPerSec2: number | null;
  apexHeightMeters: number | null;
  tCatchSec: number | null;
  omegaRadPerSec: number | null;
  flipHz: number | null;
  observedCrossings: number;
  minAspectRatio: number | null;
  /** Diaconis non-flip wobble flag when r(t) never drops below 0.35 */
  wobbleFlag: boolean;
  /** Rounded half-turns N = round((omega * t_catch) / pi) */
  predictedHalfTurnsN: number | null;
  predictedFace: CoinFace;
  confidence: ConfidenceBreakdown;
  /** Solid fitted parabola points from t=0 to t_cutoff */
  fittedCutoffArcPx: Array<{ x: number; y: number }>;
  /** Dashed projected parabola points from t_cutoff to t_catch */
  projectedArcPx: Array<{ x: number; y: number }>;
  predictedCatchPointPx: { x: number; y: number } | null;
}

export interface CalibrationState {
  coinPresetId: string;
  coinDiameterMm: number;
  captureFps: CaptureFps;
  videoTiming: VideoStreamTiming;
  catchPlaneNormalizedY: number;
  initialFace: CoinFace;
}

export interface SyntheticConfig {
  launchSpeedMetersPerSec: number;
  horizontalDriftMetersPerSec: number;
  spinRateHz: number;
  precessionDeg: number;
  initialFace: CoinFace;
  noiseLevel: number;
  stepDelayMs: number;
}

export interface OrbTemplateStatus {
  headsLoaded: boolean;
  tailsLoaded: boolean;
  headsKeypoints: number;
  tailsKeypoints: number;
}

export interface OrbVerificationResult {
  matchedFace: CoinFace | 'INCONCLUSIVE';
  headsGoodMatches: number;
  tailsGoodMatches: number;
  headsAvgDist: number | null;
  tailsAvgDist: number | null;
  landedKeypoints: number;
  processingMs: number;
}

export interface TrialRecord {
  id: string;
  createdAt: string;
  sourceMode: InputSourceMode;
  captureFps: CaptureFps;
  coinLabel: string;
  initialFace: CoinFace;
  predictedFace: CoinFace;
  actualFace: CoinFace | null;
  confidenceScore: number;
  flipHz: number | null;
  predictedHalfTurnsN: number | null;
  wobbleFlag: boolean;
  orbVerifiedFace: CoinFace | 'INCONCLUSIVE' | null;
}

export type WorkerInboundMessage =
  | {
      type: 'INIT';
    }
  | {
      type: 'SET_BACKGROUND';
      frameId: number;
      width: number;
      height: number;
      buffer: ArrayBuffer;
    }
  | {
      type: 'CLEAR_BACKGROUND';
    }
  | {
      type: 'PROCESS_FRAME';
      frameId: number;
      timestampSec: number;
      width: number;
      height: number;
      buffer: ArrayBuffer;
      config: CvPipelineConfig;
    }
  | {
      type: 'SET_ORB_TEMPLATE';
      face: CoinFace;
      width: number;
      height: number;
      buffer: ArrayBuffer;
    }
  | {
      type: 'CLEAR_ORB_TEMPLATES';
    }
  | {
      type: 'VERIFY_LANDED_ORB';
      width: number;
      height: number;
      buffer: ArrayBuffer;
      cropHint?: {
        cx: number;
        cy: number;
        radiusPx: number;
      };
    };

export type WorkerOutboundMessage =
  | {
      type: 'STATUS';
      status: WorkerInitStatus;
      detail: string;
      opencvVersion?: string;
    }
  | {
      type: 'BACKGROUND_ACK';
      width: number;
      height: number;
    }
  | {
      type: 'TELEMETRY';
      telemetry: CvFrameTelemetry;
    }
  | {
      type: 'ORB_TEMPLATE_ACK';
      templateStatus: OrbTemplateStatus;
    }
  | {
      type: 'ORB_RESULT';
      result: OrbVerificationResult;
    }
  | {
      type: 'ERROR';
      message: string;
      frameId?: number;
    };
