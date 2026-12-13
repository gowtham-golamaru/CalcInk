import test from 'node:test';
import assert from 'node:assert/strict';
import { solveMath } from '../src/utils/mathSolver.js';
import { segmentStrokes, groupClustersIntoLines } from '../src/utils/strokeSegmenter.js';
import { classifyOperator } from '../src/utils/operatorClassifier.js';

const stroke = (points) => ({ type: 'freehand', tool: 'pen', points });

test('solveMath evaluates BODMAS, parens, decimals, and division by zero', () => {
  assert.deepEqual(solveMath('2+3*4='), { equation: '2+3*4', answer: 14 });
  assert.deepEqual(solveMath('(2+3)*4='), { equation: '(2+3)*4', answer: 20 });
  assert.deepEqual(solveMath('10/4'), { equation: '10/4', answer: 2.5 });
  assert.deepEqual(solveMath('5/0='), { equation: '5/0', answer: 'Undefined' });
  assert.equal(solveMath('2+'), null);
});

test('segmentStrokes keeps vertically stacked lines separate even with X overlap', () => {
  const line1Digit = stroke([{ x: 20, y: 20 }, { x: 20, y: 70 }]);
  const line2Digit = stroke([{ x: 20, y: 140 }, { x: 20, y: 190 }]);

  const clusters = segmentStrokes([line1Digit, line2Digit]);
  assert.equal(clusters.length, 2);

  const lines = groupClustersIntoLines(clusters);
  assert.equal(lines.length, 2);
});

test('groupClustersIntoLines splits side-by-side equations on wide horizontal gaps', () => {
  const eq1 = stroke([{ x: 10, y: 50 }, { x: 10, y: 100 }]);
  const eq2 = stroke([{ x: 300, y: 50 }, { x: 300, y: 100 }]);

  const clusters = segmentStrokes([eq1, eq2]);
  const groups = groupClustersIntoLines(clusters);
  assert.equal(groups.length, 2);
});

test('classifyOperator recognizes +, -, *, =, ., / and passes 2-stroke 7/4 to MNIST', () => {
  // Plus (+)
  const plusCluster = {
    strokes: [
      stroke([{ x: 0, y: 25 }, { x: 50, y: 25 }]),
      stroke([{ x: 25, y: 0 }, { x: 25, y: 50 }]),
    ],
    bounds: { minX: 0, maxX: 50, minY: 0, maxY: 50, width: 50, height: 50 },
    scale: 50,
  };
  assert.equal(classifyOperator(plusCluster), '+');

  // Multiply (*)
  const mulCluster = {
    strokes: [
      stroke([{ x: 0, y: 0 }, { x: 40, y: 40 }]),
      stroke([{ x: 40, y: 0 }, { x: 0, y: 40 }]),
    ],
    bounds: { minX: 0, maxX: 40, minY: 0, maxY: 40, width: 40, height: 40 },
    scale: 45,
  };
  assert.equal(classifyOperator(mulCluster), '*');

  // Equals (=)
  const eqCluster = {
    strokes: [
      stroke([{ x: 0, y: 10 }, { x: 40, y: 10 }]),
      stroke([{ x: 0, y: 30 }, { x: 40, y: 30 }]),
    ],
    bounds: { minX: 0, maxX: 40, minY: 10, maxY: 30, width: 40, height: 20 },
    scale: 45,
  };
  assert.equal(classifyOperator(eqCluster), '=');

  // Minus (-)
  const minusCluster = {
    strokes: [stroke([{ x: 0, y: 20 }, { x: 40, y: 20 }])],
    bounds: { minX: 0, maxX: 40, minY: 20, maxY: 20, width: 40, height: 0 },
    scale: 45,
  };
  assert.equal(classifyOperator(minusCluster), '-');

  // 2-stroke '7' (top bar + vertical/diagonal meeting at top-right, NOT centered) -> null for MNIST
  const sevenCluster = {
    strokes: [
      stroke([{ x: 0, y: 0 }, { x: 40, y: 0 }]),
      stroke([{ x: 40, y: 0 }, { x: 38, y: 50 }]),
    ],
    bounds: { minX: 0, maxX: 40, minY: 0, maxY: 50, width: 40, height: 50 },
    scale: 50,
  };
  assert.equal(classifyOperator(sevenCluster), null);

  // 2-stroke '4' (bent L-stroke + vertical stem) -> null for MNIST
  const fourCluster = {
    strokes: [
      stroke([{ x: 0, y: 0 }, { x: 0, y: 30 }, { x: 40, y: 30 }]),
      stroke([{ x: 30, y: 0 }, { x: 30, y: 55 }]),
    ],
    bounds: { minX: 0, maxX: 40, minY: 0, maxY: 55, width: 40, height: 55 },
    scale: 55,
  };
  assert.equal(classifyOperator(fourCluster), null);
});

test('segmentStrokes keeps wide-bar equals signs together as one cluster', () => {
  const digit = stroke([{ x: 10, y: 10 }, { x: 10, y: 80 }]);
  const eqTop = stroke([{ x: 100, y: 25 }, { x: 210, y: 28 }]);
  const eqBot = stroke([{ x: 105, y: 75 }, { x: 215, y: 72 }]);

  const clusters = segmentStrokes([digit, eqTop, eqBot]);
  assert.equal(clusters.length, 2);
  const eqCluster = clusters.find((c) => c.strokes.length === 2);
  assert.ok(eqCluster);
  assert.equal(classifyOperator(eqCluster), '=');
});

