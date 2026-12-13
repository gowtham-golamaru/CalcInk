import * as ort from 'onnxruntime-web';
import { segmentStrokes, groupClustersIntoLines } from './utils/strokeSegmenter';
import { classifyOperator } from './utils/operatorClassifier';

ort.env.wasm.wasmPaths = '/';
ort.env.wasm.numThreads = 1;

// --- Tunables -------------------------------------------------------------
// mnist-8.onnx from the ONNX model zoo most likely expects plain 0-1 pixels.
// If digits come out worse, flip this to true to use the PyTorch-style
// (x - 0.1307) / 0.3081 normalization instead.
const USE_TORCH_NORMALIZATION = false;

// Digits below this softmax confidence are dropped instead of guessed.
const MIN_DIGIT_CONFIDENCE = 0.5;
// --------------------------------------------------------------------------

let session = null;
let initPromise = null;

async function doInit() {
  if (session) return;
  self.postMessage({ type: 'progress', data: { progress: 10, status: 'loading' } });

  try {
    session = await ort.InferenceSession.create('/models/mnist-8.onnx', {
      executionProviders: ['wasm'],
    });
    self.postMessage({ type: 'ready' });
  } catch (err) {
    console.error('Failed to load ONNX model:', err);
    initPromise = null; // allow a retry on the next load/predict
    self.postMessage({
      type: 'progress',
      data: { progress: -1, status: 'error', message: err.message },
    });
  }
}

// Cache the promise so concurrent load/predict messages share one init
function initModel() {
  return (initPromise ??= doInit());
}

/**
 * Renders a character cluster to a 28x28 Float32Array centered by
 * pixel center-of-mass (matching standard MNIST normalization).
 */
function renderToMnistTensor(cluster) {
  const { strokes, bounds } = cluster;

  const canvas = new OffscreenCanvas(28, 28);
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = 'black';
  ctx.fillRect(0, 0, 28, 28);

  ctx.strokeStyle = 'white';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.2;

  const targetSize = 20;
  const w = bounds.width;
  const h = bounds.height;
  const scale = Math.min(targetSize / (w || 1), targetSize / (h || 1));

  const cx = bounds.minX + w / 2;
  const cy = bounds.minY + h / 2;

  for (const s of strokes) {
    if (!s.points || s.points.length === 0) continue;
    ctx.beginPath();
    if (s.points.length === 1) {
      const px = (s.points[0].x - cx) * scale + 14;
      const py = (s.points[0].y - cy) * scale + 14;
      ctx.arc(px, py, 1.1, 0, Math.PI * 2);
      ctx.fillStyle = 'white';
      ctx.fill();
      continue;
    }
    ctx.moveTo((s.points[0].x - cx) * scale + 14, (s.points[0].y - cy) * scale + 14);
    for (let i = 1; i < s.points.length; i++) {
      ctx.lineTo((s.points[i].x - cx) * scale + 14, (s.points[i].y - cy) * scale + 14);
    }
    ctx.stroke();
  }

  // Compute center of mass and shift to (14, 14)
  const raw = ctx.getImageData(0, 0, 28, 28).data;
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
      const shiftedCanvas = new OffscreenCanvas(28, 28);
      const sCtx = shiftedCanvas.getContext('2d');
      sCtx.fillStyle = 'black';
      sCtx.fillRect(0, 0, 28, 28);
      sCtx.drawImage(canvas, shiftX, shiftY);
      imageData = sCtx.getImageData(0, 0, 28, 28).data;
    }
  }

  const float32Data = new Float32Array(28 * 28);
  for (let i = 0; i < 28 * 28; i++) {
    const pixel = imageData[i * 4] / 255.0;
    float32Data[i] = USE_TORCH_NORMALIZATION ? (pixel - 0.1307) / 0.3081 : pixel;
  }

  return float32Data;
}

/**
 * Runs MNIST on a cluster. Returns the digit as a string, or null if the
 * model's softmax confidence is below MIN_DIGIT_CONFIDENCE.
 */
async function classifyDigit(cluster) {
  const tensorData = renderToMnistTensor(cluster);
  const tensor = new ort.Tensor('float32', tensorData, [1, 1, 28, 28]);
  const results = await session.run({ [session.inputNames[0]]: tensor });
  const outputData = results[session.outputNames[0]].data;

  let maxIndex = 0;
  let maxVal = outputData[0];
  for (let i = 1; i < outputData.length; i++) {
    if (outputData[i] > maxVal) {
      maxVal = outputData[i];
      maxIndex = i;
    }
  }

  // mnist-8 outputs raw scores, so apply softmax. exp(max - max) = 1,
  // so the top class's probability is 1 / sum.
  let sum = 0;
  for (let i = 0; i < outputData.length; i++) {
    sum += Math.exp(outputData[i] - maxVal);
  }
  const confidence = 1 / sum;

  return confidence >= MIN_DIGIT_CONFIDENCE ? maxIndex.toString() : null;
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

  if (e.data.type === 'predict') {
    const { strokes, id } = e.data;

    await initModel();

    try {
      // 1. 2D character clustering
      const clusters = segmentStrokes(strokes);

      // 2. Group into lines and split side-by-side equations
      const rawGroups = groupClustersIntoLines(clusters);

      // 3. Classify each cluster and split if `=` appears mid-group
      const equations = [];

      for (const group of rawGroups) {
        let currentStr = '';
        let currentClusters = [];

        for (const cluster of group) {
          let symbol = classifyOperator(cluster);

          if (!symbol && session) {
            symbol = await classifyDigit(cluster);
          }

          if (!symbol) continue;

          currentStr += symbol;
          currentClusters.push(cluster);

          // If `=` ends an equation, finalize it so any subsequent expression starts fresh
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

      self.postMessage({ type: 'result', id, equations });
    } catch (err) {
      console.error('ML Worker Error:', err);
      self.postMessage({ type: 'result', id, equations: [] });
    }
  }
});