import { describe, it, expect } from 'vitest';
import { solveMath, solveMathWithSteps } from '../src/utils/mathSolver.js';
import { segmentStrokes, groupClustersIntoLines, estimateCharacterScale } from '../src/utils/strokeSegmenter.js';
import { classifyOperator } from '../src/utils/operatorClassifier.js';
import {
  reconcileSolvedMemory,
  evictInvalidatedMemory,
  applyManualCorrection,
  computeRunningTotal,
} from '../src/utils/equationMemory.js';

// Seeded PRNG (mulberry32) for deterministic stroke jitter
function createRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeLine(x1, y1, x2, y2, steps = 10, jitter = 0.8, seed = 1, id = 1) {
  const rng = createRng(seed);
  const points = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    points.push({
      x: x1 + (x2 - x1) * t + (rng() - 0.5) * jitter,
      y: y1 + (y2 - y1) * t + (rng() - 0.5) * jitter,
    });
  }
  return { id, type: 'freehand', tool: 'pen', points };
}

function makeDot(x, y, radius = 0, id = 1) {
  if (radius === 0) return { id, type: 'freehand', tool: 'pen', points: [{ x, y }] };
  return {
    id,
    type: 'freehand',
    tool: 'pen',
    points: [
      { x: x - radius, y },
      { x, y: y - radius },
      { x: x + radius, y },
      { x, y: y + radius },
    ],
  };
}

function makeArc(cx, cy, rx, ry, startAngle, endAngle, steps = 14, id = 1) {
  const points = [];
  for (let i = 0; i <= steps; i++) {
    const a = startAngle + ((endAngle - startAngle) * i) / steps;
    points.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
  }
  return { id, type: 'freehand', tool: 'pen', points };
}

