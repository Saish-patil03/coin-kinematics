# coin-kinematics

Client-Side **OpenCV.js (WebAssembly)** Coin Flip Kinematics & Diaconis-Keller Prediction System running 100% statically in the browser with zero Python backend.

## Architecture

- **Dedicated OpenCV.js WASM Worker** ([`src/workers/cvWorker.ts`](src/workers/cvWorker.ts)):
  - Loads OpenCV.js 4.10.0 WebAssembly inside a classic Web Worker (`importScripts`).
  - Wraps every OpenCV matrix/vector operation in `try / finally` with explicit `.delete()` cleanup.
  - Per-frame pipeline: Grayscale -> `GaussianBlur` -> Frame 0 `absdiff` -> Otsu threshold -> Morphological Open/Close -> `findContours` (area + convex-hull solidity filter) -> `fitEllipse` (`cx, cy, a, b, phi`, aspect ratio `r = b/a`, and normalized contour-to-ellipse residual).
  - Post-landing verification: `cv.ORB` + `cv.BFMatcher(cv.NORM_HAMMING, true)` comparing the final settled coin against user-captured or uploaded Heads/Tails templates.
- **Controlled Frame-by-Frame Execution**:
  - Zero uncapped `requestAnimationFrame` loops; frames step sequentially on demand and leave the worker completely idle upon completion.
  - **Mode A (High-Accuracy Slow-Mo Analyzer)**: Upload 120/240fps MP4/WebM clips with configurable Capture FPS (`30 / 60 / 120 / 240`), coin diameter presets (`Indian ₹10 = 27mm`, `₹5 = 23mm`, `US Quarter = 24.26mm`, `Custom mm`), Initial Face Up toggle, and draggable Catch Height line.
  - **Mode B (Built-in 240fps Synthetic Calibration Clip)**: Deterministic offscreen physics coin-toss sequence for instant verification on GitHub Pages without uploading files.
- **Diaconis-Keller 35%-Cutoff Kinematics** ([`src/physics/kinematics.ts`](src/physics/kinematics.ts)):
  - Auto-calibrates `m/px` from maximum observed `a_max`.
  - Uses only the **first 35% of the flight** to fit $y(t) = y_0 + v_y t + \frac{1}{2} g_{\text{px}} t^2$ and solve `t_catch`.
  - Sub-frame parabolic interpolation on `r(t) = b/a` minima to measure $\omega$, flag Diaconis non-flip wobble ($r(t) \ge 0.35$), predict $N = \text{round}(\omega t_{\text{catch}} / \pi)$, and compute a transparent 0–100% Physics Confidence Score with a `< 6x` Nyquist margin warning.

## Type Check & Deployment

```bash
npm install
npx tsc --noEmit
npm run build
```

Configured with `base: './'` in `vite.config.ts` and deployed to GitHub Pages via `.github/workflows/deploy-pages.yml`.
