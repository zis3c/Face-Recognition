// Browser-side SSD-MobileNet face detector (AIZOOTech MIT model) and box fusion utilities.

const FEATURE_MAP_SIZES = [
  [33, 33],
  [17, 17],
  [9, 9],
  [5, 5],
  [3, 3],
];
const ANCHOR_SIZES = [
  [0.04, 0.056],
  [0.08, 0.11],
  [0.16, 0.22],
  [0.32, 0.45],
  [0.64, 0.72],
];
const ANCHOR_RATIOS = [
  [1, 0.62, 0.42],
  [1, 0.62, 0.42],
  [1, 0.62, 0.42],
  [1, 0.62, 0.42],
  [1, 0.62, 0.42],
];
const VARIANCES = [0.1, 0.1, 0.2, 0.2];

function generateAnchors(tf) {
  return tf.tidy(() => {
    const blocks = FEATURE_MAP_SIZES.map((featureSize, idx) => {
      const [fw, fh] = featureSize;
      const cx = tf.div(tf.add(tf.linspace(0, fw - 1, fw), 0.5), fw);
      const cy = tf.div(tf.add(tf.linspace(0, fh - 1, fh), 0.5), fh);
      const cxGrid = tf.matMul(tf.ones([fh, 1]), cx.reshape([1, fw]));
      const cyGrid = tf.matMul(cy.reshape([fh, 1]), tf.ones([1, fw]));
      const center = tf.concat([tf.expandDims(cxGrid, -1), tf.expandDims(cyGrid, -1)], -1);
      const numAnchors = ANCHOR_SIZES[idx].length + ANCHOR_RATIOS[idx].length - 1;
      const centerTiled = tf.tile(center, [1, 1, 2 * numAnchors]);

      const wh = [];
      for (const scale of ANCHOR_SIZES[idx]) {
        const ratio = ANCHOR_RATIOS[idx][0];
        const halfW = (scale * Math.sqrt(ratio)) / 2;
        const halfH = scale / Math.sqrt(ratio) / 2;
        wh.push(-halfW, -halfH, halfW, halfH);
      }
      for (const ratio of ANCHOR_RATIOS[idx].slice(1)) {
        const scale = ANCHOR_SIZES[idx][0];
        const halfW = (scale * Math.sqrt(ratio)) / 2;
        const halfH = scale / Math.sqrt(ratio) / 2;
        wh.push(-halfW, -halfH, halfW, halfH);
      }
      return tf.add(centerTiled, tf.tensor1d(wh)).reshape([-1, 4]);
    });
    return tf.concat(blocks, 0);
  });
}

function decodeBBoxes(tf, anchors, rawOutput) {
  const [anchorXmin, anchorYmin, anchorXmax, anchorYmax] = tf.split(anchors, [1, 1, 1, 1], -1);
  const anchorCX = tf.div(tf.add(anchorXmin, anchorXmax), 2);
  const anchorCY = tf.div(tf.add(anchorYmin, anchorYmax), 2);
  const anchorW = tf.sub(anchorXmax, anchorXmin);
  const anchorH = tf.sub(anchorYmax, anchorYmin);

  const scaled = tf.mul(rawOutput, tf.tensor1d(VARIANCES));
  const [rawCX, rawCY, rawW, rawH] = tf.split(scaled, [1, 1, 1, 1], -1);
  const predictCX = tf.add(tf.mul(rawCX, anchorW), anchorCX);
  const predictCY = tf.add(tf.mul(rawCY, anchorH), anchorCY);
  const predictW = tf.mul(tf.exp(rawW), anchorW);
  const predictH = tf.mul(tf.exp(rawH), anchorH);

  const xmin = tf.sub(predictCX, tf.div(predictW, 2));
  const ymin = tf.sub(predictCY, tf.div(predictH, 2));
  const xmax = tf.add(predictCX, tf.div(predictW, 2));
  const ymax = tf.add(predictCY, tf.div(predictH, 2));
  return tf.concat([ymin, xmin, ymax, xmax], -1);
}

export class FaceSSDDetector {
  constructor(tf, modelUrl = './models/ssd-face/model.json') {
    this.tf = tf;
    this.modelUrl = modelUrl;
    this.model = null;
    this.anchors = null;
  }

  async load() {
    if (this.model) return this.model;
    await this.tf.ready();
    this.model = await this.tf.loadLayersModel(this.modelUrl);
    if (typeof this.tf.nextFrame === 'function') await this.tf.nextFrame();
    this.anchors = generateAnchors(this.tf);
    if (typeof this.tf.nextFrame === 'function') await this.tf.nextFrame();
    // Warm up WebGL shaders between animation frames so startup never freezes the tab.
    this.tf.tidy(() => {
      const dummy = this.tf.zeros([1, 260, 260, 3]);
      this.model.predict(dummy);
    });
    if (typeof this.tf.nextFrame === 'function') await this.tf.nextFrame();
    return this.model;
  }

