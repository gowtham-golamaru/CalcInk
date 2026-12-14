/**
 * Segments an array of strokes into individual character clusters using 2D
 * polyline proximity + spatial rules, and groups clusters into lines & equations.
 */

const DOT_RATIO = 0.24;
const MIN_X_OVERLAP_RATIO = 0.25;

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
  return 0;
}

function distToSegSq(p, v, w) {
  const l2 = (w.x - v.x) ** 2 + (w.y - v.y) ** 2;
  if (l2 === 0) return (p.x - v.x) ** 2 + (p.y - v.y) ** 2;
  const t = Math.max(0, Math.min(1, ((p.x - v.x) * (w.x - v.x) + (p.y - v.y) * (w.y - v.y)) / l2));
  return (p.x - (v.x + t * (w.x - v.x))) ** 2 + (p.y - (v.y + t * (w.y - v.y))) ** 2;
}

function ccw(A, B, C) {
  return (C.y - A.y) * (B.x - A.x) > (B.y - A.y) * (C.x - A.x);
}

function segmentsIntersect(p1, p2, q1, q2) {
  return ccw(p1, q1, q2) !== ccw(p2, q1, q2) && ccw(p1, p2, q1) !== ccw(p1, p2, q2);
}

/**
 * Returns true if two polylines intersect or come within `maxDist` pixels of
 * each other (handles overlapping bounding boxes of non-touching characters).
 */
function strokesTouchOrClose(ptsA, ptsB, maxDist) {
  const maxDistSq = maxDist * maxDist;

  // Subsample dense strokes for O(1)-ish speed on long mouse paths
  const stepA = Math.max(1, Math.floor(ptsA.length / 24));
  const stepB = Math.max(1, Math.floor(ptsB.length / 24));

  const aSample = [];
  for (let i = 0; i < ptsA.length; i += stepA) aSample.push(ptsA[i]);
  if (aSample[aSample.length - 1] !== ptsA[ptsA.length - 1]) aSample.push(ptsA[ptsA.length - 1]);

  const bSample = [];
  for (let i = 0; i < ptsB.length; i += stepB) bSample.push(ptsB[i]);
  if (bSample[bSample.length - 1] !== ptsB[ptsB.length - 1]) bSample.push(ptsB[ptsB.length - 1]);

  for (let i = 0; i < aSample.length; i++) {
    const pa = aSample[i];
    if (bSample.length === 1) {
      if (distToSegSq(pa, bSample[0], bSample[0]) <= maxDistSq) return true;
    } else {
      for (let j = 1; j < bSample.length; j++) {
        if (distToSegSq(pa, bSample[j - 1], bSample[j]) <= maxDistSq) return true;
        if (i > 0 && segmentsIntersect(aSample[i - 1], pa, bSample[j - 1], bSample[j])) {
          return true;
        }
      }
    }
  }

  for (let j = 0; j < bSample.length; j++) {
    const pb = bSample[j];
    if (aSample.length === 1) {
      if (distToSegSq(pb, aSample[0], aSample[0]) <= maxDistSq) return true;
    } else {
      for (let i = 1; i < aSample.length; i++) {
        if (distToSegSq(pb, aSample[i - 1], aSample[i]) <= maxDistSq) return true;
      }
    }
  }

  return false;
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
 * Estimates a reference character scale from non-flat strokes (ignoring `-`, `=`, and dots)
 * so flat operator bars don't drag the scale down.
 */
export function estimateCharacterScale(strokeBoxes) {
  const nonFlatHeights = strokeBoxes
    .filter((b) => b.height >= 16 && b.height >= b.width * 0.4)
    .map((b) => b.height);

  if (nonFlatHeights.length > 0) {
    const sorted = [...nonFlatHeights].sort((a, b) => a - b);
    const p60 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.6))];
    return Math.max(28, p60);
  }

  const fallbackHeights = strokeBoxes
    .map((b) => Math.max(b.height, b.width * 0.5))
    .filter((h) => h >= 12);
  return Math.max(28, median(fallbackHeights, 45));
}

