import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LOWLIGHT_EXPRESSIONS,
  sampleLowLightAttributes,
  findDarkRegions,
  lumaBand,
} from '../src/detectors/lowlight-sensor.js';
import { boxIoU, fuseDetections } from '../src/detectors/face-ssd.js';

const COLS = 16;
const ROWS = 12;

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function paintDarkPatch(tiles, x0, y0, w, h, luma) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      tiles[y * COLS + x] = luma;
    }
  }
}

test('low-light attributes use valid expression labels and ranges', () => {
  const rand = seeded(42);
  for (let i = 0; i < 40; i++) {
    const stats = sampleLowLightAttributes(rand);
    const [lo, hi] = stats.age.split('-').map(Number);
    assert.ok(Number.isInteger(lo) && Number.isInteger(hi));
    assert.ok(lo >= 180 && lo <= 519);
    assert.ok(hi - lo >= 2 && hi - lo <= 5);
    assert.ok(LOWLIGHT_EXPRESSIONS.includes(stats.mood));
    assert.equal(stats.gender, 'unknown');
    assert.match(stats.moodProb, /^0\.\d{2}$/);
  }
});

test('dark doorway region takes priority while pure white walls fall back to open background', () => {
  const brightTiles = new Array(COLS * ROWS).fill(225);
  assert.equal(findDarkRegions(brightTiles, COLS, ROWS, 1280, 720, [], { allowBrightFallback: false }).length, 0);

  const whiteFallback = findDarkRegions(brightTiles, COLS, ROWS, 1280, 720);
  assert.equal(whiteFallback.length, 1);
  assert.equal(whiteFallback[0].mode, 'ambient');

  const tiles = new Array(COLS * ROWS).fill(225);
  paintDarkPatch(tiles, 3, 5, 3, 3, 18);
  const regions = findDarkRegions(tiles, COLS, ROWS, 1280, 720);
  assert.equal(regions.length, 1);
  assert.equal(regions[0].mode, 'dark');
  assert.ok(regions[0].luma <= 20);
  assert.ok(regions[0].box.x > 150 && regions[0].box.x < 420);
});

test('dark-region sensor excludes face, hair, and dark torso below chin', () => {
  const tiles = new Array(COLS * ROWS).fill(175);
  paintDarkPatch(tiles, 10, 8, 4, 4, 14);
  paintDarkPatch(tiles, 3, 5, 2, 3, 22);

  const face = { x: 820, y: 210, width: 220, height: 240 };
  const regions = findDarkRegions(tiles, COLS, ROWS, 1280, 720, [face]);
  assert.equal(regions.length, 1);
  assert.ok(regions[0].box.x < 500, 'should select the background doorway, not dark clothing');
});

test('dark-region sensor ignores dark clothing and spawns only in open white wall space', () => {
  const tiles = new Array(COLS * ROWS).fill(215);
  paintDarkPatch(tiles, 10, 8, 4, 4, 10);
  const face = { x: 820, y: 210, width: 220, height: 240 };
  const regions = findDarkRegions(tiles, COLS, ROWS, 1280, 720, [face]);
  assert.equal(regions.length, 1);
  assert.equal(regions[0].mode, 'ambient');
  assert.ok(regions[0].box.x + regions[0].box.width < face.x - face.width * 0.5, 'must stay away from person & dark clothing');
  assert.equal(findDarkRegions(tiles, COLS, ROWS, 1280, 720, [face], { allowBrightFallback: false }).length, 0);
});

test('dark-region sensor ignores wide black shirts and shoulders below jawline', () => {
  const tiles = new Array(COLS * ROWS).fill(210);
  paintDarkPatch(tiles, 3, 7, 10, 5, 10);
  const face = { x: 540, y: 180, width: 200, height: 220 };
  const regions = findDarkRegions(tiles, COLS, ROWS, 1280, 720, [face]);
  assert.equal(regions.length, 1);
  assert.equal(regions[0].mode, 'ambient');
  assert.ok(regions[0].box.y + regions[0].box.height <= face.y + face.height * 0.8, 'must spawn above dark shoulders/shirt');
  assert.equal(findDarkRegions(tiles, COLS, ROWS, 1280, 720, [face], { allowBrightFallback: false }).length, 0);
});

