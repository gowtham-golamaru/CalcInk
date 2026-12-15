/**
 * Classifies a cluster of strokes into an operator (+, -, *, /, =, .)
 * using scale-invariant geometric heuristics.
 * Returns null if the cluster does not confidently match an operator (e.g. digits).
 */

function getStrokeBounds(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const w = maxX - minX;
  const h = maxY - minY;
  return {
    minX,
    minY,
    maxX,
    maxY,
    w,
    h,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
  };
}

/**
 * Checks if a stroke's points lie close to a straight line segment
 * between its start and end points. Rejects loops and doubled-back strokes.
 */
function isStraightLine(points, maxDeviationRatio = 0.22) {
  if (!points || points.length < 2) return true;

  const b = getStrokeBounds(points);
  const extent = Math.max(b.w, b.h);
  if (extent < 4) return true; // tiny stroke / dot

  const start = points[0];
  const end = points[points.length - 1];
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const chordLen = Math.hypot(dx, dy);
  if (chordLen < extent * 0.6) return false; // loop or doubled-back stroke

  let maxDist = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    const dist = Math.abs(dy * p.x - dx * p.y + end.x * start.y - end.y * start.x) / chordLen;
    if (dist > maxDist) maxDist = dist;
  }

  return maxDist / chordLen <= maxDeviationRatio;
}

/**
 * Checks whether two strokes overlap and their bounding-box centers are close.
 */
function crossesNearCenter(s1, s2) {
  const b1 = getStrokeBounds(s1.points);
  const b2 = getStrokeBounds(s2.points);

  const overlapX = Math.min(b1.maxX, b2.maxX) - Math.max(b1.minX, b2.minX);
  const overlapY = Math.min(b1.maxY, b2.maxY) - Math.max(b1.minY, b2.minY);
  if (overlapX < -4 || overlapY < -4) return false;

  // Centers should be reasonably close relative to each stroke's span
  const dx = Math.abs(b1.cx - b2.cx);
  const dy = Math.abs(b1.cy - b2.cy);
  const maxSpanX = Math.max(b1.w, b2.w, 10);
  const maxSpanY = Math.max(b1.h, b2.h, 10);

  return dx <= maxSpanX * 0.35 && dy <= maxSpanY * 0.35;
}

