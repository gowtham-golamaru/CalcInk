import { solveMathWithSteps } from './mathSolver.js';

const sameIds = (a, b) => a.length === b.length && a.every((id) => b.includes(id));

/*
 * Reconciles newly recognized equations from the ML worker against cached
 * solved equations: unchanged lines stay locked, edited lines are replaced,
 * and expressions without a trailing `=` remain pending.
 */

export function reconcileSolvedMemory(prevMemory, equations) {
  const solvedNow = [];
  const pendingEquations = [];

  for (const eqData of equations || []) {
    const rawEq = (eqData.equation || '').trim();
    const hasEquals = rawEq.endsWith('=');
    if (!hasEquals) {
      if (rawEq) pendingEquations.push(rawEq);
      continue;
    }

    const solved = solveMathWithSteps(rawEq);
    if (solved) {
      const height = eqData.bounds.maxY - eqData.bounds.minY;
      solvedNow.push({
        id: Date.now() + Math.random(),
        source: eqData.equation,
        summary: `${solved.equation} = ${solved.answer}`,
        numericAnswer: typeof solved.answer === 'number' ? solved.answer : null,
        steps: solved.steps || [],
        text: ` ${solved.answer}`,
        color: '#16a34a',
        fontSize: Math.max(30, height * 0.7),
        x: eqData.bounds.maxX + 10,
        y: (eqData.bounds.minY + eqData.bounds.maxY) / 2,
        strokeIds: eqData.strokeIds || [],
      });
    } else if (rawEq) {
      pendingEquations.push(rawEq);
    }
  }

  const coveredIds = new Set((equations || []).flatMap((eq) => eq.strokeIds || []));
  const reused = new Set();

  const kept = prevMemory.filter((entry) => {
    const ids = entry.strokeIds || [];
    const match = solvedNow.find((n) => n.source === entry.source && sameIds(n.strokeIds, ids));
    if (match) {
      reused.add(match);
      return true;
    }
    return !ids.some((id) => coveredIds.has(id));
  });

  const added = solvedNow.filter((n) => !reused.has(n) && n.strokeIds.length > 0);
  const nextMemory =
    added.length === 0 && kept.length === prevMemory.length ? prevMemory : [...kept, ...added];

  return { nextMemory, pendingEquations };
}

function distToSegSq(p, v, w) {
  const l2 = (w.x - v.x) ** 2 + (w.y - v.y) ** 2;
  if (l2 === 0) return (p.x - v.x) ** 2 + (p.y - v.y) ** 2;
  const t = Math.max(0, Math.min(1, ((p.x - v.x) * (w.x - v.x) + (p.y - v.y) * (w.y - v.y)) / l2));
  return (p.x - (v.x + t * (w.x - v.x))) ** 2 + (p.y - (v.y + t * (w.y - v.y))) ** 2;
}

