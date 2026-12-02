import { sampleLowLightAttributes, findDarkRegions } from './detectors/lowlight-sensor.js';
import { FaceSSDDetector, fuseDetections, extractFaceBox } from './detectors/face-ssd.js';

const FACE_MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model/';
const SSD_MODEL_URL = './models/ssd-face/model.json';
const GRID_COLS = 16;
const GRID_ROWS = 12;
const DATA_FONT = 'ui-monospace, "Cascadia Mono", Consolas, monospace';
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const isIOS =
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isMobile = isIOS || /Android|Mobi/i.test(navigator.userAgent);
const ENABLE_SSD_MODEL = !isIOS;
const DETECT_INTERVAL_MS = isMobile ? 260 : 140;
const TINY_INPUT_SIZE = isMobile ? 224 : 320;

const video = document.querySelector('#video');
const canvas = document.querySelector('#view');
const ctx = canvas.getContext('2d');

const camOffOverlay = document.querySelector('#camOffOverlay');
const recPill = document.querySelector('#recPill');
const recTimeEl = document.querySelector('#recTime');
const statusPill = document.querySelector('#statusPill');

const dock = document.querySelector('#dock');
const quickBar = document.querySelector('#quickBar');
const controlsBtn = document.querySelector('#controlsBtn');
const camPowerBtn = document.querySelector('#camPowerBtn');
const camPowerSlash = document.querySelector('#camPowerSlash');
const recBtn = document.querySelector('#recBtn');
const recDot = document.querySelector('#recDot');
const recStopSquare = document.querySelector('#recStopSquare');
const snapBtn = document.querySelector('#snapBtn');
const switchLensBtn = document.querySelector('#switchLensBtn');

const toggleAttr = document.querySelector('#toggleAttr');
const toggleLowLight = document.querySelector('#toggleLowLight');
const toggleMirror = document.querySelector('#toggleMirror');

const sampleCanvas = document.createElement('canvas');
sampleCanvas.width = 48;
sampleCanvas.height = 36;
const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });

const workCanvas = document.createElement('canvas');
workCanvas.width = 640;
workCanvas.height = 360;
const workCtx = workCanvas.getContext('2d');

const cropCanvas = document.createElement('canvas');
cropCanvas.width = 160;
cropCanvas.height = 160;
const cropCtx = cropCanvas.getContext('2d');

const state = {
  mode: 'idle',
  running: false,
  facingMode: 'user',
  attrEnabled: true,
  lowLightEnabled: true,
  mirrorEnabled: true,
};

let stream = null;
let camSessionId = 0;
let faceModelsReady = false;
let faceLoadPromise = null;
let ssdDetector = null;
let ssdReady = false;
let ssdLoadPromise = null;
let ssdWarmupTimer = 0;

let smoothFaces = [];
let recentFaces = [];
let lowLightTrack = null;
let pendingLowLightSince = 0;

let lumaTiles = new Array(GRID_COLS * GRID_ROWS).fill(140);
let minLuma = 140;
let lastSampleAt = 0;

let detectBusy = false;
let detectTimer = 0;
let rafId = 0;

let recording = false;
let recorder = null;
let chunks = [];
let recStart = 0;
let recTick = 0;

controlsBtn.addEventListener('click', () => setQuickBarOpen(quickBar.hidden));
camPowerBtn.addEventListener('click', handleCamPowerToggle);
recBtn.addEventListener('click', toggleRecording);
snapBtn.addEventListener('click', captureSnapshot);
switchLensBtn.addEventListener('click', handleSwitchLens);

bindIconToggle(toggleAttr, 'attrEnabled');
bindIconToggle(toggleLowLight, 'lowLightEnabled', () => {
  if (!state.lowLightEnabled) {
    lowLightTrack = null;
    pendingLowLightSince = 0;
  }
});
bindIconToggle(toggleMirror, 'mirrorEnabled');

addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (!quickBar.hidden) {
    setQuickBarOpen(false);
    controlsBtn.focus({ preventScroll: true });
  } else if (recording) {
    stopRecording();
  }
});

addEventListener('pagehide', stopStream);
video.addEventListener('resize', syncCanvasDimensions);
addEventListener('orientationchange', () => setTimeout(syncCanvasDimensions, 180));

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearTimeout(detectTimer);
    clearTimeout(ssdWarmupTimer);
    cancelAnimationFrame(rafId);
  } else if (state.running && state.mode === 'camera') {
    rafId = requestAnimationFrame(renderLoop);
    if (faceModelsReady) scheduleDetect(180);
  }
});

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  addEventListener(
    'load',
    () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    },
    { once: true },
  );
}

