import * as ort from 'onnxruntime-web';
import { segmentStrokes, groupClustersIntoLines } from './utils/strokeSegmenter';
import { classifyOperator } from './utils/operatorClassifier';
import { clipErasedStrokes } from './utils/equationMemory';

ort.env.wasm.wasmPaths = '/';
ort.env.wasm.numThreads = 1;
ort.env.wasm.simd = true;

const MNIST_CONFIDENCE_THRESHOLD = 0.45;
const MAX_CLUSTER_CACHE = 256;
let session = null;
let initPromise = null;

// Reusable offscreen canvases and tensor buffer to avoid per-digit allocation
let workCanvas = null;
let workCtx = null;
let shiftCanvas = null;
let shiftCtx = null;
const reusableTensorData = new Float32Array(28 * 28);

// Memoized classification cache keyed by cluster stroke IDs + point counts + scale
const clusterCache = new Map();

function getClusterCacheKey(cluster) {
  const sig = cluster.strokes
    .map((s) => {
      const pts = s.points || [];
      const first = pts[0] ? `${Math.round(pts[0].x)},${Math.round(pts[0].y)}` : '0';
      const last = pts[pts.length - 1]
        ? `${Math.round(pts[pts.length - 1].x)},${Math.round(pts[pts.length - 1].y)}`
        : '0';
      return `${s.id ?? 'x'}:${pts.length}:${first}:${last}`;
    })
    .join(';');
  const b = cluster.bounds;
  return `${sig}|${Math.round(b.minX)},${Math.round(b.minY)},${Math.round(b.width)},${Math.round(b.height)}|${Math.round(cluster.scale || 0)}`;
}

async function initModel() {
  if (session) return session;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    self.postMessage({ type: 'progress', data: { progress: 10, status: 'loading' } });
    try {
      session = await ort.InferenceSession.create('/models/mnist-8.onnx', {
        executionProviders: ['wasm'],
      });
      self.postMessage({ type: 'ready' });
      return session;
    } catch (err) {
      initPromise = null;
      console.error('Failed to load ONNX model:', err);
      self.postMessage({
        type: 'progress',
        data: { progress: -1, status: 'error', message: err.message },
      });
      return null;
    }
  })();

  return initPromise;
}

function softmax(logits) {
  let maxLogit = -Infinity;
  for (let i = 0; i < logits.length; i++) {
    if (logits[i] > maxLogit) maxLogit = logits[i];
  }
  const exps = new Float32Array(logits.length);
  let sum = 0;
  for (let i = 0; i < logits.length; i++) {
    const e = Math.exp(logits[i] - maxLogit);
    exps[i] = e;
    sum += e;
  }
  let bestIdx = 0;
  let bestProb = 0;
  for (let i = 0; i < exps.length; i++) {
    const p = exps[i] / sum;
    if (p > bestProb) {
      bestProb = p;
      bestIdx = i;
    }
  }
  return { bestIdx, bestProb };
}

function ensureCanvases() {
  if (!workCanvas) {
    workCanvas = new OffscreenCanvas(28, 28);
    workCtx = workCanvas.getContext('2d', { willReadFrequently: true });
    shiftCanvas = new OffscreenCanvas(28, 28);
    shiftCtx = shiftCanvas.getContext('2d', { willReadFrequently: true });
  }
}

/**
 * Renders a character cluster to a 28x28 Float32Array centered by
 * pixel center-of-mass (matching standard MNIST normalization).
 */
function renderToMnistTensor(cluster) {
  ensureCanvases();
  const { strokes, bounds } = cluster;

  workCtx.fillStyle = 'black';
  workCtx.fillRect(0, 0, 28, 28);

  workCtx.strokeStyle = 'white';
  workCtx.lineCap = 'round';
  workCtx.lineJoin = 'round';
  workCtx.lineWidth = 2.2;

  const targetSize = 20;
  const w = bounds.width;
  const h = bounds.height;
  const scale = Math.min(targetSize / (w || 1), targetSize / (h || 1));

  const cx = bounds.minX + w / 2;
  const cy = bounds.minY + h / 2;

  for (const s of strokes) {
    if (!s.points || s.points.length === 0) continue;
    workCtx.beginPath();
    if (s.points.length === 1) {
      const px = (s.points[0].x - cx) * scale + 14;
      const py = (s.points[0].y - cy) * scale + 14;
      workCtx.arc(px, py, 1.1, 0, Math.PI * 2);
      workCtx.fillStyle = 'white';
      workCtx.fill();
      continue;
    }
    workCtx.moveTo((s.points[0].x - cx) * scale + 14, (s.points[0].y - cy) * scale + 14);
    for (let i = 1; i < s.points.length; i++) {
      workCtx.lineTo((s.points[i].x - cx) * scale + 14, (s.points[i].y - cy) * scale + 14);
    }
    workCtx.stroke();
  }

  // Compute center of mass and shift to (14, 14)
  const raw = workCtx.getImageData(0, 0, 28, 28).data;
  let totalMass = 0;
  let sumX = 0;
  let sumY = 0;
  for (let y = 0; y < 28; y++) {
    for (let x = 0; x < 28; x++) {
      const val = raw[(y * 28 + x) * 4];
      if (val > 0) {
        totalMass += val;
        sumX += x * val;
        sumY += y * val;
      }
    }
  }

  let imageData = raw;
  if (totalMass > 0) {
    const shiftX = Math.round(14 - sumX / totalMass);
    const shiftY = Math.round(14 - sumY / totalMass);
    if (shiftX !== 0 || shiftY !== 0) {
      shiftCtx.fillStyle = 'black';
      shiftCtx.fillRect(0, 0, 28, 28);
      shiftCtx.drawImage(workCanvas, shiftX, shiftY);
      imageData = shiftCtx.getImageData(0, 0, 28, 28).data;
    }
  }

  for (let i = 0; i < 28 * 28; i++) {
    const pixel = imageData[i * 4] / 255.0;
    reusableTensorData[i] = (pixel - 0.1307) / 0.3081;
  }

  return reusableTensorData;
}