export function classifyOperator(cluster) {
  const { strokes, bounds, scale: clusterScale } = cluster;
  const numStrokes = strokes.length;
  const { width, height } = bounds;
  const scale = clusterScale || Math.max(width, height, 30);

  // 1. Single-stroke operators: `.`, `-` and `/`
  if (numStrokes === 1) {
    const pts = strokes[0].points;

    // Tiny dot (.) relative to character scale
    if (width <= scale * 0.24 && height <= scale * 0.24 && Math.max(width, height) <= 22) {
      return '.';
    }

    // Minus (-): straight, wide horizontal bar (allows slight tilt)
    if (width > Math.max(height * 1.85, scale * 0.28) && height <= scale * 0.38 && isStraightLine(pts)) {
      return '-';
    }

    // Slash (/): straight diagonal leaning right (either drawing direction).
    if (
      isStraightLine(pts) &&
      height >= scale * 0.4 &&
      width >= Math.max(height * 0.3, scale * 0.22) &&
      width <= height * 1.2
    ) {
      const a = pts[0];
      const z = pts[pts.length - 1];
      if ((z.x - a.x) * (z.y - a.y) < 0) return '/';
    }

    // Parentheses `(` and `)`: tall curved open arc (width floor guards against wobbly `1`s)
    if (
      pts.length >= 5 &&
      height >= scale * 0.65 &&
      width >= scale * 0.16 &&
      height > width * 1.7 &&
      !isStraightLine(pts, 0.14)
    ) {
      const start = pts[0];
      const end = pts[pts.length - 1];
      const verticalSpan = Math.abs(end.y - start.y);
      const horizontalEndDrift = Math.abs(end.x - start.x);
      if (verticalSpan >= height * 0.7 && horizontalEndDrift <= width * 0.65) {
        const yLow = bounds.minY + height * 0.35;
        const yHigh = bounds.minY + height * 0.65;
        const midPts = pts.filter((p) => p.y >= yLow && p.y <= yHigh);
        const refPts = midPts.length > 0 ? midPts : [pts[Math.floor(pts.length / 2)]];
        const avgMidX = refPts.reduce((acc, p) => acc + p.x, 0) / refPts.length;
        const chordMidX = (start.x + end.x) / 2;
        if (avgMidX < chordMidX - width * 0.22) return '(';
        if (avgMidX > chordMidX + width * 0.22) return ')';
      }
    }

    return null;
  }

  // 2. Two-stroke operators: `=`, `+`, `*`
  if (numStrokes === 2) {
    const s1 = strokes[0];
    const s2 = strokes[1];
    const b1 = getStrokeBounds(s1.points);
    const b2 = getStrokeBounds(s2.points);

    const straight1 = isStraightLine(s1.points, 0.24);
    const straight2 = isStraightLine(s2.points, 0.24);
    if (!straight1 || !straight2) {
      // Curved 2-stroke digits (e.g. 5, 2, 3, 8) -> let MNIST classify
      return null;
    }

    const isHoriz1 = b1.w > Math.max(b1.h * 1.6, scale * 0.25);
    const isHoriz2 = b2.w > Math.max(b2.h * 1.6, scale * 0.25);
    const isVert1 = b1.h > Math.max(b1.w * 1.6, scale * 0.25);
    const isVert2 = b2.h > Math.max(b2.w * 1.6, scale * 0.25);

    // Equals (=): two horizontal strokes stacked vertically with X-overlap
    if (isHoriz1 && isHoriz2) {
      const yOverlap = Math.max(0, Math.min(b1.maxY, b2.maxY) - Math.max(b1.minY, b2.minY));
      const xOverlap = Math.max(0, Math.min(b1.maxX, b2.maxX) - Math.max(b1.minX, b2.minX));
      const minW = Math.max(1, Math.min(b1.w, b2.w));
      const gap = Math.abs(b1.cy - b2.cy);
      // Gap limit mirrors the segmenter's stacked-symbol merge rule
      const maxGap = Math.max(Math.max(b1.w, b2.w) * 0.85, scale * 1.25);
      if (
        yOverlap <= Math.max(b1.h, b2.h) * 0.35 &&
        xOverlap >= minW * 0.35 &&
        gap <= maxGap
      ) {
        return '=';
      }
      return null;
    }

    // Plus (+): one horizontal, one vertical, crossing near their centers
    if ((isHoriz1 && isVert2) || (isVert1 && isHoriz2)) {
      if (crossesNearCenter(s1, s2)) {
        return '+';
      }
      // Otherwise likely a 2-stroke `7` or `4` -> let MNIST classify
      return null;
    }

    // Multiply (×): two straight angled strokes with opposite slopes crossing near center
    const p1a = s1.points[0];
    const p1b = s1.points[s1.points.length - 1];
    const p2a = s2.points[0];
    const p2b = s2.points[s2.points.length - 1];
    const minDiagSpan = scale * 0.14;
    const isAngled1 = Math.abs(p1b.x - p1a.x) >= minDiagSpan && Math.abs(p1b.y - p1a.y) >= minDiagSpan;
    const isAngled2 = Math.abs(p2b.x - p2a.x) >= minDiagSpan && Math.abs(p2b.y - p2a.y) >= minDiagSpan;
    if (isAngled1 && isAngled2 && crossesNearCenter(s1, s2)) {
      const slope1 = (p1b.y - p1a.y) / (p1b.x - p1a.x);
      const slope2 = (p2b.y - p2a.y) / (p2b.x - p2a.x);
      if (slope1 * slope2 < 0) {
        return '*';
      }
    }

    return null;
  }

  // 3. Three-stroke operator: `÷` (one horizontal bar + one dot above + one dot below)
  if (numStrokes === 3) {
    let bar = null;
    const dots = [];

    for (const s of strokes) {
      const b = getStrokeBounds(s.points);
      if (!bar && b.w > Math.max(b.h * 1.6, scale * 0.25) && isStraightLine(s.points, 0.24)) {
        bar = b;
      } else if (b.w <= scale * 0.28 && b.h <= scale * 0.28) {
        dots.push(b);
      } else {
        return null;
      }
    }

    if (bar && dots.length === 2) {
      const [top, bottom] = dots[0].cy < dots[1].cy ? dots : [dots[1], dots[0]];
      const centered = (d) => Math.abs(d.cx - bar.cx) <= bar.w * 0.4;
      if (top.cy < bar.cy && bottom.cy > bar.cy && centered(top) && centered(bottom)) {
        return '/';
      }
    }

    return null;
  }

  return null;
}