function printConsoleBanner() {
  if (window.__facerecognition_console_logged) return;
  window.__facerecognition_console_logged = true;

  const mono = 'font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;';
  const badgeMain = [
    'background: #22e568;',
    'color: #05140b;',
    'font-weight: 800;',
    'font-size: 11px;',
    'padding: 3px 8px;',
    'border-radius: 4px 0 0 4px;',
    mono,
  ].join(' ');

  const badgeSub = [
    'background: #090d12;',
    'color: #22e568;',
    'font-weight: 600;',
    'font-size: 11px;',
    'padding: 3px 8px;',
    'border: 1px solid rgba(34, 229, 104, 0.32);',
    'border-left: none;',
    'border-radius: 0;',
    mono,
  ].join(' ');

  const badgeMeta = [
    'background: #11161d;',
    'color: #94a3b8;',
    'font-weight: 600;',
    'font-size: 11px;',
    'padding: 3px 8px;',
    'border: 1px solid rgba(148, 163, 184, 0.25);',
    'border-left: none;',
    'border-radius: 0 4px 4px 0;',
    mono,
  ].join(' ');

  console.log(
    '%cFACERECOGNITION%cCLIENT-SIDE ML VISION & LOW-LIGHT SENSOR%cedge:zis3c.dev',
    badgeMain,
    badgeSub,
    badgeMeta,
  );
}

printConsoleBanner();
startCamera();

function bindIconToggle(el, key, onChange) {
  el.addEventListener('click', () => {
    state[key] = !state[key];
    syncIconToggle(el, state[key]);
    onChange?.();
  });
}

function syncIconToggle(el, active) {
  el.setAttribute('aria-pressed', String(active));
  el.classList.toggle('is-on', active);
  el.classList.toggle('is-muted', !active);
}

function setQuickBarOpen(open) {
  quickBar.hidden = !open;
  dock.classList.toggle('has-quickbar', open);
  controlsBtn.setAttribute('aria-expanded', String(open));
  controlsBtn.classList.toggle('is-on', open);
}

function setStatus(message, isError = false) {
  statusPill.textContent = message || '';
  statusPill.classList.toggle('is-error', isError);
}

function flashButton(el) {
  el.classList.add('is-flash');
  setTimeout(() => el.classList.remove('is-flash'), 380);
}

function updateCamPowerButton(isOn) {
  const label = isOn ? 'Camera Off' : 'Camera On';
  camPowerBtn.setAttribute('aria-pressed', String(isOn));
  camPowerBtn.setAttribute('aria-label', isOn ? 'Turn Camera Off' : 'Turn Camera On');
  camPowerBtn.dataset.tip = label;
  camPowerBtn.classList.toggle('is-cam-live', isOn);
  camPowerBtn.classList.toggle('is-cam-off', !isOn);
  camPowerSlash.hidden = isOn;
}

function stopStream() {
  if (recording) stopRecording();
  clearTimeout(detectTimer);
  clearTimeout(ssdWarmupTimer);
  cancelAnimationFrame(rafId);
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  video.srcObject = null;
}

function waitAnimationFrame() {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

function configureTfBackend(tf) {
  if (!tf?.env) return;
  try {
    const env = tf.env();
    // Cap WebGL texture pool so Safari/iOS WebKit never hits Jetsam OOM (~300 MB).
    env.set('WEBGL_DELETE_TEXTURE_THRESHOLD', isIOS ? 0 : isMobile ? 4_000_000 : 16_000_000);
    if (isIOS || isMobile) {
      env.set('WEBGL_FORCE_F16_TEXTURES', true);
      env.set('WEBGL_FLUSH_THRESHOLD', 1);
    }
  } catch {
    // Ignore unsupported backend env flags.
  }
}

function scheduleSsdModelLoad(delayMs = 900) {
  if (!ENABLE_SSD_MODEL || ssdReady || ssdLoadPromise) return;
  clearTimeout(ssdWarmupTimer);
  ssdWarmupTimer = setTimeout(() => {
    const run = () => {
      if (!state.running || state.mode !== 'camera') return;
      startSsdModelLoad();
    };
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(run, { timeout: 1500 });
    } else {
      run();
    }
  }, delayMs);
}

