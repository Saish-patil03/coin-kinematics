import { GRAVITY_M_S2 } from '../constants/coins';
import type { CoinFace, SyntheticConfig } from '../types/kinematics';

export interface SynthFrameState {
  frameIndex: number;
  tSec: number;
  totalFlightSec: number;
  finished: boolean;
  trueFace: CoinFace;
  trueHalfTurns: number;
  xPx: number;
  yPx: number;
  aspectRatio: number;
}

/**
 * Deterministic 240fps synthetic physics coin-toss renderer.
 * Draws onto an offscreen/target 2D canvas without any animation loop.
 */
export class DeterministicCoinSimulator {
  public readonly width: number;
  public readonly height: number;
  private catchPlaneNormalizedY: number;
  private coinRadiusPx: number;
  private metersPerPixel: number;
  private config: SyntheticConfig;

  constructor(
    width: number,
    height: number,
    catchPlaneNormalizedY: number,
    coinDiameterMm: number,
    config: SyntheticConfig
  ) {
    this.width = width;
    this.height = height;
    this.catchPlaneNormalizedY = catchPlaneNormalizedY;
    this.coinRadiusPx = 28;
    this.metersPerPixel = coinDiameterMm / 1000 / (this.coinRadiusPx * 2);
    this.config = { ...config };
  }

  public updateConfig(next: SyntheticConfig): void {
    this.config = { ...next };
  }

  public updateGeometry(catchPlaneNormalizedY: number, coinDiameterMm: number): void {
    this.catchPlaneNormalizedY = catchPlaneNormalizedY;
    this.metersPerPixel = coinDiameterMm / 1000 / (this.coinRadiusPx * 2);
  }

  public getTotalFlightSec(): number {
    return (2 * this.config.launchSpeedMetersPerSec) / GRAVITY_M_S2;
  }

  public getCoinDiameterPx(): number {
    return this.coinRadiusPx * 2;
  }

  public evaluateFrame(frameIndex: number, captureFps: number): SynthFrameState {
    const totalFlightSec = this.getTotalFlightSec();
    const tRaw = frameIndex / Math.max(30, captureFps);
    const finished = tRaw >= totalFlightSec;
    const tSec = Math.min(totalFlightSec, Math.max(0, tRaw));

    const startX = this.width * 0.42;
    const startY = this.height * this.catchPlaneNormalizedY;

    const hMeters = Math.max(
      0,
      this.config.launchSpeedMetersPerSec * tSec - 0.5 * GRAVITY_M_S2 * tSec * tSec
    );
    const dxMeters = this.config.horizontalDriftMetersPerSec * tSec;

    const xPx = Math.max(
      this.coinRadiusPx + 14,
      Math.min(this.width - this.coinRadiusPx - 14, startX + dxMeters / this.metersPerPixel)
    );
    const yPx = Math.max(
      this.coinRadiusPx + 10,
      startY - hMeters / this.metersPerPixel
    );

    const theta = 2 * Math.PI * this.config.spinRateHz * tSec;
    const psi = (this.config.precessionDeg * Math.PI) / 180;
    const sinPsi = Math.sin(psi);
    const cosTheta = Math.cos(theta);
    const sinTheta = Math.sin(theta);

    const aspectRatio = Math.max(
      0.04,
      Math.sqrt(cosTheta * cosTheta + sinPsi * sinPsi * sinTheta * sinTheta)
    );

    const trueHalfTurns = Math.round(theta / Math.PI);
    const opposite: CoinFace = this.config.initialFace === 'HEADS' ? 'TAILS' : 'HEADS';

    let visibleFace: CoinFace;
    if (finished) {
      visibleFace = Math.abs(trueHalfTurns) % 2 === 0 ? this.config.initialFace : opposite;
    } else if (this.config.precessionDeg >= 20.5) {
      // Diaconis non-flip wobble regime
      visibleFace = this.config.initialFace;
    } else {
      visibleFace = cosTheta >= 0 ? this.config.initialFace : opposite;
    }

    return {
      frameIndex,
      tSec,
      totalFlightSec,
      finished,
      trueFace: visibleFace,
      trueHalfTurns,
      xPx,
      yPx,
      aspectRatio,
    };
  }

