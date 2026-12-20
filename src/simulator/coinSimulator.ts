import { GRAVITY_M_S2 } from '../constants/coins';
import type { CoinFace, SimulatorConfig } from '../types/kinematics';

export interface SimRenderState {
  active: boolean;
  finished: boolean;
  elapsedSec: number;
  trueFace: CoinFace;
  trueHalfFlips: number;
  xPx: number;
  yPx: number;
  aspectRatio: number;
}

export class CoinFlipSimulator {
  private readonly width: number;
  private readonly height: number;
  private catchPlaneNormalizedY: number;
  private coinRadiusPx: number;
  private metersPerPixel: number;

  private active = false;
  private finished = false;
  private elapsedSec = 0;
  private totalFlightSec = 0;
  private startXPx = 0;
  private startYPx = 0;
  private landedFace: CoinFace = 'HEADS';
  private config: SimulatorConfig;

  constructor(
    width: number,
    height: number,
    catchPlaneNormalizedY: number,
    coinDiameterPx: number,
    metersPerPixel: number,
    config: SimulatorConfig
  ) {
    this.width = width;
    this.height = height;
    this.catchPlaneNormalizedY = catchPlaneNormalizedY;
    this.coinRadiusPx = Math.max(12, coinDiameterPx * 0.5);
    this.metersPerPixel = metersPerPixel;
    this.config = { ...config };
    this.resetToIdle();
  }

  public updateConfig(next: SimulatorConfig): void {
    this.config = { ...next };
    if (!this.active && !this.finished) {
      this.landedFace = next.initialFace;
    }
  }

  public updateGeometry(
    catchPlaneNormalizedY: number,
    coinDiameterPx: number,
    metersPerPixel: number
  ): void {
    this.catchPlaneNormalizedY = catchPlaneNormalizedY;
    this.coinRadiusPx = Math.max(12, coinDiameterPx * 0.5);
    this.metersPerPixel = metersPerPixel;
    if (!this.active && !this.finished) {
      this.startYPx = this.height * this.catchPlaneNormalizedY;
    }
  }

  public resetToIdle(): void {
    this.active = false;
    this.finished = false;
    this.elapsedSec = 0;
    this.startXPx = this.width * 0.48;
    this.startYPx = this.height * this.catchPlaneNormalizedY;
    this.landedFace = this.config.initialFace;
    this.totalFlightSec = (2 * this.config.launchSpeedMetersPerSec) / GRAVITY_M_S2;
  }

  public launchFlip(): void {
    this.active = true;
    this.finished = false;
    this.elapsedSec = 0;
    this.startXPx = this.width * 0.44;
    this.startYPx = this.height * this.catchPlaneNormalizedY;
    this.totalFlightSec = (2 * this.config.launchSpeedMetersPerSec) / GRAVITY_M_S2;
    this.landedFace = this.config.initialFace;
  }

  public step(dtSec: number): SimRenderState {
    if (this.active && !this.config.paused) {
      this.elapsedSec += dtSec;
      if (this.elapsedSec >= this.totalFlightSec) {
        this.elapsedSec = this.totalFlightSec;
        this.active = false;
        this.finished = true;
      }
    }

    const t = this.elapsedSec;
    const hMeters =
      this.active || this.finished
        ? Math.max(0, this.config.launchSpeedMetersPerSec * t - 0.5 * GRAVITY_M_S2 * t * t)
        : 0;
    const dxMeters = this.active || this.finished ? this.config.horizontalDriftMetersPerSec * t : 0;

    const xPx = Math.max(
      this.coinRadiusPx + 12,
      Math.min(this.width - this.coinRadiusPx - 12, this.startXPx + dxMeters / this.metersPerPixel)
    );
    const yPx = Math.max(
      this.coinRadiusPx + 8,
      this.startYPx - hMeters / this.metersPerPixel
    );

    const theta = 2 * Math.PI * this.config.spinRateHz * t;
    const psi = (this.config.precessionDeg * Math.PI) / 180;
    const sinPsi = Math.sin(psi);
    const cosTheta = Math.cos(theta);
    const sinTheta = Math.sin(theta);

    const aspectRatio =
      this.active || this.finished
        ? Math.max(0.05, Math.sqrt(cosTheta * cosTheta + sinPsi * sinPsi * sinTheta * sinTheta))
        : 1.0;

    const halfFlipsFloat = theta / Math.PI;
    const parity = Math.round(halfFlipsFloat) % 2;
    const visibleFace: CoinFace =
      cosTheta >= 0
        ? this.config.initialFace
        : this.config.initialFace === 'HEADS'
          ? 'TAILS'
          : 'HEADS';

    if (this.finished) {
      this.landedFace =
        parity === 0
          ? this.config.initialFace
          : this.config.initialFace === 'HEADS'
            ? 'TAILS'
            : 'HEADS';
    }

    return {
      active: this.active,
      finished: this.finished,
      elapsedSec: t,
      trueFace: this.finished ? this.landedFace : visibleFace,
      trueHalfFlips: Math.round(halfFlipsFloat),
      xPx,
      yPx,
      aspectRatio,
    };
  }