function startSsdModelLoad() {
  if (!ENABLE_SSD_MODEL) return Promise.resolve();
  const tfRuntime = window.faceapi?.tf || window.tf;
  if (ssdReady || !tfRuntime) return Promise.resolve();
  if (!ssdLoadPromise) {
    configureTfBackend(tfRuntime);
    ssdDetector = new FaceSSDDetector(tfRuntime, SSD_MODEL_URL);
    ssdLoadPromise = ssdDetector
      .load()
      .then(() => {
        ssdReady = true;
      })
      .catch(() => {
        ssdReady = false;
        ssdLoadPromise = null;
      });
  }
  return ssdLoadPromise;
}

function ensureFaceModels() {
  if (!window.faceapi) {
    return Promise.reject(new Error('Vision library failed to load.'));
  }
  if (faceModelsReady) return Promise.resolve();
  if (!faceLoadPromise) {
    faceLoadPromise = (async () => {
      configureTfBackend(faceapi.tf);
      if (faceapi.tf?.ready) await faceapi.tf.ready();
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(FACE_MODEL_URL),
        faceapi.nets.ageGenderNet.loadFromUri(FACE_MODEL_URL),
        faceapi.nets.faceExpressionNet.loadFromUri(FACE_MODEL_URL),
      ]);
      faceModelsReady = true;
    })().catch((err) => {
      faceLoadPromise = null;
      throw err;
    });
  }
  return faceLoadPromise;
}

async function startCamera() {
  const session = ++camSessionId;
  stopStream();
  camOffOverlay.hidden = true;
  camPowerBtn.disabled = true;
  setStatus('Starting camera...');

  try {
    if (location.protocol === 'file:') {
      throw new Error('Open via http://localhost (camera blocked on file://).');
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Camera unavailable in this browser.');
    }

    // Download lightweight face-api weights in parallel with camera init;
    // defer heavier SSD-MobileNet shader warmup until after live feed stabilizes.
    const faceModelsPromise = ensureFaceModels();
    faceModelsPromise.catch(() => {});

    const media = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: state.facingMode },
        width: { ideal: isMobile ? 640 : 1280 },
        height: { ideal: isMobile ? 480 : 720 },
      },
      audio: false,
    });

    if (session !== camSessionId) {
      media.getTracks().forEach((track) => track.stop());
      return;
    }

    stream = media;
    video.srcObject = media;
    await video.play();
    if (!video.videoWidth) {
      await new Promise((resolve) => video.addEventListener('loadedmetadata', resolve, { once: true }));
    }

    if (session !== camSessionId) return;

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    state.mode = 'camera';
    state.running = true;
    state.mirrorEnabled = state.facingMode === 'user';
    syncIconToggle(toggleMirror, state.mirrorEnabled);

    smoothFaces = [];
    recentFaces = [];
    lowLightTrack = null;
    pendingLowLightSince = 0;

    recPill.hidden = true;
    camPowerBtn.disabled = false;
    updateCamPowerButton(true);
    recBtn.disabled = !supportsRecording();
    snapBtn.disabled = false;
    switchLensBtn.disabled = false;

    // Start rendering the live viewfinder immediately while weights finish warming up.
    rafId = requestAnimationFrame(renderLoop);

    if (!faceModelsReady) {
      setStatus('Loading models...');
      await faceModelsPromise;
    }
    if (session !== camSessionId || !state.running || state.mode !== 'camera') return;

    // Yield one frame so WebGL initialization never stalls the initial camera render.
    await waitAnimationFrame();
    if (session !== camSessionId || !state.running || state.mode !== 'camera') return;

    setStatus('');
    scheduleDetect(160);
    if (ENABLE_SSD_MODEL) scheduleSsdModelLoad(1100);
  } catch (error) {
    if (session !== camSessionId) return;
    stopStream();
    state.mode = 'camera-off';
    state.running = false;
    camPowerBtn.disabled = false;
    updateCamPowerButton(false);
    recBtn.disabled = true;
    snapBtn.disabled = true;
    switchLensBtn.disabled = true;
    camOffOverlay.hidden = false;
    setStatus(formatCameraError(error), true);
  }
}

