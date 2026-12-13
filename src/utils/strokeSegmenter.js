/**
 * Segments an array of strokes into individual character clusters using 2D
 * spatial proximity, and groups clusters into separate lines & equations.
 */

// --- Tunables -------------------------------------------------------------
// A stroke this small (relative to character scale) counts as a dot.
// Matches the dot threshold in operatorClassifier.
const DOT_RATIO = 0.24;

// Two non-dot strokes whose boxes overlap horizontally by less than this
// fraction of the narrower stroke are treated as neighbouring characters
// (e.g. slanted "12"), not parts of one character.
const MIN_X_OVERLAP_RATIO = 0.25;
// --------------------------------------------------------------------------

function computeBounds(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
    width: maxX - minX,
    height: maxY - minY,
  };
}

function axisGap(aMin, aMax, bMin, bMax) {
  if (aMax < bMin) return bMin - aMax;
  if (bMax < aMin) return aMin - bMax;
  return 0; // overlapping
}

function median(values, fallback = 40) {
  if (!values.length) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Estimates a reference character scale from stroke heights (ignoring tiny dots).
 */
export function estimateCharacterScale(strokeBoxes) {
  const heights = strokeBoxes
    .map((b) => Math.max(b.height, b.width * 0.5))
    .filter((h) => h >= 12);
  return Math.max(24, median(heights, 45));
}

/**
 * Segments freehand strokes into character clusters using 2D connected components.
 */
export function segmentStrokes(strokes) {
  if (!strokes || strokes.length === 0) return [];

  const valid = strokes.filter(
    (s) =>
      s.type === 'freehand' &&
      s.tool !== 'point-eraser' &&
      s.tool !== 'area-eraser' &&
      s.points &&
      s.points.length > 0
  );
  if (valid.length === 0) return [];

  const boxes = valid.map((stroke, idx) => ({
    idx,
    stroke,
    ...computeBounds(stroke.points),
  }));

  const scale = estimateCharacterScale(boxes);
  const maxGapX = Math.max(5, scale * 0.12);
  const maxGapY = Math.max(8, scale * 0.35);

  const isDot = (b) => b.width <= scale * DOT_RATIO && b.height <= scale * DOT_RATIO;

  // Union-Find for 2D connected components (iterative, with path compression)
  const parent = boxes.map((_, i) => i);
  const find = (x) => {
    let root = x;
    while (parent[root] !== root) root = parent[root];
    while (parent[x] !== root) {
      const next = parent[x];
      parent[x] = root;
      x = next;
    }
    return root;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];

      const gx = axisGap(a.minX, a.maxX, b.minX, b.maxX);
      const gy = axisGap(a.minY, a.maxY, b.minY, b.maxY);

      if (gx > maxGapX) continue;

      const xOverlap = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
      const minW = Math.max(1, Math.min(a.width, b.width));
      const maxW = Math.max(a.width, b.width);
      const dotA = isDot(a);
      const dotB = isDot(b);

      // A dot only joins a stroke it sits above/below/inside (like the dots of `÷`).
      // A dot beside a digit (decimal point) stays its own cluster so it can be read as `.`
      if (dotA !== dotB && xOverlap <= 0) continue;

      // Barely-overlapping boxes are neighbouring characters (slanted handwriting),
      // not parts of one character.
      if (!dotA && !dotB && xOverlap > 0 && xOverlap < minW * MIN_X_OVERLAP_RATIO) continue;

      // Standard 2D proximity: overlapping/close in both X and Y
      if (gy <= maxGapY) {
        union(i, j);
        continue;
      }

      // Special case for stacked symbols (`=` and `÷`):
      // Strokes overlap in X, are horizontally aligned, and have a moderate Y gap.
      const isFlatOrDotA = a.height <= scale * 0.35;
      const isFlatOrDotB = b.height <= scale * 0.35;

      if (
        isFlatOrDotA &&
        isFlatOrDotB &&
        xOverlap >= minW * 0.3 &&
        Math.abs(a.centerX - b.centerX) <= maxW * 0.55 &&
        gy <= Math.max(scale * 1.15, maxW * 0.7)
      ) {
        union(i, j);
      }
    }
  }

  const groups = new Map();
  for (let i = 0; i < boxes.length; i++) {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(boxes[i]);
  }

  const clusters = [];
  for (const group of groups.values()) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const groupStrokes = [];
    for (const b of group) {
      groupStrokes.push(b.stroke);
      if (b.minX < minX) minX = b.minX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.maxY > maxY) maxY = b.maxY;
    }
    clusters.push({
      strokes: groupStrokes,
      bounds: {
        minX,
        minY,
        maxX,
        maxY,
        width: maxX - minX,
        height: maxY - minY,
      },
      scale,
    });
  }

  return clusters;
}

/**
 * Groups character clusters into horizontal lines, and splits each line into
 * distinct equations if there is a wide horizontal gap between expressions.
 */
export function groupClustersIntoLines(clusters) {
  if (!clusters || clusters.length === 0) return [];

  const sortedByY = [...clusters].sort((a, b) => {
    const ca = (a.bounds.minY + a.bounds.maxY) / 2;
    const cb = (b.bounds.minY + b.bounds.maxY) / 2;
    return ca - cb;
  });

  const lines = [];
  let currentLine = [];

  for (const c of sortedByY) {
    if (currentLine.length === 0) {
      currentLine.push(c);
      continue;
    }

    let sumCenterY = 0;
    let sumHeight = 0;
    for (const cl of currentLine) {
      sumCenterY += (cl.bounds.minY + cl.bounds.maxY) / 2;
      sumHeight += Math.max(cl.bounds.height, cl.scale || 30);
    }
    const lineCenterY = sumCenterY / currentLine.length;
    const avgScale = sumHeight / currentLine.length;
    const cCenterY = (c.bounds.minY + c.bounds.maxY) / 2;

    // Mostly scale-relative; the small floor only guards against tiny handwriting
    if (Math.abs(cCenterY - lineCenterY) <= Math.max(20, avgScale * 0.9)) {
      currentLine.push(c);
    } else {
      lines.push(currentLine);
      currentLine = [c];
    }
  }
  if (currentLine.length > 0) lines.push(currentLine);

  // Sort each line left-to-right and split side-by-side equations on wide gaps
  const equations = [];
  for (const line of lines) {
    line.sort((a, b) => a.bounds.minX - b.bounds.minX);
    const lineScale = median(
      line.map((c) => Math.max(c.bounds.height, c.bounds.width, c.scale || 40)),
      45
    );
    // Scale-relative (was a fixed 120px floor, which broke for small/large handwriting)
    const splitGapX = Math.max(60, lineScale * 2.5);

    let currentEq = [line[0]];
    for (let i = 1; i < line.length; i++) {
      const prev = currentEq[currentEq.length - 1];
      const curr = line[i];
      const gap = curr.bounds.minX - prev.bounds.maxX;

      if (gap > splitGapX) {
        equations.push(currentEq);
        currentEq = [curr];
      } else {
        currentEq.push(curr);
      }
    }
    if (currentEq.length > 0) equations.push(currentEq);
  }

  return equations;
}