  public renderFrame(ctx: CanvasRenderingContext2D, state: SimRenderState, includeCoin = true): void {
    // 1. Clean high-contrast laboratory background
    const bgGrad = ctx.createLinearGradient(0, 0, 0, this.height);
    bgGrad.addColorStop(0, '#070c17');
    bgGrad.addColorStop(1, '#0d1526');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, this.width, this.height);

    // Subtle calibration background lines (static, excluded cleanly by OpenCV background diff!)
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
    ctx.lineWidth = 1;
    const step = 40;
    for (let x = step; x < this.width; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, this.height);
      ctx.stroke();
    }
    for (let y = step; y < this.height; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(this.width, y);
      ctx.stroke();
    }

    // Optional sensor grain
    if (this.config.noiseLevel > 0.01) {
      const specks = Math.round(this.config.noiseLevel * 120);
      ctx.fillStyle = 'rgba(226, 232, 240, 0.05)';
      for (let i = 0; i < specks; i++) {
        const nx = (Math.sin(i * 12.9898 + state.elapsedSec * 91.7) * 43758.5453) % 1;
        const ny = (Math.sin(i * 78.233 + state.elapsedSec * 47.3) * 19341.123) % 1;
        ctx.fillRect(Math.abs(nx) * this.width, Math.abs(ny) * this.height, 1.5, 1.5);
      }
    }

    if (!includeCoin) {
      return;
    }

    // 2. Render 3D-foreshortened coin ellipse
    const rx = this.coinRadiusPx;
    const ry = Math.max(2.6, this.coinRadiusPx * state.aspectRatio);
    const tiltAngle = 0.08 * Math.sin(state.elapsedSec * 7.5);
    const isHeads = state.trueFace === 'HEADS';

    ctx.save();
    ctx.translate(state.xPx, state.yPx);
    ctx.rotate(tiltAngle);

    // Metallic rim thickness edge (gives realistic glint near edge-on)
    const rimThickness = (1 - state.aspectRatio) * 4.5 + 1.5;
    ctx.fillStyle = isHeads ? '#92400e' : '#475569';
    ctx.beginPath();
    ctx.ellipse(0, rimThickness * 0.5, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    // Main face surface with specular gradient
    const coinGrad = ctx.createLinearGradient(-rx, -ry, rx, ry);
    if (isHeads) {
      coinGrad.addColorStop(0, '#fef08a');
      coinGrad.addColorStop(0.45, '#f59e0b');
      coinGrad.addColorStop(1, '#b45309');
    } else {
      coinGrad.addColorStop(0, '#f8fafc');
      coinGrad.addColorStop(0.5, '#cbd5e1');
      coinGrad.addColorStop(1, '#64748b');
    }

    ctx.fillStyle = coinGrad;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    // Outer milled rim border
    ctx.strokeStyle = isHeads ? '#fde68a' : '#f1f5f9';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Inner coin detail so foreshortening & face are unmistakable
    if (ry > 5.5) {
      ctx.strokeStyle = isHeads ? 'rgba(120, 53, 15, 0.55)' : 'rgba(51, 65, 85, 0.55)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx * 0.78, ry * 0.78, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.save();
      ctx.scale(1, state.aspectRatio);
      ctx.fillStyle = isHeads ? 'rgba(120, 53, 15, 0.85)' : 'rgba(30, 41, 59, 0.85)';
      ctx.font = `700 ${Math.round(rx * 0.78)}px ui-monospace, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(isHeads ? 'H' : 'T', 0, 1);
      ctx.restore();
    }

    ctx.restore();
  }
}