function turnCameraOff() {
  stopStream();
  state.mode = 'camera-off';
  state.running = false;
  smoothFaces = [];
  recentFaces = [];
  lowLightTrack = null;
  pendingLowLightSince = 0;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  recPill.hidden = true;
  setStatus('');
  updateCamPowerButton(false);
  recBtn.disabled = true;
  snapBtn.disabled = true;
  switchLensBtn.disabled = true;
  setQuickBarOpen(false);
  camOffOverlay.hidden = false;
}

function handleCamPowerToggle() {
  if (state.mode === 'camera' && state.running) {
    turnCameraOff();
  } else {
    startCamera();
  }
}

async function handleSwitchLens() {
  flashButton(switchLensBtn);
  state.facingMode = state.facingMode === 'user' ? 'environment' : 'user';
  await startCamera();
}

function formatCameraError(error) {
  const name = error?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Camera permission denied. Tap camera icon to retry.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera detected. Tap camera icon to retry.';
  if (name === 'NotReadableError') return 'Camera is in use by another app.';
  return error?.message || 'Unable to open camera. Tap camera icon to retry.';
}

function scheduleDetect(delayMs) {
  clearTimeout(detectTimer);
  if (!state.running || state.mode !== 'camera') return;
  detectTimer = setTimeout(runCameraInference, delayMs);
}

async function runCameraInference() {
  if (!state.running || state.mode !== 'camera' || detectBusy) return;
  if (!video.videoWidth || video.readyState < 2) {
    scheduleDetect(120);
    return;
  }

  detectBusy = true;
  const started = performance.now();
  try {
    const W = video.videoWidth;
    const H = video.videoHeight;
    const merged = await runHybridInference(video, W, H, state.lowLightEnabled && minLuma < 85);
    if (video.videoWidth === W && video.videoHeight === H) {
      updateFaceTracks(merged);
    }
  } catch (err) {
    console.warn('Frame inference error:', err);
  } finally {
    detectBusy = false;
    const elapsed = performance.now() - started;
    scheduleDetect(Math.max(isMobile ? 90 : 40, DETECT_INTERVAL_MS - elapsed));
  }
}

function isFaceCovered(face) {
  if (!face?.occluded?.active) return false;
  return face.fromFaceApi ? face.occluded.score >= 0.92 : face.occluded.score >= 0.72;
}

async function runHybridInference(source, W, H, boostDark) {
  let faceSource = source;
  let scaleX = 1;
  let scaleY = 1;

  // Skip Canvas2D filter on iOS WebKit (hardware ISP already auto-exposes dark frames).
  if (boostDark && !isIOS) {
    const targetW = isMobile ? 480 : 640;
    const targetH = Math.max(240, Math.round((H / W) * targetW));
    workCanvas.width = targetW;
    workCanvas.height = targetH;
    const boost = minLuma < 40 ? 3.2 : 2.1;
    workCtx.filter = `brightness(${boost}) contrast(1.08)`;
    workCtx.drawImage(source, 0, 0, workCanvas.width, workCanvas.height);
    workCtx.filter = 'none';
    faceSource = workCanvas;
    scaleX = W / workCanvas.width;
    scaleY = H / workCanvas.height;
  }

  // Run models sequentially instead of concurrently so WebGL reuses one texture pool (~50% less peak GPU RAM).
  const opts = new faceapi.TinyFaceDetectorOptions({ inputSize: TINY_INPUT_SIZE, scoreThreshold: 0.3 });
  let raw = [];
  if (state.attrEnabled) {
    try {
      raw = await faceapi.detectAllFaces(faceSource, opts).withAgeAndGender().withFaceExpressions();
    } catch {
      raw = await faceapi.detectAllFaces(faceSource, opts);
    }
  } else {
    raw = await faceapi.detectAllFaces(faceSource, opts);
  }

  const faceResults =
    scaleX === 1 && scaleY === 1
      ? raw
      : raw
          .map((item) => {
            const b = extractFaceBox(item);
            if (!b) return null;
            return {
              age: item.age,
              gender: item.gender,
              genderProbability: item.genderProbability,
              expressions: item.expressions,
              detection: {
                box: {
                  x: b.x * scaleX,
                  y: b.y * scaleY,
                  width: b.width * scaleX,
                  height: b.height * scaleY,
                },
              },
            };
          })
          .filter(Boolean);

  const ssdResults =
    ENABLE_SSD_MODEL && ssdReady && ssdDetector
      ? await ssdDetector.detect(source, W, H, 0.45, 0.45).catch(() => [])
      : [];

  const fused = fuseDetections(ssdResults, faceResults);

  if (state.attrEnabled) {
    for (const face of fused) {
      if (isFaceCovered(face) || face.age != null || !face.box) continue;
      try {
        const padX = face.box.width * 0.12;
        const padY = face.box.height * 0.12;
        const sx = Math.max(0, face.box.x - padX);
        const sy = Math.max(0, face.box.y - padY);
        const sw = Math.min(W - sx, face.box.width + padX * 2);
        const sh = Math.min(H - sy, face.box.height + padY * 2);
        cropCtx.clearRect(0, 0, cropCanvas.width, cropCanvas.height);
        cropCtx.drawImage(source, sx, sy, sw, sh, 0, 0, cropCanvas.width, cropCanvas.height);
        const [ag, expr] = await Promise.all([
          faceapi.nets.ageGenderNet.predict(cropCanvas),
          faceapi.nets.faceExpressionNet.predict(cropCanvas),
        ]);
        if (ag && Number.isFinite(ag.age)) {
          face.age = ag.age;
          face.gender = ag.gender;
          face.genderProbability = ag.genderProbability;
        }
        if (expr) face.expressions = expr;
      } catch {
        // Leave attributes unset if crop inference is unavailable.
      }
    }
  }

  return fused;
}