function isPointInPolygon(p, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x, yi = polygon[i].y;
    const xj = polygon[j].x, yj = polygon[j].y;
    const intersect =
      yi > p.y !== yj > p.y &&
      p.x < ((xj - xi) * (p.y - yi)) / (yj - yi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function getStrokeBoundsWithPad(points, pad = 0) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
}

export function boundsOverlap(a, b) {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

export function isPointErased(p, eraser) {
  const eps = eraser.points || [];
  if (eps.length === 0) return false;

  if (eraser.tool === 'area-eraser') {
    if (eps.length >= 3 && isPointInPolygon(p, eps)) return true;
    const rSq = 12 * 12;
    if (eps.length === 1) return distToSegSq(p, eps[0], eps[0]) < rSq;
    for (let k = 1; k < eps.length; k++) {
      if (distToSegSq(p, eps[k - 1], eps[k]) < rSq) return true;
    }
    return distToSegSq(p, eps[eps.length - 1], eps[0]) < rSq;
  }

  const radius = Math.max(10, (eraser.width || 10) / 2);
  const rSq = radius * radius;
  if (eps.length === 1) return distToSegSq(p, eps[0], eps[0]) < rSq;
  for (let k = 1; k < eps.length; k++) {
    if (distToSegSq(p, eps[k - 1], eps[k]) < rSq) return true;
  }
  return false;
}

/*
 * Evicts any solved equation whose strokes were removed (Undo/Clear)
 * or touched by an eraser stroke drawn AFTER the pen stroke.
 */

export function evictInvalidatedMemory(prevMemory, strokes) {
  if (!strokes || strokes.length === 0) return [];
  if (!prevMemory || prevMemory.length === 0) return prevMemory;

  const activePenStrokes = new Map();
  const eraserEntries = [];
  for (let idx = 0; idx < strokes.length; idx++) {
    const s = strokes[idx];
    if (s.type === 'freehand' && s.tool === 'pen') {
      activePenStrokes.set(s.id, { stroke: s, idx, bounds: getStrokeBoundsWithPad(s.points, 0) });
    } else if (s.tool === 'point-eraser' || s.tool === 'area-eraser') {
      const pad = s.tool === 'area-eraser' ? 12 : Math.max(10, (s.width || 10) / 2);
      eraserEntries.push({ eraser: s, idx, bounds: getStrokeBoundsWithPad(s.points || [], pad) });
    }
  }

  if (activePenStrokes.size === 0) return [];

  const filtered = prevMemory.filter((entry) => {
    if (!entry.strokeIds || entry.strokeIds.length === 0) return false;
    for (const sid of entry.strokeIds) {
      const info = activePenStrokes.get(sid);
      if (!info) return false;
      const laterErasers = eraserEntries.filter(
        (e) => e.idx > info.idx && boundsOverlap(info.bounds, e.bounds)
      );
      if (laterErasers.length > 0) {
        const touchedByEraser = laterErasers.some(({ eraser }) =>
          info.stroke.points.some((p) => isPointErased(p, eraser))
        );
        if (touchedByEraser) return false;
      }
    }
    return true;
  });

  return filtered.length === prevMemory.length ? prevMemory : filtered;
}

/**
 * Chronologically clips pen strokes against any erasers drawn after them.
 * Runs inside the Web Worker so the main Canvas thread does zero geometry work.
 */
export function clipErasedStrokes(strokes) {
  if (!strokes || strokes.length === 0) return [];

  const erasers = [];
  for (let idx = 0; idx < strokes.length; idx++) {
    const e = strokes[idx];
    if (e.tool === 'point-eraser' || e.tool === 'area-eraser') {
      const pad = e.tool === 'area-eraser' ? 12 : Math.max(10, (e.width || 10) / 2);
      erasers.push({ eraser: e, idx, bounds: getStrokeBoundsWithPad(e.points || [], pad) });
    }
  }

  const finalStrokes = [];
  for (let idx = 0; idx < strokes.length; idx++) {
    const s = strokes[idx];
    if (s.type !== 'freehand' || s.tool !== 'pen' || !s.points?.length) continue;

    if (erasers.length === 0) {
      finalStrokes.push({ ...s, points: [...s.points] });
      continue;
    }

    const strokeBounds = getStrokeBoundsWithPad(s.points, 0);
    const laterErasers = erasers.filter(
      (e) => e.idx > idx && boundsOverlap(strokeBounds, e.bounds)
    );

    if (laterErasers.length === 0) {
      finalStrokes.push({ ...s, points: [...s.points] });
      continue;
    }

    let currentSplit = [];
    for (const p of s.points) {
      const erased = laterErasers.some(({ eraser }) => isPointErased(p, eraser));
      if (erased) {
        if (currentSplit.length > 0) {
          finalStrokes.push({ ...s, points: currentSplit });
          currentSplit = [];
        }
      } else {
        currentSplit.push(p);
      }
    }
    if (currentSplit.length > 0) {
      finalStrokes.push({ ...s, points: currentSplit });
    }
  }

  return finalStrokes;
}

/*
 * Applies a user's manual text correction to a cached solved equation while
 * preserving its `source` and `strokeIds` so worker updates keep the fix
 * until those strokes are edited or erased.
 */

export function applyManualCorrection(prevMemory, entryId, rawInput) {
  if (!rawInput || !rawInput.trim()) return null;
  const normalized = rawInput.split('=')[0].trim();
  const solved = solveMathWithSteps(`${normalized}=`);
  if (!solved) return null;

  return prevMemory.map((entry) =>
    entry.id === entryId
      ? {
          ...entry,
          summary: `${solved.equation} = ${solved.answer}`,
          numericAnswer: typeof solved.answer === 'number' ? solved.answer : null,
          steps: solved.steps || [],
          text: ` ${solved.answer}`,
          manualOverride: true,
        }
      : entry
  );
}

//Computes the running sum across all solved equations with numeric answers

export function computeRunningTotal(memory) {
  let count = 0;
  let sum = 0;
  for (const entry of memory || []) {
    if (typeof entry.numericAnswer === 'number' && Number.isFinite(entry.numericAnswer)) {
      sum += entry.numericAnswer;
      count++;
    }
  }
  return { count, total: Math.round(sum * 10000) / 10000 };
}