/**
 * Segments freehand strokes into character clusters using 2D connected components
 * with polyline distance verification for overlapping bounding boxes.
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
  const isFlatBar = (b) => b.height <= scale * 0.35 && b.width >= scale * 0.25;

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

      // A dot only joins a flat horizontal bar (like `÷`), never a tall digit (decimal point stays alone).
      if (dotA !== dotB) {
        const other = dotA ? b : a;
        const dot = dotA ? a : b;
        if (!isFlatBar(other)) continue;
        const dotPad = Math.max(4, scale * 0.08);
        const dotInsideBarX = dot.centerX >= other.minX - dotPad && dot.centerX <= other.maxX + dotPad;
        if (!dotInsideBarX) continue;
      }

      // Barely-overlapping boxes are neighbouring characters (slanted handwriting),
      // not parts of one character.
      if (!dotA && !dotB && xOverlap > 0 && xOverlap < minW * MIN_X_OVERLAP_RATIO) continue;

      // When two non-dot, non-flat strokes overlap in bounding boxes, require their
      // actual ink polylines to touch or come close (prevents merging `/`+`2` or `(`+`3`).
      const touchThreshold = Math.max(8, scale * 0.16);
      if (!dotA && !dotB && !isFlatBar(a) && !isFlatBar(b) && gy <= maxGapY) {
        if (strokesTouchOrClose(a.stroke.points, b.stroke.points, touchThreshold)) {
          union(i, j);
        }
        continue;
      }

      // Standard 2D proximity for remaining cases (e.g. `+` bar + stem, `÷` dot + bar)
      if (gy <= maxGapY) {
        // For flat bar + tall stem (`+`, `4`, `7`), ensure ink comes reasonably close
        if (!dotA && !dotB && (isFlatBar(a) !== isFlatBar(b))) {
          if (strokesTouchOrClose(a.stroke.points, b.stroke.points, Math.max(10, scale * 0.22))) {
            union(i, j);
          }
        } else {
          union(i, j);
        }
        continue;
      }

      // Special case for stacked symbols (`=` and `÷`):
      const bar = a.width >= b.width ? a : b;
      const other = a.width >= b.width ? b : a;
      const xPad = Math.max(6, scale * 0.12);
      const centerInsideBar = other.centerX >= bar.minX - xPad && other.centerX <= bar.maxX + xPad;

      const isFlatOrDotA = a.height <= scale * 0.35;
      const isFlatOrDotB = b.height <= scale * 0.35;

      if (
        isFlatOrDotA &&
        isFlatOrDotB &&
        (centerInsideBar || (xOverlap >= minW * 0.3 && Math.abs(a.centerX - b.centerX) <= maxW * 0.55)) &&
        gy <= Math.max(scale * 1.2, maxW * 0.75)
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
 * Groups character clusters into horizontal lines, assigns each line its own
 * local character scale, and splits side-by-side equations on wide gaps.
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

    if (Math.abs(cCenterY - lineCenterY) <= Math.max(20, avgScale * 0.9)) {
      currentLine.push(c);
    } else {
      lines.push(currentLine);
      currentLine = [c];
    }
  }
  if (currentLine.length > 0) lines.push(currentLine);

  const equations = [];
  for (const line of lines) {
    line.sort((a, b) => a.bounds.minX - b.bounds.minX);

    // Local line scale from non-flat clusters on this line
    const tallHeights = line
      .filter((c) => c.bounds.height >= 16 && c.bounds.height >= c.bounds.width * 0.4)
      .map((c) => c.bounds.height);
    const lineScale =
      tallHeights.length > 0
        ? Math.max(28, median(tallHeights, 45))
        : median(line.map((c) => Math.max(c.bounds.height, c.bounds.width, c.scale || 40)), 45);

    for (const c of line) {
      c.scale = lineScale;
    }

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