function updateFaceTracks(latest) {
  const used = new Set();
  const next = [];

  for (const item of latest) {
    let bestIdx = -1;
    let bestDist = Infinity;
    const cx = item.box.x + item.box.width / 2;
    const cy = item.box.y + item.box.height / 2;

    smoothFaces.forEach((prev, idx) => {
      if (used.has(idx)) return;
      const px = prev.box.x + prev.box.width / 2;
      const py = prev.box.y + prev.box.height / 2;
      const dist = Math.hypot(cx - px, cy - py);
      const maxDist = Math.max(item.box.width, prev.box.width) * 0.75;
      if (dist < maxDist && dist < bestDist) {
        bestDist = dist;
        bestIdx = idx;
      }
    });

    if (bestIdx >= 0) {
      used.add(bestIdx);
      const prev = smoothFaces[bestIdx];
      const alpha = reduceMotion ? 1 : 0.42;
      next.push({
        ...item,
        box: {
          x: prev.box.x + (item.box.x - prev.box.x) * alpha,
          y: prev.box.y + (item.box.y - prev.box.y) * alpha,
          width: prev.box.width + (item.box.width - prev.box.width) * alpha,
          height: prev.box.height + (item.box.height - prev.box.height) * alpha,
        },
        age:
          Number.isFinite(item.age) && Number.isFinite(prev.age)
            ? prev.age * 0.7 + item.age * 0.3
            : item.age,
      });
    } else {
      next.push({ ...item, box: { ...item.box } });
    }
  }

  smoothFaces = next;

  const now = performance.now();
  if (next.length) {
    recentFaces = next.map((face) => ({ box: { ...face.box }, lastSeen: now }));
  } else {
    recentFaces = recentFaces.filter((face) => now - face.lastSeen < 2200);
  }
}

function boxesOverlap(a, b, pad = 0) {
  return (
    a.x < b.x + b.width + pad &&
    a.x + a.width > b.x - pad &&
    a.y < b.y + b.height + pad &&
    a.y + a.height > b.y - pad
  );
}

function collidesWithAnyFace(box, faces) {
  return faces.some((face) => {
    // Expand face halo slightly upward for hair and outward so boxes never touch.
    const halo = {
      x: face.x - face.width * 0.15,
      y: face.y - face.height * 0.38,
      width: face.width * 1.3,
      height: face.height * 1.5,
    };
    return boxesOverlap(box, halo, 16);
  });
}

function sampleLumaFromSource(source, now) {
  lastSampleAt = now;
  const sw = sampleCanvas.width;
  const sh = sampleCanvas.height;
  sampleCtx.drawImage(source, 0, 0, sw, sh);
  const { data } = sampleCtx.getImageData(0, 0, sw, sh);

  const tiles = new Array(GRID_COLS * GRID_ROWS).fill(0);
  const tilePxW = sw / GRID_COLS;
  const tilePxH = sh / GRID_ROWS;

  for (let y = 0; y < sh; y++) {
    const row = Math.min(GRID_ROWS - 1, Math.floor(y / tilePxH)) * GRID_COLS;
    for (let x = 0; x < sw; x++) {
      const i = (y * sw + x) * 4;
      const col = Math.min(GRID_COLS - 1, Math.floor(x / tilePxW));
      tiles[row + col] += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    }
  }

  const pxPerTile = tilePxW * tilePxH;
  for (let i = 0; i < tiles.length; i++) tiles[i] /= pxPerTile;
  lumaTiles = tiles;
  minLuma = Math.min(...tiles);
}