async function classifyDigitWithMnist(cluster) {
  if (!session) {
    return { symbol: '?', kind: 'rejected', confidence: 0 };
  }
  const tensorData = renderToMnistTensor(cluster);
  const tensor = new ort.Tensor('float32', tensorData, [1, 1, 28, 28]);
  const results = await session.run({ [session.inputNames[0]]: tensor });
  const outputData = results[session.outputNames[0]].data;
  const { bestIdx, bestProb } = softmax(outputData);

  return bestProb < MNIST_CONFIDENCE_THRESHOLD
    ? { symbol: '?', kind: 'rejected', confidence: bestProb }
    : { symbol: bestIdx.toString(), kind: 'digit', confidence: bestProb };
}

async function classifyCluster(cluster, useCache = true) {
  const key = useCache ? getClusterCacheKey(cluster) : null;
  if (key && clusterCache.has(key)) {
    return clusterCache.get(key);
  }

  const op = classifyOperator(cluster);
  if (op) {
    const res = { symbol: op, kind: 'operator', confidence: 1.0 };
    if (key) {
      if (clusterCache.size >= MAX_CLUSTER_CACHE) clusterCache.clear();
      clusterCache.set(key, res);
    }
    return res;
  }

  const res = await classifyDigitWithMnist(cluster);
  if (key) {
    if (clusterCache.size >= MAX_CLUSTER_CACHE) clusterCache.clear();
    clusterCache.set(key, res);
  }
  return res;
}

function collectStrokeIds(clusters) {
  const ids = new Set();
  for (const c of clusters) {
    for (const s of c.strokes) {
      if (s.id != null) ids.add(s.id);
    }
  }
  return Array.from(ids);
}

function computeGroupBounds(clusters) {
  return {
    minX: Math.min(...clusters.map((c) => c.bounds.minX)),
    maxX: Math.max(...clusters.map((c) => c.bounds.maxX)),
    minY: Math.min(...clusters.map((c) => c.bounds.minY)),
    maxY: Math.max(...clusters.map((c) => c.bounds.maxY)),
  };
}

self.addEventListener('message', async (e) => {
  if (e.data.type === 'load') {
    await initModel();
    return;
  }

  if (e.data.type === 'evaluate') {
    const { samples = [], id } = e.data;
    if (!session) await initModel();
    const predictions = [];
    for (const sample of samples) {
      const res = await classifyCluster(sample.cluster, false);
      predictions.push({
        label: sample.label,
        predicted: res.symbol,
        kind: res.kind,
        confidence: res.confidence,
      });
    }
    self.postMessage({ type: 'eval_result', id, predictions });
    return;
  }

  if (e.data.type === 'predict') {
    const { strokes, id } = e.data;

    if (!session) {
      await initModel();
    }

    try {
      const t0 = performance.now();
      const validStrokes = clipErasedStrokes(strokes);
      const clusters = segmentStrokes(validStrokes);
      const rawGroups = groupClustersIntoLines(clusters);
      const t1 = performance.now();

      const equations = [];
      const debugClusters = [];

      for (const group of rawGroups) {
        let currentStr = '';
        let currentClusters = [];

        for (const cluster of group) {
          let { symbol, kind, confidence } = await classifyCluster(cluster, true);

          // Syntactic disambiguation: '/' cannot open an expression or follow another operator,
          // so re-evaluate as a digit via MNIST (typically a slanted '1').
          if (symbol === '/' && cluster.strokes.length === 1 && (currentStr === '' || /[+\-*/(]$/.test(currentStr))) {
            const fallback = await classifyDigitWithMnist(cluster);
            if (fallback.kind === 'digit') {
              symbol = fallback.symbol;
              kind = fallback.kind;
              confidence = fallback.confidence;
            }
          }

          debugClusters.push({
            bounds: cluster.bounds,
            symbol,
            kind,
            confidence,
            cluster,
          });

          if (kind === 'rejected') continue;

          currentStr += symbol;
          currentClusters.push(cluster);

          if (symbol === '=' && currentClusters.length > 0) {
            equations.push({
              equation: currentStr,
              bounds: computeGroupBounds(currentClusters),
              strokeIds: collectStrokeIds(currentClusters),
            });
            currentStr = '';
            currentClusters = [];
          }
        }

        if (currentStr && currentClusters.length > 0) {
          equations.push({
            equation: currentStr,
            bounds: computeGroupBounds(currentClusters),
            strokeIds: collectStrokeIds(currentClusters),
          });
        }
      }
      const t2 = performance.now();

      self.postMessage({
        type: 'result',
        id,
        equations,
        debugClusters,
        timing: {
          segmentMs: Number((t1 - t0).toFixed(2)),
          classifyMs: Number((t2 - t1).toFixed(2)),
          totalMs: Number((t2 - t0).toFixed(2)),
        },
      });
    } catch (err) {
      console.error('ML Worker Error:', err);
      self.postMessage({
        type: 'result',
        id,
        equations: [],
        debugClusters: [],
        timing: { segmentMs: 0, classifyMs: 0, totalMs: 0 },
      });
    }
  }
});