  async detect(source, frameWidth, frameHeight, confThresh = 0.45, iouThresh = 0.45) {
    if (!this.model || !this.anchors) return [];
    const tf = this.tf;

    const tensors = tf.tidy(() => {
      const input = tf.browser
        .fromPixels(source)
        .resizeBilinear([260, 260])
        .toFloat()
        .div(255)
        .expandDims(0);
      const [rawBBoxes, rawConfidences] = this.model.predict(input);
      const bboxes = decodeBBoxes(tf, this.anchors, tf.squeeze(rawBBoxes, [0]));
      const confidences = tf.squeeze(rawConfidences, [0]);
      const classIds = tf.argMax(confidences, -1);
      const scores = tf.max(confidences, -1);
      return { bboxes, classIds, scores };
    });

    try {
      const keepTensor = await tf.image.nonMaxSuppressionAsync(
        tensors.bboxes,
        tensors.scores,
        12,
        iouThresh,
        confThresh,
      );
      const [keepData, boxData, classData, scoreData] = await Promise.all([
        keepTensor.data(),
        tensors.bboxes.data(),
        tensors.classIds.data(),
        tensors.scores.data(),
      ]);
      keepTensor.dispose();

      const results = [];
      for (const idx of keepData) {
        const ymin = Math.max(0, boxData[4 * idx + 0] * frameHeight);
        const xmin = Math.max(0, boxData[4 * idx + 1] * frameWidth);
        const ymax = Math.min(frameHeight, boxData[4 * idx + 2] * frameHeight);
        const xmax = Math.min(frameWidth, boxData[4 * idx + 3] * frameWidth);
        const width = xmax - xmin;
        const height = ymax - ymin;
        if (width < 18 || height < 18) continue;
        results.push({
          box: { x: xmin, y: ymin, width, height },
          isOccluded: classData[idx] === 0,
          score: Number(scoreData[idx]),
        });
      }
      return results;
    } finally {
      tensors.bboxes.dispose();
      tensors.classIds.dispose();
      tensors.scores.dispose();
    }
  }
}

export function plainBox(b) {
  if (!b) return null;
  const x = Number(b.x ?? b._x);
  const y = Number(b.y ?? b._y);
  const width = Number(b.width ?? b._width);
  const height = Number(b.height ?? b._height);
  if (![x, y, width, height].every(Number.isFinite)) return null;
  return { x, y, width, height };
}

export function extractFaceBox(faceRes) {
  if (!faceRes) return null;
  return plainBox(faceRes.detection ? faceRes.detection.box : faceRes.box);
}

export function boxIoU(a, b) {
  const ba = plainBox(a);
  const bb = plainBox(b);
  if (!ba || !bb) return 0;
  const x1 = Math.max(ba.x, bb.x);
  const y1 = Math.max(ba.y, bb.y);
  const x2 = Math.min(ba.x + ba.width, bb.x + bb.width);
  const y2 = Math.min(ba.y + ba.height, bb.y + bb.height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (inter <= 0) return 0;
  const union = ba.width * ba.height + bb.width * bb.height - inter;
  return union > 0 ? inter / union : 0;
}

export function fuseDetections(ssdResults, faceApiResults, iouThreshold = 0.22) {
  const usedFaceIndices = new Set();
  const merged = [];

  for (const ssdDet of ssdResults) {
    const ssdBox = plainBox(ssdDet.box);
    if (!ssdBox) continue;

    let bestIdx = -1;
    let bestIoU = iouThreshold;
    faceApiResults.forEach((faceRes, idx) => {
      if (usedFaceIndices.has(idx)) return;
      const faceBox = extractFaceBox(faceRes);
      if (!faceBox) return;
      const score = boxIoU(ssdBox, faceBox);
      if (score > bestIoU) {
        bestIoU = score;
        bestIdx = idx;
      }
    });

    if (bestIdx >= 0) {
      usedFaceIndices.add(bestIdx);
      const faceRes = faceApiResults[bestIdx];
      merged.push({
        box: ssdBox,
        occluded: { active: ssdDet.isOccluded, score: ssdDet.score },
        fromFaceApi: true,
        age: faceRes.age ?? null,
        gender: faceRes.gender ?? null,
        genderProbability: faceRes.genderProbability ?? null,
        expressions: faceRes.expressions ?? null,
      });
    } else {
      merged.push({
        box: ssdBox,
        occluded: { active: ssdDet.isOccluded, score: ssdDet.score },
        fromFaceApi: false,
        age: null,
        gender: null,
        genderProbability: null,
        expressions: null,
      });
    }
  }

  faceApiResults.forEach((faceRes, idx) => {
    if (usedFaceIndices.has(idx)) return;
    const faceBox = extractFaceBox(faceRes);
    if (!faceBox) return;
    merged.push({
      box: faceBox,
      occluded: null,
      fromFaceApi: true,
      age: faceRes.age ?? null,
      gender: faceRes.gender ?? null,
      genderProbability: faceRes.genderProbability ?? null,
      expressions: faceRes.expressions ?? null,
    });
  });

  return merged;
}
