<p align="center">
  <img src="./assets/favicon.svg" alt="FaceRecognition Icon" width="84" />
</p>

<h1 align="center">FaceRecognition</h1>

<p align="center">
  Real-time browser-based facial recognition powered by TensorFlow.js and face-api, paired with a low-light pattern-recognition anomaly sensor.
</p>

<p align="center">
  <a href="https://facerecognition.zis3c.dev"><strong>Live Demo (facerecognition.zis3c.dev)</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="https://github.com/zis3c/Face-Recognition/actions/workflows/ci.yml">
    <img src="https://github.com/zis3c/Face-Recognition/actions/workflows/ci.yml/badge.svg" alt="CI Status" align="center" />
  </a>
</p>

FaceRecognition runs neural-network face detection, age estimation, facial expression probability scoring, and gender classification directly in the browser using WebGL. All video frames stay on your device with zero backend uploads. Alongside live human face tracking, an optional low-light luminance analyzer locates high-contrast dark background regions (such as unlit doorways or night windows) and overlays a deliberate fake ghost sensor readout for creative demos and short-form video effects.

> [!NOTE]
> The **Low-Light** mode is an intentional synthetic pattern-recognition effect (fake ghost sensor) driven by real-time 16x12 luminance-field analysis. It does not detect paranormal entities; it locks onto genuinely dark background shadows while excluding human heads and dark clothing.

## Preview

<p align="center">
  <img src="./recognition.png" alt="FaceRecognition live preview showing face tracking alongside the low-light pattern sensor" width="760" />
</p>

## Capabilities

- **Client-Side ML Inference**: Runs `TinyFaceDetector`, `AgeGenderNet`, and `FaceExpressionNet` locally in WebGL via `@vladmandic/face-api`.
- **Occluded Face Continuity**: Pairs `face-api` with a local TensorFlow.js SSD-MobileNet detector (`models/ssd-face/`) fused via Intersection-over-Union (IoU), so covered faces remain tracked and labeled cleanly as `Person(confidence)`.
- **Temporal Box Smoothing**: Matches detections frame-to-frame with exponential moving average (EMA) smoothing to minimize bounding-box and age jitter.
- **Low-Light Pattern Recognition (Fake Ghost Sensor)**: Evaluates a 16x12 Rec. 709 luminance grid (`2x2` and narrow `1x2` windows) to find high-contrast dark pockets while masking out human heads, wide shoulders/dark shirts, foreground bottom strips, and a 2.2-second face-position memory buffer.
- **Viewport-Aware Label Clamping**: Calculates the visible region under `object-fit: cover` and reserves safe space above the floating control dock so demographic labels never clip off-screen.
- **Minimal Frosted-Glass Camera Controls**: Instant full-screen camera launch, hardware Camera On/Off toggle, WebM/MP4 canvas recording, PNG snapshot capture, mirror flip, and front/rear lens switching.

## Camera Controls

| Control | Function |
| --- | --- |
| **Options** (sliders) | Toggle the floating quick-options bar (`Attributes`, `Low-Light`, `Mirror`, `Switch Lens`). |
| **Camera On / Off** | Start or stop the hardware `MediaStream` tracks cleanly. |
| **Record Video** | Record the live annotated canvas to WebM (or MP4 on Safari) with a compact top timer. |
| **Take Photo** | Save a PNG snapshot of the current annotated frame to Downloads. |
| **Attributes** | Toggle `Age`, `Mood(prob)`, and `Gender(prob)` estimation on or off. |
| **Low-Light** | Toggle the dark-region pattern-recognition sensor (fake ghost sensor) and low-light frame boost. |
| **Mirror** | Flip the horizontal preview orientation. |
| **Switch Lens** | Switch between front (`user`) and rear (`environment`) cameras. |

## How the ML Pipeline Works

1. **Dual-Model Face Inference**: Each inference tick runs the local TensorFlow.js SSD-MobileNet model (`260x260` input) in parallel with `@vladmandic/face-api` (`TinyFaceDetector`, `AgeGenderNet`, `FaceExpressionNet`).
2. **IoU Detection Fusion**: `fuseDetections()` in [src/detectors/face-ssd.js](src/detectors/face-ssd.js) matches SSD boxes against `face-api` detections, keeps tighter face boundaries, and preserves tracking when a face is partially covered (`Person(0.xx)`).
3. **Crop Fallback**: If an unobstructed face is detected by SSD while `TinyFaceDetector` misses it, a padded `160x160` crop is forwarded directly through `ageGenderNet` and `faceExpressionNet`.
4. **Luminance-Field Anomaly Pass**: Every 180 ms, [src/detectors/lowlight-sensor.js](src/detectors/lowlight-sensor.js) downsamples the frame to `48x36`, computes a 16x12 luminance map, excludes active and recently seen human head/shoulder zones, and searches for sustained high-contrast dark pockets (`luma <= 54`, `luma <= 78` with `delta >= 30`, or narrow dark panes `luma <= 108` with `delta >= 75`).
5. **Collision Protection**: If a human face moves over a tracked dark region or a new dark pocket appears far across the frame, the tracker clears immediately instead of sliding across a face.

