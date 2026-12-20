import type { CoinPreset, CvPipelineConfig, SimulatorConfig } from '../types/kinematics';

export const GRAVITY_M_S2 = 9.80665;

export const COIN_PRESETS: CoinPreset[] = [
  {
    id: 'us-quarter',
    label: 'US Quarter ($0.25)',
    diameterMm: 24.26,
    thicknessMm: 1.75,
    massGrams: 5.67,
  },
  {
    id: 'us-half-dollar',
    label: 'US Half Dollar ($0.50)',
    diameterMm: 30.61,
    thicknessMm: 2.15,
    massGrams: 11.34,
  },
  {
    id: 'us-nickel',
    label: 'US Nickel ($0.05)',
    diameterMm: 21.21,
    thicknessMm: 1.95,
    massGrams: 5.0,
  },
  {
    id: 'eur-1',
    label: 'Euro €1',
    diameterMm: 23.25,
    thicknessMm: 2.33,
    massGrams: 7.5,
  },
  {
    id: 'gbp-1',
    label: 'UK £1 (12-sided)',
    diameterMm: 23.43,
    thicknessMm: 2.8,
    massGrams: 8.75,
  },
  {
    id: 'inr-5',
    label: 'Indian ₹5 Coin',
    diameterMm: 23.0,
    thicknessMm: 1.9,
    massGrams: 6.74,
  },
  {
    id: 'custom',
    label: 'Custom Coin',
    diameterMm: 25.0,
    thicknessMm: 2.0,
    massGrams: 6.0,
  },
];

export const DEFAULT_CV_CONFIG: CvPipelineConfig = {
  method: 'hybrid',
  diffThreshold: 24,
  blurKernel: 5,
  minAreaPx: 140,
  maxAreaPx: 26000,
  houghParam2: 26,
  minRadiusPx: 10,
  maxRadiusPx: 75,
  roi: {
    x: 0.06,
    y: 0.04,
    width: 0.88,
    height: 0.9,
  },
};

export const DEFAULT_SIMULATOR_CONFIG: SimulatorConfig = {
  launchSpeedMetersPerSec: 2.95,
  horizontalDriftMetersPerSec: 0.14,
  spinRateHz: 11.5,
  precessionDeg: 11,
  initialFace: 'HEADS',
  noiseLevel: 0.08,
  paused: false,
};

export const SLOW_MO_OPTIONS: Array<{ label: string; factor: number }> = [
  { label: '1x (Real-time 30/60fps)', factor: 1 },
  { label: '2x (60fps -> 30fps)', factor: 2 },
  { label: '4x (120fps Slow-Mo)', factor: 4 },
  { label: '8x (240fps Slow-Mo)', factor: 8 },
];