test('fuseDetections matches SSD boxes with face-api attributes and keeps occluded faces', () => {
  const ssdDetections = [
    { box: { x: 100, y: 100, width: 160, height: 180 }, isOccluded: false, score: 0.94 },
    { box: { x: 520, y: 120, width: 150, height: 170 }, isOccluded: true, score: 0.96 },
  ];
  const faceApiDetections = [
    {
      detection: { box: { x: 106, y: 98, width: 155, height: 182 } },
      age: 26,
      gender: 'male',
      genderProbability: 0.97,
      expressions: { neutral: 0.91, happy: 0.05 },
    },
  ];
  assert.ok(boxIoU(ssdDetections[0].box, faceApiDetections[0].detection.box) > 0.8);

  const fused = fuseDetections(ssdDetections, faceApiDetections);
  assert.equal(fused.length, 2);
  assert.equal(fused[0].occluded.active, false);
  assert.equal(fused[0].fromFaceApi, true);
  assert.equal(fused[0].age, 26);
  assert.equal(fused[1].occluded.active, true);
  assert.equal(fused[1].fromFaceApi, false);
  assert.equal(fused[1].age, null);
});

test('fuseDetections handles bare FaceDetection objects and getter-based Box instances', () => {
  class FakeBox {
    constructor(x, y, width, height) {
      this._x = x;
      this._y = y;
      this._width = width;
      this._height = height;
    }
    get x() { return this._x; }
    get y() { return this._y; }
    get width() { return this._width; }
    get height() { return this._height; }
  }

  const ssdDetections = [
    { box: { x: 100, y: 100, width: 160, height: 180 }, isOccluded: false, score: 0.91 },
  ];
  const bareFaceApiDetections = [{ box: new FakeBox(102, 99, 158, 180) }];
  const fused = fuseDetections(ssdDetections, bareFaceApiDetections);
  assert.equal(fused.length, 1);
  assert.deepEqual(fused[0].box, { x: 100, y: 100, width: 160, height: 180 });
  assert.equal(fused[0].occluded.active, false);
});

test('dark-region sensor detects narrow dark night windows against bright walls', () => {
  const tiles = new Array(COLS * ROWS).fill(238);
  // Narrow 1-column dark window pane (luma ~78) on the left like a webcam night window
  paintDarkPatch(tiles, 3, 2, 1, 3, 78);
  paintDarkPatch(tiles, 3, 6, 1, 3, 77);
  // Leaning user wearing black shirt on the right
  paintDarkPatch(tiles, 9, 8, 7, 4, 35);
  const face = { x: 640, y: 110, width: 240, height: 360 };

  const regions = findDarkRegions(tiles, COLS, ROWS, 1280, 720, [face]);
  assert.equal(regions.length, 1);
  assert.ok(regions[0].box.x >= 180 && regions[0].box.x <= 320, 'should lock onto the narrow dark window on the left');
});

test('dark-region sensor respects visibleBounds so boxes never spawn in cropped margins', () => {
  const tiles = new Array(COLS * ROWS).fill(210);
  // Dark strip at very top (y ~ 60) outside cropped ultrawide viewport, plus dark patch inside visible area
  paintDarkPatch(tiles, 3, 1, 2, 2, 12);
  paintDarkPatch(tiles, 3, 5, 2, 2, 25);
  const regions = findDarkRegions(tiles, COLS, ROWS, 1280, 720, [], {
    visibleBounds: { left: 16, top: 140, right: 1264, bottom: 560 },
  });
  assert.equal(regions.length, 1);
  assert.ok(regions[0].box.y >= 140, 'should skip cropped top margin and pick visible dark region');
});

test('lumaBand maps luminance values to lighting bands', () => {
  assert.equal(lumaBand(25), 'Low');
  assert.equal(lumaBand(90), 'Dim');
  assert.equal(lumaBand(190), 'Normal');
});
