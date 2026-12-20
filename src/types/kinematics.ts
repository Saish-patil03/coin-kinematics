export type CoinFace = 'HEADS' | 'TAILS';

export type InputSourceMode = 'simulator' | 'camera' | 'video';

export type CvDetectionMethod = 'hybrid' | 'motion-ellipse' | 'hough-circle';

export type WorkerInitStatus = 'booting' | 'loading-wasm' | 'ready' | 'error';

export interface CoinPreset {
  id: string;
  label: string;
  diameterMm: number;
  thicknessMm: number;
  massGrams: number;
}

export interface RoiBox {
  /** Normalized 0..1 coordinates within frame */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CvPipelineConfig {
  method: CvDetectionMethod;
  /** Binary diff / edge sensitivity threshold (5..120) */
  diffThreshold: number;
  /** Odd Gaussian blur kernel size (3, 5, 7, 9) */
  blurKernel: number;
  /** Minimum contour area in pixels^2 */
  minAreaPx: number;
  /** Maximum contour area in pixels^2 */
  maxAreaPx: number;
  /** Hough circle accumulator threshold (15..80) */
  houghParam2: number;
  /** Expected coin pixel radius range for Hough */
  minRadiusPx: number;
  maxRadiusPx: number;
  /** Normalized ROI box */
  roi: RoiBox;
}

export interface CoinDetection {
  found: boolean;
  methodUsed: 'ellipse-contour' | 'min-area-rect' | 'hough-circle' | 'none';
  /** Pixel coordinates in full frame */
  cx: number;
  cy: number;
  /** Major & minor ellipse axes in pixels */
  majorAxisPx: number;
  minorAxisPx: number;
  /** Aspect ratio b / a in (0, 1] */
  aspectRatio: number;
  /** Orientation angle in degrees (-90..90 or 0..180 from OpenCV) */
  angleDeg: number;
  /** Contour pixel area */
  areaPx: number;
  /** Mean grayscale intensity inside detected ellipse (0..255) */
  meanIntensity: number;
  /** Edge sharpness / gradient energy score */
  edgeEnergy: number;
  /** Detection confidence score (0..1) */
  confidence: number;
}

export interface CvFrameTelemetry {
  frameId: number;
  timestampMs: number;
  width: number;
  height: number;
  processingMs: number;
  detection: CoinDetection;
  /** Calibration circle result when requested */
  calibrationCircle: {
    cx: number;
    cy: number;
    diameterPx: number;
    confidence: number;
  } | null;
}

export interface TrackedSample {
  id: number;
  /** Seconds since start of current flip */
  tSec: number;
  /** Real capture timestamp in ms */
  timestampMs: number;
  cxPx: number;
  cyPx: number;
  /** Height above catch plane in meters (positive upwards) */
  heightMeters: number;
  majorAxisPx: number;
  minorAxisPx: number;
  aspectRatio: number;
  angleDeg: number;
  meanIntensity: number;
  /** True when local minimum of b/a indicates edge-on half-flip */
  isHalfFlipCrossing: boolean;
}

export interface KinematicsPrediction {
  phase: 'IDLE' | 'CALIBRATING' | 'TRACKING' | 'CONVERGING' | 'LOCKED';
  sampleCount: number;
  flightTimeSec: number;
  /** Quadratic regression coefficients y(t) = c0 + c1*t + c2*t^2 in pixel space */
  parabolaPx: {
    c0: number;
    c1: number;
    c2: number;
    rSquared: number;
  } | null;
  /** Vertical velocity vy in m/s (positive upwards) */
  vyMetersPerSec: number | null;
  /** Horizontal drift velocity vx in m/s */
  vxMetersPerSec: number | null;
  /** Estimated effective gravity in m/s^2 from pixel/time fit */
  gEffMetersPerSec2: number | null;
  /** Predicted apex height above catch line in meters */
  apexHeightMeters: number | null;
  /** Predicted remaining time until coin crosses catch line */
  timeToCatchSec: number | null;
  /** Total predicted flight duration from launch to catch */
  totalFlightSec: number | null;
  /** Estimated angular spin rate (rad/s) */
  omegaRadPerSec: number | null;
  /** Spin rate uncertainty (rad/s) */
  omegaSigmaRadPerSec: number | null;
  /** Spin frequency in flips per second (Hz) */
  spinHz: number | null;
  /** Completed half-flips observed so far */
  observedHalfFlips: number;
  /** Predicted total half-flips at catch */
  predictedTotalHalfFlips: number | null;
  /** Estimated Diaconis precession cone angle (degrees) */
  precessionAngleDeg: number | null;
  /** Unwrapped phase angle theta(t_now) in radians */
  currentPhaseRad: number | null;
  /** Predicted landing face probabilities */
  pHeads: number;
  pTails: number;
  predictedFace: CoinFace;
  /** Confidence in binary prediction (0.5..1.0 mapped to 0..100%) */
  predictionConfidence: number;
  /** Forecasted parabolic trajectory points for overlay (in frame pixels) */
  predictedArcPx: Array<{ x: number; y: number }>;
  /** Predicted catch point (x, y) on catch plane */
  predictedCatchPointPx: { x: number; y: number } | null;
  /** Probability evolution across samples */
  probabilityHistory: Array<{ tSec: number; pHeads: number; pTails: number }>;
}

export interface CalibrationState {
  coinPresetId: string;
  coinDiameterMm: number;
  /** Calibrated coin major diameter in pixels */
  coinDiameterPx: number;
  /** Derived spatial scale (meters per pixel) */
  metersPerPixel: number;
  /** Playback / camera slow-motion factor: 1 = realtime, 4 = 120fps@30fps playback */
  slowMoFactor: number;
  /** Normalized Y position (0..1) of the catch/landing reference plane */
  catchPlaneNormalizedY: number;
  /** Starting face at launch */
  initialFace: CoinFace;
}

export interface SimulatorConfig {
  launchSpeedMetersPerSec: number;
  horizontalDriftMetersPerSec: number;
  spinRateHz: number;
  precessionDeg: number;
  initialFace: CoinFace;
  noiseLevel: number;
  paused: boolean;
}

export interface TrialRecord {
  id: string;
  createdAt: string;
  sourceMode: InputSourceMode;
  coinLabel: string;
  initialFace: CoinFace;
  predictedFace: CoinFace;
  actualFace: CoinFace | null;
  pHeads: number;
  pTails: number;
  spinHz: number | null;
  apexHeightCm: number | null;
  precessionDeg: number | null;
  totalHalfFlips: number | null;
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
      type: 'CALIBRATE_CIRCLE';
      frameId: number;
      width: number;
      height: number;
      buffer: ArrayBuffer;
      config: CvPipelineConfig;
    }
  | {
      type: 'PROCESS_FRAME';
      frameId: number;
      timestampMs: number;
      width: number;
      height: number;
      buffer: ArrayBuffer;
      config: CvPipelineConfig;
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
      type: 'ERROR';
      message: string;
      frameId?: number;
    };