  public renderBackground(ctx: CanvasRenderingContext2D): void {
    const grad = ctx.createLinearGradient(0, 0, 0, this.height);
    grad.addColorStop(0, '#050914');
    grad.addColorStop(1, '#0c1324');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.width, this.height);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
    ctx.lineWidth = 1;
    for (let x = 40; x < this.width; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, this.height);
      ctx.stroke();
    }
    for (let y = 40; y < this.height; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(this.width, y);
      ctx.stroke();
    }
  }

  public renderCoinAt(
    ctx: CanvasRenderingContext2D,
    xPx: number,
    yPx: number,
    aspectRatio: number,
    face: CoinFace,
    radiusPx = this.coinRadiusPx,
    tiltRad = 0
  ): void {
    const rx = radiusPx;
    const ry = Math.max(2.4, radiusPx * aspectRatio);
    const isHeads = face === 'HEADS';

    ctx.save();
    ctx.translate(xPx, yPx);
    ctx.rotate(tiltRad);

    // Metallic rim thickness
    const rimOffset = (1 - aspectRatio) * 4.5 + 1.2;
    ctx.fillStyle = isHeads ? '#92400e' : '#475569';
    ctx.beginPath();
    ctx.ellipse(0, rimOffset * 0.5, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    // Face gradient
    const coinGrad = ctx.createLinearGradient(-rx, -ry, rx, ry);
    if (isHeads) {
      coinGrad.addColorStop(0, '#fef08a');
      coinGrad.addColorStop(0.5, '#f59e0b');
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

    ctx.strokeStyle = isHeads ? '#fde68a' : '#f1f5f9';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Rich ORB-friendly geometric markings inside the coin face
    if (ry > 6) {
      ctx.save();
      ctx.scale(1, aspectRatio);

      // Milled radial ticks for strong ORB keypoints
      ctx.strokeStyle = isHeads ? 'rgba(120, 53, 15, 0.72)' : 'rgba(30, 41, 59, 0.72)';
      ctx.lineWidth = 1.4;
      const tickCount = isHeads ? 16 : 12;
      for (let i = 0; i < tickCount; i++) {
        const ang = (i * Math.PI * 2) / tickCount;
        const rIn = rx * 0.74;
        const rOut = rx * 0.9;
        ctx.beginPath();
        ctx.moveTo(Math.cos(ang) * rIn, Math.sin(ang) * rIn);
        ctx.lineTo(Math.cos(ang) * rOut, Math.sin(ang) * rOut);
        ctx.stroke();
      }

      // Inner distinctive motif: Heads = 5-point crown/star + H; Tails = Diamond shield + T
      ctx.strokeStyle = isHeads ? '#78350f' : '#1e293b';
      ctx.lineWidth = 1.8;
      if (isHeads) {
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const r = i % 2 === 0 ? rx * 0.62 : rx * 0.3;
          const a = (i * Math.PI) / 5 - Math.PI / 2;
          if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
          else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.closePath();
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.rect(-rx * 0.44, -rx * 0.44, rx * 0.88, rx * 0.88);
        ctx.moveTo(-rx * 0.44, 0);
        ctx.lineTo(0, -rx * 0.44);
        ctx.lineTo(rx * 0.44, 0);
        ctx.lineTo(0, rx * 0.44);
        ctx.closePath();
        ctx.stroke();
      }

      ctx.fillStyle = isHeads ? '#451a03' : '#0f172a';
      ctx.font = `800 ${Math.round(rx * 0.62)}px ui-monospace, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(isHeads ? 'H' : 'T', 0, 1);

      ctx.restore();
    }

    ctx.restore();
  }

  public renderFrame(ctx: CanvasRenderingContext2D, state: SynthFrameState): void {
    this.renderBackground(ctx);

    if (this.config.noiseLevel > 0.005) {
      const specks = Math.round(this.config.noiseLevel * 90);
      ctx.fillStyle = 'rgba(226, 232, 240, 0.045)';
      for (let i = 0; i < specks; i++) {
        const nx = (Math.sin(i * 12.9898 + state.frameIndex * 1.37) * 43758.5453) % 1;
        const ny = (Math.sin(i * 78.233 + state.frameIndex * 2.13) * 19341.123) % 1;
        ctx.fillRect(Math.abs(nx) * this.width, Math.abs(ny) * this.height, 1.5, 1.5);
      }
    }

    const tilt = 0.08 * Math.sin(state.tSec * 7.5);
    this.renderCoinAt(ctx, state.xPx, state.yPx, state.aspectRatio, state.trueFace, this.coinRadiusPx, tilt);
  }

  /**
   * Generate a centered square RGBA template image for ORB Heads/Tails verification.
   */
  public renderTemplateImageData(face: CoinFace, size = 128): ImageData {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#090f1d';
    ctx.fillRect(0, 0, size, size);
    this.renderCoinAt(ctx, size * 0.5, size * 0.5, 1.0, face, size * 0.36, 0);
    return ctx.getImageData(0, 0, size, size);
  }
}
