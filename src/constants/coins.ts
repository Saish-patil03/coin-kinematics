import type { CaptureFps, CoinPreset, CvPipelineConfig, SyntheticConfig } from '../types/kinematics';

export const GRAVITY_M_S2 = 9.80665;

export const PREDICTION_CUTOFF_FRACTION = 0.35;

export const WOBBLE_MIN_ASPECT_THRESHOLD = 0.35;

export const NYQUIST_MIN_RECOMMENDED_MARGIN = 6;

export const COIN_PRESETS: CoinPreset[] = [
  {
    id: 'indian-10',
    label: 'Indian ₹10 Coin',
    diameterMm: 27.0,
  },
  {
    id: 'indian-5',
    label: 'Indian ₹5 Coin',
    diameterMm: 23.0,
  },
  {
    id: 'us-quarter',
    label: 'US Quarter ($0.25)',
    diameterMm: 24.26,
  },
  {
    id: 'custom',
    label: 'Custom Coin',
    diameterMm: 25.0,
  },
];

export const CAPTURE_FPS_OPTIONS: CaptureFps[] = [30, 60, 120, 240];

export const DEFAULT_CV_CONFIG: CvPipelineConfig = {
  blurKernel: 5,
  minDiffThreshold: 12,
  minAreaPx: 45,
  maxAreaPx: 80000,
  minSolidity: 0.45,
  roi: {
    x: 0.03,
    y: 0.03,
    width: 0.94,
    height: 0.94,
  },
};

export const DEFAULT_SYNTHETIC_CONFIG: SyntheticConfig = {
  launchSpeedMetersPerSec: 2.95,
  horizontalDriftMetersPerSec: 0.14,
  spinRateHz: 11.5,
  precessionDeg: 8,
  initialFace: 'HEADS',
  noiseLevel: 0.04,
  stepDelayMs: 6,
};
