# coin-kinematics

Client-Side **OpenCV.js (WebAssembly)** Coin Flip Kinematics & Deterministic Outcome Prediction System running 100% statically in the browser with zero backend.

## Architecture

- **Dedicated OpenCV.js WebAssembly Worker** ([`src/workers/cv.worker.ts`](src/workers/cv.worker.ts)): Loads OpenCV.js WASM (`4.10.0`) inside a dedicated classic Web Worker (`importScripts`) with strict `cv.Mat` / `cv.MatVector` `.delete()` cleanup and frame-dropping backpressure so the UI thread stays smooth.
- **Computer Vision Pipeline**:
  - Grayscale conversion & Gaussian denoising
  - Background subtraction (`cv.absdiff`) / temporal motion segmentation + Otsu fallback
  - Morphological closing/opening and external contour extraction (`cv.findContours`)
  - Sub-pixel rotated ellipse fitting (`cv.fitEllipse` / `cv.minAreaRect`) to track centroid `(cx, cy)` and projected aspect ratio `b/a = |cos θ(t)|`
  - `cv.HoughCircles` auto-calibration for real-world `mm/px` spatial scaling
- **Kinematics & Diaconis Prediction Engine** ([`src/physics/kinematics.ts`](src/physics/kinematics.ts)):
  - Weighted quadratic least-squares trajectory fit `y(t) = c₀ + c₁t + c₂t²` solving launch speed `v_y`, effective gravity `g_eff`, apex height, and catch time `Δt`
  - Sub-frame parabolic interpolation on `b/a` local minima to detect edge-on half-flips (`π` rad), estimate angular spin `ω` (`rad/s` & `Hz`), and estimate Diaconis precession cone angle `ψ`
  - Gaussian phase-parity integration (`erf`) computing live `P(HEADS)` vs `P(TAILS)` until catch convergence
- **Three Capture Modes**:
  1. **Synthetic Flip Lab**: Physics-driven 3D-projected coin renderer feeding live RGBA frames into OpenCV.js WASM
  2. **Live Webcam (`getUserMedia`)**: High-FPS camera capture with background subtraction
  3. **Slow-Motion Video Upload**: Local `.mp4` / `.mov` / `.webm` analysis with configurable `1x–8x` (`240fps`) time scaling

## Development & Static Deployment

```bash
npm install
npx tsc --noEmit
npm run build
```

Configured with `base: './'` in `vite.config.ts` and deployed automatically to GitHub Pages via `.github/workflows/deploy-pages.yml`.