function getVisibleCanvasBounds(W, H) {
  const viewW = canvas.clientWidth || W;
  const viewH = canvas.clientHeight || H;
  const displayScale = Math.max(viewW / Math.max(1, W), viewH / Math.max(1, H)) || 1;
  const cropX = Math.max(0, (W - viewW / displayScale) / 2);
  const cropY = Math.max(0, (H - viewH / displayScale) / 2);
  const padEdge = 12 / displayScale;
  const dockSafe = 86 / displayScale;
  return {
    displayScale,
    left: cropX + padEdge,
    top: cropY + padEdge,
    right: W - cropX - padEdge,
    bottom: H - cropY - dockSafe,
  };
}

function updateLowLightTrack(now, W, H) {
  if (!state.lowLightEnabled) {
    lowLightTrack = null;
    pendingLowLightSince = 0;
    return;
  }

  recentFaces = recentFaces.filter((face) => now - face.lastSeen < 2200);
  const activeFaceBoxes = smoothFaces.length
    ? smoothFaces.map((f) => f.box)
    : recentFaces.map((f) => f.box);

  // Immediately clear any existing dark-region track if a human face moves over it.
  if (lowLightTrack && collidesWithAnyFace(lowLightTrack.box, activeFaceBoxes)) {
    lowLightTrack = null;
    pendingLowLightSince = 0;
  }

  const vis = getVisibleCanvasBounds(W, H);
  const labelMargin = 54 / vis.displayScale;
  const regions = findDarkRegions(
    lumaTiles,
    GRID_COLS,
    GRID_ROWS,
    W,
    H,
    activeFaceBoxes,
    {
      visibleBounds: {
        left: vis.left,
        top: vis.top,
        right: vis.right,
        bottom: Math.max(vis.top + 80, vis.bottom - labelMargin),
      },
    },
  ).filter((candidate) => !collidesWithAnyFace(candidate.box, activeFaceBoxes));

  if (regions.length) {
    const candidate = regions[0];
    if (lowLightTrack) {
      const dx = (candidate.box.x + candidate.box.width / 2) - (lowLightTrack.box.x + lowLightTrack.box.width / 2);
      const dy = (candidate.box.y + candidate.box.height / 2) - (lowLightTrack.box.y + lowLightTrack.box.height / 2);
      const jumpDist = Math.hypot(dx, dy);
      if (jumpDist > W * 0.22) {
        // Never slide across the frame (or across a face); re-acquire cleanly at the new dark spot.
        lowLightTrack = null;
        pendingLowLightSince = now;
      } else {
        lowLightTrack.target = candidate.box;
        lowLightTrack.score = candidate.score;
        lowLightTrack.lastSeen = now;
      }
    } else {
      if (!pendingLowLightSince) pendingLowLightSince = now;
      if (now - pendingLowLightSince >= 700) {
        lowLightTrack = {
          box: { ...candidate.box },
          target: { ...candidate.box },
          stats: sampleLowLightAttributes(),
          score: candidate.score,
          seed: Math.random() * 10,
          born: now,
          lastSeen: now,
        };
      }
    }
  } else {
    pendingLowLightSince = 0;
    if (lowLightTrack && now - lowLightTrack.lastSeen > 750) {
      lowLightTrack = null;
    }
  }
}

function syncCanvasDimensions() {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return false;
  if (canvas.width !== vw || canvas.height !== vh) {
    canvas.width = vw;
    canvas.height = vh;
    smoothFaces = [];
    recentFaces = [];
    lowLightTrack = null;
    pendingLowLightSince = 0;
    return true;
  }
  return false;
}

function renderLoop(now) {
  if (!state.running || state.mode !== 'camera') return;

  syncCanvasDimensions();

  if (now - lastSampleAt > 180 && video.videoWidth) {
    sampleLumaFromSource(video, now);
    updateLowLightTrack(now, canvas.width, canvas.height);
  }

  renderSingleFrame(now);
  rafId = requestAnimationFrame(renderLoop);
}

