// Real-time luminance field analyzer for low-light region locking.

export const LOWLIGHT_EXPRESSIONS = ['Angry', 'Sad', 'Fearful', 'Neutral', 'Disgusted'];

export function sampleLowLightAttributes(rand = Math.random) {
  const base = 180 + Math.floor(rand() * 340);
  const span = 2 + Math.floor(rand() * 4);
  return {
    age: `${base}-${base + span}`,
    mood: LOWLIGHT_EXPRESSIONS[Math.floor(rand() * LOWLIGHT_EXPRESSIONS.length)],
    moodProb: (0.68 + rand() * 0.29).toFixed(2),
    gender: 'unknown',
    prob: (0.11 + rand() * 0.24).toFixed(2),
  };
}

function overlaps(a, b, pad = 0) {
  return (
    a.x < b.x + b.width + pad &&
    a.x + a.width > b.x - pad &&
    a.y < b.y + b.height + pad &&
    a.y + a.height > b.y - pad
  );
}

function expandPersonZones(face, frameWidth, frameHeight) {
  // Keep head exclusion tight around the ears so adjacent dark doorways stay open,
  // while excluding wide shoulders/arms/black clothing below the jawline.
  const headPadX = face.width * 0.12;
  const headPadTop = face.height * 0.42;
  const headPadBottom = face.height * 0.08;
  const hx = Math.max(0, face.x - headPadX);
  const hy = Math.max(0, face.y - headPadTop);
  const hRight = Math.min(frameWidth, face.x + face.width + headPadX);
  const hBottom = Math.min(frameHeight, face.y + face.height + headPadBottom);

  const torsoPadX = face.width * 1.5;
  const tx = Math.max(0, face.x - torsoPadX);
  const ty = Math.min(frameHeight, face.y + face.height * 0.78);
  const tRight = Math.min(frameWidth, face.x + face.width + torsoPadX);

  const zones = [{ x: hx, y: hy, width: Math.max(1, hRight - hx), height: Math.max(1, hBottom - hy) }];
  if (ty < frameHeight - 4) {
    zones.push({ x: tx, y: ty, width: Math.max(1, tRight - tx), height: frameHeight - ty });
  }
  return zones;
}