function makeCluster(strokes, scale = 50) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of strokes) {
    for (const p of s.points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  return {
    strokes,
    bounds: { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY },
    scale,
  };
}

describe('mathSolver', () => {
  it('evaluates BODMAS, parentheses, decimals, and division by zero', () => {
    expect(solveMath('2+3*4=')).toEqual({ equation: '2+3*4', answer: 14 });
    expect(solveMath('(2+3)*4=')).toEqual({ equation: '(2+3)*4', answer: 20 });
    expect(solveMath('10/4=')).toEqual({ equation: '10/4', answer: 2.5 });
    expect(solveMath('5/0=')).toEqual({ equation: '5/0', answer: 'Undefined' });
    expect(solveMath('2+')).toBeNull();
    expect(solveMathWithSteps('2+3*4=')).toEqual({
      equation: '2+3*4',
      answer: 14,
      steps: ['3 * 4 = 12', '2 + 12 = 14'],
    });
  });
});

describe('operatorClassifier', () => {
  it('classifies +, -, *, /, =, ., (, )', () => {
    expect(classifyOperator(makeCluster([makeLine(0, 25, 50, 25), makeLine(25, 0, 25, 50)]))).toBe('+');
    expect(classifyOperator(makeCluster([makeLine(0, 25, 45, 25)]))).toBe('-');
    expect(classifyOperator(makeCluster([makeLine(0, 0, 40, 40), makeLine(40, 0, 0, 40)]))).toBe('*');
    expect(classifyOperator(makeCluster([makeLine(0, 50, 35, 0)]))).toBe('/');
    expect(classifyOperator(makeCluster([makeLine(0, 12, 45, 12), makeLine(0, 32, 45, 32)]))).toBe('=');
    expect(classifyOperator(makeCluster([makeDot(10, 10, 0)]))).toBe('.');
    expect(classifyOperator(makeCluster([makeArc(30, 30, 16, 28, -Math.PI * 0.65, -Math.PI * 1.35)]))).toBe('(');
    expect(classifyOperator(makeCluster([makeArc(30, 30, 16, 28, -Math.PI * 0.35, Math.PI * 0.35)]))).toBe(')');
    // Slightly tilted `-` and slightly tall `x` still classify cleanly
    expect(classifyOperator(makeCluster([makeLine(0, 20, 45, 36)]))).toBe('-');
    expect(classifyOperator(makeCluster([makeLine(0, 0, 22, 42), makeLine(22, 0, 0, 42)]))).toBe('*');

    // Narrow wobbly `1` must stay null (not misclassified as `(`)
    const wobblyOne = {
      id: 3,
      type: 'freehand',
      tool: 'pen',
      points: [
        { x: 20, y: 0 },
        { x: 18, y: 15 },
        { x: 16, y: 30 },
        { x: 18, y: 45 },
        { x: 20, y: 60 },
      ],
    };
    expect(classifyOperator(makeCluster([wobblyOne]))).toBeNull();
  });

  it('returns null for digit-like shapes (1, 7, 4, 5) so MNIST classifies them', () => {
    // 1: vertical stroke
    expect(classifyOperator(makeCluster([makeLine(20, 0, 20, 55)]))).toBeNull();
    // 7: top bar + vertical/diagonal stem meeting at top-right
    expect(classifyOperator(makeCluster([makeLine(0, 0, 40, 0), makeLine(40, 0, 32, 55)]))).toBeNull();
    // 4: bent L-stroke + vertical stem
    const fourBent = {
      id: 1,
      type: 'freehand',
      tool: 'pen',
      points: [{ x: 0, y: 0 }, { x: 0, y: 30 }, { x: 40, y: 30 }],
    };
    expect(classifyOperator(makeCluster([fourBent, makeLine(30, 0, 30, 55)]))).toBeNull();
    // 5: top bar + curved lower hook
    const fiveHook = {
      id: 2,
      type: 'freehand',
      tool: 'pen',
      points: [
        { x: 5, y: 0 },
        { x: 5, y: 24 },
        { x: 35, y: 28 },
        { x: 35, y: 48 },
        { x: 5, y: 52 },
      ],
    };
    expect(classifyOperator(makeCluster([makeLine(5, 0, 38, 0), fiveHook]))).toBeNull();
  });
});

describe('strokeSegmenter', () => {
  it('merges +, =, and ÷ (including zero-width single-tap dots)', () => {
    const plusClusters = segmentStrokes([makeLine(10, 35, 60, 35, 10, 0, 1, 1), makeLine(35, 10, 35, 60, 10, 0, 2, 2)]);
    expect(plusClusters).toHaveLength(1);

    const eqClusters = segmentStrokes([
      makeLine(10, 20, 120, 22, 10, 0, 1, 1),
      makeLine(12, 70, 122, 72, 10, 0, 2, 2),
      makeLine(200, 10, 200, 80, 10, 0, 3, 3),
    ]);
    expect(eqClusters).toHaveLength(2);
    expect(eqClusters.some((c) => c.strokes.length === 2)).toBe(true);

    // ÷ with 0-width single-tap dots
    const divClusters = segmentStrokes([
      makeLine(100, 50, 160, 50, 10, 0, 1, 1),
      makeDot(130, 28, 0, 2),
      makeDot(130, 72, 0, 3),
      makeLine(20, 20, 20, 80, 10, 0, 4, 4),
    ]);
    expect(divClusters).toHaveLength(2);
    const divCluster = divClusters.find((c) => c.strokes.length === 3);
    expect(divCluster).toBeDefined();
    expect(classifyOperator(divCluster)).toBe('/');
  });

  it('keeps slanted 12 as two clusters and decimal point alone', () => {
    const slanted1 = makeLine(15, 0, 5, 60, 10, 0, 1, 1);
    const slanted2 = makeLine(14, 0, 44, 60, 10, 0, 2, 2);
    expect(segmentStrokes([slanted1, slanted2])).toHaveLength(2);

    const digit = makeLine(10, 10, 10, 70, 10, 0, 1, 1);
    const decimal = makeDot(22, 68, 0, 2);
    const clusters = segmentStrokes([digit, decimal]);
    expect(clusters).toHaveLength(2);
  });

  it('ignores flat operator strokes when estimating character scale', () => {
    const scale = estimateCharacterScale([
      { height: 2, width: 50 },
      { height: 3, width: 50 },
      { height: 2, width: 50 },
      { height: 60, width: 30 },
    ]);
    expect(scale).toBeGreaterThanOrEqual(50);
  });

  it('separates multi-line and side-by-side equations', () => {
    const line1 = makeLine(20, 20, 20, 70, 10, 0, 1, 1);
    const line2 = makeLine(20, 150, 20, 200, 10, 0, 2, 2);
    expect(groupClustersIntoLines(segmentStrokes([line1, line2]))).toHaveLength(2);

    const leftEq = makeLine(10, 50, 10, 100, 10, 0, 1, 1);
    const rightEq = makeLine(300, 50, 300, 100, 10, 0, 2, 2);
    expect(groupClustersIntoLines(segmentStrokes([leftEq, rightEq]))).toHaveLength(2);
  });
});

describe('equationMemory', () => {
  it('keeps unchanged lines, replaces edited lines, and drops answer when = is erased', () => {
    const eq1 = {
      equation: '1+2=',
      bounds: { minX: 0, maxX: 100, minY: 0, maxY: 50 },
      strokeIds: [1, 2, 3],
    };
    const r1 = reconcileSolvedMemory([], [eq1]);
    expect(r1.nextMemory).toHaveLength(1);
    expect(r1.nextMemory[0].summary).toBe('1+2 = 3');

    // Edit eq1 to 1+5= -> replaces old answer
    const eq1Edited = {
      equation: '1+5=',
      bounds: { minX: 0, maxX: 100, minY: 0, maxY: 50 },
      strokeIds: [1, 2, 3],
    };
    const r2 = reconcileSolvedMemory(r1.nextMemory, [eq1Edited]);
    expect(r2.nextMemory).toHaveLength(1);
    expect(r2.nextMemory[0].summary).toBe('1+5 = 6');

    // Erase '=' (stroke 3 removed) -> answer disappears
    const remainingStrokes = [makeLine(0, 0, 0, 40, 4, 0, 1, 1), makeLine(20, 0, 20, 40, 4, 0, 2, 2)];
    const afterErase = evictInvalidatedMemory(r2.nextMemory, remainingStrokes);
    expect(afterErase).toHaveLength(0);

    // Area-eraser polygon covering interior of stroke 2 (far from lasso perimeter) -> evicts memory
    const areaLasso = {
      id: 99,
      tool: 'area-eraser',
      type: 'freehand',
      points: [{ x: -100, y: -100 }, { x: 200, y: -100 }, { x: 200, y: 200 }, { x: -100, y: 200 }],
    };
    const afterLasso = evictInvalidatedMemory(r2.nextMemory, [...remainingStrokes, areaLasso]);
    expect(afterLasso).toHaveLength(0);
  });

  it('keeps overlapping bounding boxes of non-touching characters separate', () => {
    // Diagonal `/` from (60, 0) to (10, 60) + a small `2` at (45, 35)-(65, 65)
    // Their rectangular bounding boxes overlap, but their ink does not touch.
    const slash = makeLine(60, 0, 10, 60, 10, 0, 1, 1);
    const digitUnderSlash = makeLine(52, 42, 68, 68, 8, 0, 2, 2);
    expect(segmentStrokes([slash, digitUnderSlash])).toHaveLength(2);

    // Parenthesis `(` curving left from (30,0) to (30,70) via x=10, and a digit `3` inside x=26..48
    const openParen = makeArc(32, 35, 22, 35, -Math.PI * 0.5, -Math.PI * 1.5, 12, 3);
    const innerDigit = makeLine(30, 15, 48, 55, 8, 0, 4, 4);
    expect(segmentStrokes([openParen, innerDigit])).toHaveLength(2);

    // Decimal dot tucked under a wide digit's X range stays separate
    const wideTwo = makeLine(10, 10, 55, 60, 10, 0, 5, 5);
    const decimalDot = makeDot(52, 62, 0, 6);
    expect(segmentStrokes([wideTwo, decimalDot])).toHaveLength(2);
  });

  it('preserves manual correction across worker re-runs and computes running total', () => {
    const eq1 = { equation: '1+2=', bounds: { minX: 0, maxX: 80, minY: 0, maxY: 40 }, strokeIds: [1, 2] };
    const eq2 = { equation: '4*5=', bounds: { minX: 0, maxX: 80, minY: 80, maxY: 120 }, strokeIds: [3, 4] };
    const { nextMemory: m1 } = reconcileSolvedMemory([], [eq1, eq2]);

    const corrected = applyManualCorrection(m1, m1[0].id, '1+3');
    expect(corrected[0].summary).toBe('1+3 = 4');
    expect(corrected[0].manualOverride).toBe(true);

    // Worker re-runs on same strokes -> manual correction is preserved
    const { nextMemory: m2 } = reconcileSolvedMemory(corrected, [eq1, eq2]);
    expect(m2[0].summary).toBe('1+3 = 4');

    // Running total sums 4 + 20 = 24
    expect(computeRunningTotal(m2)).toEqual({ count: 2, total: 24 });
  });
});