function renderSingleFrame(now) {
  const W = canvas.width;
  const H = canvas.height;
  if (!video.videoWidth || !W || !H) return;

  ctx.save();
  if (state.mirrorEnabled) {
    ctx.translate(W, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, 0, 0, W, H);
  ctx.restore();

  const vis = getVisibleCanvasBounds(W, H);
  const { displayScale } = vis;

  for (const face of smoothFaces) {
    const drawX = state.mirrorEnabled ? W - face.box.x - face.box.width : face.box.x;
    drawDetectionBox({
      x: drawX,
      y: face.box.y,
      width: face.box.width,
      height: face.box.height,
      lines: buildFaceLines(face),
      W,
      H,
      vis,
      displayScale,
      alpha: 1,
    });
  }

  if (lowLightTrack && state.lowLightEnabled) {
    const activeFaceBoxes = smoothFaces.length
      ? smoothFaces.map((f) => f.box)
      : recentFaces.map((f) => f.box);

    if (collidesWithAnyFace(lowLightTrack.box, activeFaceBoxes)) {
      lowLightTrack = null;
      pendingLowLightSince = 0;
    } else {
      const lerp = reduceMotion ? 1 : 0.18;
      lowLightTrack.box.x += (lowLightTrack.target.x - lowLightTrack.box.x) * lerp;
      lowLightTrack.box.y += (lowLightTrack.target.y - lowLightTrack.box.y) * lerp;
      lowLightTrack.box.width += (lowLightTrack.target.width - lowLightTrack.box.width) * lerp;
      lowLightTrack.box.height += (lowLightTrack.target.height - lowLightTrack.box.height) * lerp;

      const stale = now - lowLightTrack.lastSeen;
      const fade = stale <= 400 ? 1 : Math.max(0, 1 - (stale - 400) / 350);
      if (fade > 0.03 && !collidesWithAnyFace(lowLightTrack.box, activeFaceBoxes)) {
        const jitterX = reduceMotion ? 0 : Math.sin(now / 430 + lowLightTrack.seed) * 1.4;
        const jitterY = reduceMotion ? 0 : Math.cos(now / 510 + lowLightTrack.seed) * 1.1;
        const bx = lowLightTrack.box.x + jitterX;
        const by = lowLightTrack.box.y + jitterY;
        const drawX = state.mirrorEnabled ? W - bx - lowLightTrack.box.width : bx;

        drawDetectionBox({
          x: drawX,
          y: by,
          width: lowLightTrack.box.width,
          height: lowLightTrack.box.height,
          lines: buildLowLightLines(lowLightTrack),
          W,
          H,
          vis,
          displayScale,
          alpha: fade,
        });
      }
    }
  }
}

function buildFaceLines(face) {
  if (isFaceCovered(face)) {
    return [`Person(${face.occluded.score.toFixed(2)})`];
  }
  if (!state.attrEnabled) {
    return ['Person'];
  }

  const lines = [];
  if (Number.isFinite(face.age)) {
    const age = Math.round(face.age);
    lines.push(`Age:${Math.max(1, age - 2)}-${age + 2}`);
  } else {
    lines.push('Age:--');
  }

  const topExpr = face.expressions
    ? Object.entries(face.expressions).sort((a, b) => b[1] - a[1])[0]
    : null;
  if (topExpr) {
    const mood = topExpr[0][0].toUpperCase() + topExpr[0].slice(1);
    lines.push(`Mood:${mood}(${topExpr[1].toFixed(2)})`);
  } else {
    lines.push('Mood:--');
  }

  if (face.gender && Number.isFinite(face.genderProbability)) {
    const gender = face.gender === 'male' ? 'Male' : 'Female';
    lines.push(`Gender:${gender}(${face.genderProbability.toFixed(2)})`);
  } else {
    lines.push('Gender:--');
  }
  return lines;
}

function buildLowLightLines(track) {
  if (!state.attrEnabled) {
    return ['Person'];
  }
  return [
    `Age:${track.stats.age}`,
    `Mood:${track.stats.mood}(${track.stats.moodProb})`,
    `Gender:${track.stats.gender}`,
  ];
}

function drawDetectionBox({ x, y, width, height, lines, W, H, vis, displayScale, alpha = 1 }) {
  const strokeW = Math.max(2, 2.8 / displayScale);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineWidth = strokeW;
  ctx.strokeStyle = '#22e568';
  ctx.strokeRect(
    x + strokeW / 2,
    y + strokeW / 2,
    Math.max(1, width - strokeW),
    Math.max(1, height - strokeW),
  );

  if (lines.length) {
    const minSide = Math.min(canvas.clientWidth || W, canvas.clientHeight || H);
    const fs = Math.max(12, Math.min(16, minSide * 0.028)) / displayScale;
    const lineHeight = fs * 1.28;
    const padX = fs * 0.36;
    const padY = fs * 0.24;

    ctx.font = `600 ${fs}px ${DATA_FONT}`;
    let maxW = 0;
    for (const line of lines) maxW = Math.max(maxW, ctx.measureText(line).width);

    const blockW = maxW + padX * 2;
    const blockH = lines.length * lineHeight + padY * 2 - (lineHeight - fs);
    const minX = vis ? vis.left : 8;
    const maxX = vis ? vis.right - blockW : W - blockW - 8;
    const minY = vis ? vis.top : 8;
    const maxY = vis ? vis.bottom - blockH : H - blockH - 8;

    const belowY = y + height + fs * 0.35;
    const aboveY = y - blockH - fs * 0.35;
    let ty;
    if (belowY <= maxY) {
      ty = belowY;
    } else if (aboveY >= minY) {
      ty = aboveY;
    } else {
      // Face spans near top and bottom of visible viewport: tuck label inside lower/upper visible edge.
      ty = Math.max(minY, Math.min(y + height - blockH - fs * 0.3, maxY));
    }
    ty = Math.max(minY, Math.min(ty, Math.max(minY, maxY)));
    const tx = Math.max(minX, Math.min(x, Math.max(minX, maxX)));

    ctx.fillStyle = 'rgba(6, 9, 13, 0.72)';
    ctx.fillRect(tx, ty, blockW, blockH);

    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'top';
    lines.forEach((line, idx) => {
      ctx.fillText(line, tx + padX, ty + padY + idx * lineHeight);
    });
  }
  ctx.restore();
}

function supportsRecording() {
  return (
    typeof MediaRecorder !== 'undefined' &&
    typeof canvas.captureStream === 'function' &&
    pickMime() !== ''
  );
}

function pickMime() {
  const types = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
  return types.find((t) => MediaRecorder.isTypeSupported(t)) || '';
}

function toggleRecording() {
  if (state.mode !== 'camera' || !state.running) return;
  if (recording) stopRecording();
  else startRecording();
}

function startRecording() {
  try {
    const capture = canvas.captureStream(30);
    recorder = new MediaRecorder(capture, { mimeType: pickMime(), videoBitsPerSecond: 8_000_000 });
    chunks = [];
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size) chunks.push(event.data);
    });
    recorder.addEventListener('stop', saveRecording);
    recorder.start(250);
    recording = true;
    recStart = performance.now();
    recBtn.classList.add('is-recording');
    recBtn.setAttribute('aria-label', 'Stop Recording');
    recBtn.dataset.tip = 'Stop';
    recDot.hidden = true;
    recStopSquare.hidden = false;
    recTimeEl.textContent = '0:00';
    recPill.hidden = false;
    recTick = setInterval(() => {
      const secs = Math.floor((performance.now() - recStart) / 1000);
      recTimeEl.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    }, 1000);
  } catch (err) {
    console.error('Recording failed:', err);
    recording = false;
  }
}

function stopRecording() {
  if (!recorder || !recording) return;
  recording = false;
  clearInterval(recTick);
  recBtn.classList.remove('is-recording');
  recBtn.setAttribute('aria-label', 'Record Video');
  recBtn.dataset.tip = 'Record Video';
  recDot.hidden = false;
  recStopSquare.hidden = true;
  recPill.hidden = true;
  recorder.stop();
  recorder.stream.getTracks().forEach((track) => track.stop());
}

function saveRecording() {
  const type = recorder?.mimeType || 'video/webm';
  const ext = type.includes('mp4') ? 'mp4' : 'webm';
  const blob = new Blob(chunks, { type });
  chunks = [];
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  a.href = url;
  a.download = `facerecognition-${stamp}.${ext}`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  flashButton(recBtn);
  recorder = null;
}

function captureSnapshot() {
  if (!canvas.width || !canvas.height || state.mode !== 'camera') return;
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    a.href = url;
    a.download = `facerecognition-${stamp}.png`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    flashButton(snapBtn);
  }, 'image/png');
}