## Quick Start

Browsers require a secure context (`http://localhost` or HTTPS) for webcam access. Do not open `index.html` directly via `file://`.

```bash
git clone https://github.com/zis3c/Face-recognition.git
cd Face-recognition
npm start
```

Or run any static HTTP server:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000` in Chrome, Edge, or Safari and allow camera access.

## Cloudflare Workers Deployment

This repository includes `wrangler.jsonc`, `_headers`, `.assetsignore`, and `src/worker.js` for deploying directly to Cloudflare Workers with Static Assets, hardened security headers (strict CSP, HSTS, SRI, `Permissions-Policy: camera=(self)`), edge-cached immutable model shards, and Workers Logs + Traces observability:

```bash
npm run dev      # Local Cloudflare Workers preview
npm run deploy   # Deploy to Cloudflare Workers
```

### GitHub Actions CI/CD

- [.github/workflows/ci.yml](.github/workflows/ci.yml) runs syntax checks, `npm test`, security/SRI/header hygiene checks, and `wrangler deploy --dry-run` on every push and pull request.
- [.github/workflows/deploy.yml](.github/workflows/deploy.yml) automatically deploys `main` to `https://facerecognition.zis3c.dev` and runs post-deploy HTTP smoke checks once `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are added under **Repository Settings -> Secrets and variables -> Actions**.

## Testing

Run the automated Node unit test suite covering IoU fusion, occluded face handling, dark-window contrast detection, wide dark-shirt exclusion, and viewport clamping:

```bash
npm test
```

You can also run a syntax check directly:

```bash
node --check src/app.js
```

## Project Structure

```text
Face-recognition/
├── assets/
│   └── favicon.svg                # Browser tab icon
├── models/
│   └── ssd-face/                  # Pretrained TensorFlow.js SSD-MobileNet weights
│       ├── model.json
│       └── group1-shard1of1.bin
├── src/
│   ├── app.js                     # Camera loop, canvas renderer, recording & UI state
│   ├── worker.js                  # Cloudflare Worker entrypoint with edge-cached model streaming
│   └── detectors/
│       ├── face-ssd.js            # SSD-MobileNet detector & IoU box fusion
│       └── lowlight-sensor.js     # 16x12 luminance analyzer & dark-region tracker
├── styles/
│   └── main.css                   # Full-screen viewfinder & frosted-glass control styles
├── tests/
│   ├── vision.test.mjs            # Unit tests for detectors and luminance filtering
│   └── worker.test.mjs            # Unit tests for Worker allowlist and security headers
├── _headers                       # Cloudflare Workers Static Assets security & cache headers
├── .assetsignore                  # Excludes repo/dev files from public static asset serving
├── DESIGN.md                      # UI design direction and contrast notes
├── LICENSE                        # MIT license
├── index.html                     # Semantic HTML entry point with SRI & deferred ML boot
├── package.json                   # Project scripts and module configuration
├── recognition.png                # Live preview screenshot
├── sw.js                          # Offline fallback & ML model cache service worker
├── wrangler.jsonc                 # Cloudflare Workers configuration & observability
└── README.md
```

## Credits and Open-Source Attributions

This project builds on open-source machine learning libraries and pretrained browser weights from the following repositories:

- [@vladmandic/face-api](https://github.com/vladmandic/face-api) (MIT): Maintained browser build and pretrained model weights for `TinyFaceDetector`, `AgeGenderNet`, and `FaceExpressionNet`, loaded via jsDelivr.
- [justadudewhohacks/face-api.js](https://github.com/justadudewhohacks/face-api.js) (MIT): Original JavaScript face detection and facial attribute recognition framework.
- [AIZOOTech/mask-detection-web-demo](https://github.com/AIZOOTech/mask-detection-web-demo) (MIT): Pretrained TensorFlow.js SSD-MobileNet weights bundled in `models/ssd-face/` and anchor-decoding reference used to keep occluded faces tracked reliably.
- [TensorFlow.js](https://github.com/tensorflow/tfjs) (Apache-2.0): Client-side WebGL machine learning runtime.

## License

MIT. See [LICENSE](LICENSE).