function percentile(values, p) {
  if (!values.length) return 128;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

export function findDarkRegions(
  tiles,
  cols,
  rows,
  frameWidth,
  frameHeight,
  faces = [],
  options = {},
) {
  if (!Array.isArray(tiles) || tiles.length !== cols * rows || cols < 4 || rows < 4) {
    return [];
  }

  const {
    absDarkLuma = 54,
    contrastMaxLuma = 78,
    minContrastDelta = 30,
    highContrastMaxLuma = 108,
    highContrastDelta = 75,
    allowBrightFallback = true,
    maxRegions = 1,
    visibleBounds = null,
    windows = [
      [2, 2],
      [1, 2],
    ],
  } = options;

  const minVisX = visibleBounds ? visibleBounds.left : 6;
  const maxVisX = visibleBounds ? visibleBounds.right : frameWidth - 6;
  const minVisY = visibleBounds ? visibleBounds.top : 6;
  const maxVisY = visibleBounds ? visibleBounds.bottom : frameHeight * 0.86;

  const tileW = frameWidth / cols;
  const tileH = frameHeight / rows;
  const personZones = faces.flatMap((face) => expandPersonZones(face, frameWidth, frameHeight));
  const brightRef = percentile(tiles, 0.78);

  const isTileBlocked = (cx, cy) => {
    const tileBox = { x: cx * tileW, y: cy * tileH, width: tileW, height: tileH };
    return personZones.some((zone) => overlaps(tileBox, zone, 4));
  };

  const marginX = cols >= 10 ? 1 : 0;
  const marginY = rows >= 8 ? 1 : 0;
  const candidates = [];
  const ambientCandidates = [];

  for (const [winCols, winRows] of windows) {
    for (let y = marginY; y <= rows - winRows - marginY; y++) {
      for (let x = marginX; x <= cols - winCols - marginX; x++) {
        let sum = 0;
        let darkest = 255;
        let blocked = false;

        for (let dy = 0; dy < winRows && !blocked; dy++) {
          for (let dx = 0; dx < winCols; dx++) {
            const cx = x + dx;
            const cy = y + dy;
            if (isTileBlocked(cx, cy)) {
              blocked = true;
              break;
            }
            const value = tiles[cy * cols + cx];
            sum += value;
            if (value < darkest) darkest = value;
          }
        }

        if (blocked) continue;
        const mean = sum / (winCols * winRows);
        const contrast = brightRef - mean;
        const qualifiesAbsolute = mean <= absDarkLuma;
        const qualifiesContrast = mean <= contrastMaxLuma && contrast >= minContrastDelta;
        const qualifiesHighContrast = mean <= highContrastMaxLuma && contrast >= highContrastDelta;

        const centerX = (x + winCols / 2) * tileW;
        const centerY = (y + winRows / 2) * tileH;

        const baseSize = Math.max(
          frameHeight * 0.095,
          Math.min(frameHeight * 0.165, Math.max(winCols * tileW, winRows * tileH) * 0.92),
        );
        const width = baseSize * 0.94;
        const height = baseSize;
        const box = {
          x: Math.max(6, Math.min(frameWidth - width - 6, centerX - width / 2)),
          y: Math.max(6, Math.min(frameHeight - height - 6, centerY - height / 2)),
          width,
          height,
        };

        if (personZones.some((zone) => overlaps(box, zone, 8))) continue;
        // Keep dark-region sensor inside the actually visible viewport and above dark foreground shirts.
        if (box.x < minVisX || box.x + box.width > maxVisX) continue;
        if (box.y < minVisY || box.y + box.height > Math.min(frameHeight * 0.86, maxVisY)) continue;

        if (qualifiesAbsolute || qualifiesContrast || qualifiesHighContrast) {
          const darknessScore = Math.max(0, 1 - mean / 115);
          const contrastBonus = Math.min(0.42, Math.max(0, contrast / 180));
          const score = Math.min(0.97, Math.max(0.45, darknessScore * 0.65 + contrastBonus));
          candidates.push({ box, luma: mean, darkest, contrast, score, mode: 'dark' });
        } else if (
          allowBrightFallback &&
          winCols === 2 &&
          winRows === 2 &&
          box.y + box.height <= Math.min(frameHeight * 0.78, maxVisY)
        ) {
          // On uniform bright/white walls with no shadows, prefer an open upper-mid wall pocket
          // subtly dimmer than peak white and well separated from any detected human face.
          const relY = centerY / frameHeight;
          const heightFit = 1 - Math.min(1, Math.abs(relY - 0.36) / 0.4);
          const relX = centerX / frameWidth;
          // Slight preference for natural peeking flanks (~24% or ~76% across frame) to avoid noise hops.
          const flankFit = 1 - Math.min(Math.abs(relX - 0.24), Math.abs(relX - 0.76));
          let minFaceGap = 1;
          for (const face of faces) {
            const fcx = face.x + face.width / 2;
            const fcy = face.y + face.height / 2;
            minFaceGap = Math.min(minFaceGap, Math.hypot(centerX - fcx, centerY - fcy) / frameWidth);
          }
          const subtleShade = Math.max(0, Math.min(1, (255 - mean) / 140));
          const ambientRank = subtleShade * 0.45 + heightFit * 0.28 + flankFit * 0.15 + Math.min(0.5, minFaceGap) * 0.24;
          const score = Math.min(0.78, Math.max(0.46, 0.5 + subtleShade * 0.22));
          ambientCandidates.push({ box, luma: mean, darkest, contrast, score, ambientRank, mode: 'ambient' });
        }
      }
    }
  }

  const pool = candidates.length
    ? candidates.sort((a, b) => a.luma - b.luma || b.contrast - a.contrast)
    : ambientCandidates.sort((a, b) => b.ambientRank - a.ambientRank || a.luma - b.luma);

  const picked = [];
  for (const candidate of pool) {
    if (picked.length >= maxRegions) break;
    const tooClose = picked.some((kept) => overlaps(kept.box, candidate.box, frameWidth * 0.08));
    if (!tooClose) picked.push(candidate);
  }
  return picked;
}

export function lumaBand(luma) {
  if (luma < 55) return 'Low';
  if (luma < 125) return 'Dim';
  return 'Normal';
}
