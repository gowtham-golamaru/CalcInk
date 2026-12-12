import * as ort from 'onnxruntime-web';
import { segmentStrokes } from './utils/strokeSegmenter';
import { classifyOperator } from './utils/operatorClassifier';

ort.env.wasm.wasmPaths = '/';
ort.env.wasm.numThreads = 1;

let session = null;

// Initialize ONNX model
async function initModel() {
  if (session) return;
  self.postMessage({ type: 'progress', data: { progress: 10, status: 'loading' } });
  
  try {
    // mnist-8.onnx is loaded from the public folder
    session = await ort.InferenceSession.create('/models/mnist-8.onnx', {
      executionProviders: ['wasm']
    });
    self.postMessage({ type: 'ready' });
  } catch (err) {
    console.error("Failed to load ONNX model:", err);
    self.postMessage({ type: 'progress', data: { progress: -1, status: 'error', message: err.message } });
  }
}

// Convert a cluster of strokes to a 28x28 Float32Array for MNIST
function renderToMnistTensor(cluster) {
  const { strokes, bounds } = cluster;
  
  // Create an offscreen canvas
  const canvas = new OffscreenCanvas(28, 28);
  const ctx = canvas.getContext('2d');
  
  // Fill black (MNIST background is black, digits are white)
  ctx.fillStyle = 'black';
  ctx.fillRect(0, 0, 28, 28);
  
  ctx.strokeStyle = 'white';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  
  // Find scaling to fit the digit into a 20x20 box centered in 28x28
  const pad = 4;
  const targetSize = 20;
  
  const w = bounds.width;
  const h = bounds.height;
  const scale = Math.min(targetSize / (w || 1), targetSize / (h || 1));
  
  const cx = bounds.minX + w / 2;
  const cy = bounds.minY + h / 2;
  
  // Draw strokes with a fixed width suitable for 28x28
  ctx.lineWidth = 2.0; 
  
  strokes.forEach(s => {
    if (!s.points || s.points.length === 0) return;
    ctx.beginPath();
    const startX = (s.points[0].x - cx) * scale + 14;
    const startY = (s.points[0].y - cy) * scale + 14;
    ctx.moveTo(startX, startY);
    
    for (let i = 1; i < s.points.length; i++) {
      const px = (s.points[i].x - cx) * scale + 14;
      const py = (s.points[i].y - cy) * scale + 14;
      ctx.lineTo(px, py);
    }
    ctx.stroke();
  });
  
  const imageData = ctx.getImageData(0, 0, 28, 28).data;
  const float32Data = new Float32Array(28 * 28);
  
  for (let i = 0; i < 28 * 28; i++) {
    // Standard MNIST normalization
    const pixel = imageData[i * 4] / 255.0;
    float32Data[i] = (pixel - 0.1307) / 0.3081;
  }
  
  return float32Data;
}

self.addEventListener('message', async (e) => {
  if (e.data.type === 'predict') {
    const { strokes, id } = e.data;
    
    if (!session) {
      await initModel();
    }
    
    try {
      // 1. Segment strokes into characters (clusters)
      const clusters = segmentStrokes(strokes);
      
      // 2. Group clusters into lines based on Y-bounds
      clusters.sort((a, b) => a.bounds.minY - b.bounds.minY);
      const lines = [];
      let currentLine = [];
      
      for (const c of clusters) {
        if (currentLine.length === 0) {
          currentLine.push(c);
          continue;
        }
        
        // Calculate average Y-center of the current line
        let sumCenterY = 0;
        let sumHeight = 0;
        currentLine.forEach(cl => {
          sumCenterY += (cl.bounds.minY + cl.bounds.maxY) / 2;
          sumHeight += cl.bounds.height;
        });
        const lineCenterY = sumCenterY / currentLine.length;
        const avgHeight = sumHeight / currentLine.length;
        
        const cCenterY = (c.bounds.minY + c.bounds.maxY) / 2;
        
        // If it's within roughly 1.5x the height, it's on the same line
        if (Math.abs(cCenterY - lineCenterY) < Math.max(20, avgHeight * 1.5)) {
          currentLine.push(c);
        } else {
          lines.push(currentLine);
          currentLine = [c];
        }
      }
      if (currentLine.length > 0) lines.push(currentLine);
      
      // 3. Sort each line by X-bounds (left to right)
      lines.forEach(line => line.sort((a, b) => a.bounds.minX - b.bounds.minX));
      
      // 4. Classify characters for each line
      const equations = [];
      for (const line of lines) {
        let equation = '';
        for (const cluster of line) {
          // Try heuristics first for operators
          const operator = classifyOperator(cluster);
          if (operator) {
            equation += operator;
            continue;
          }
          
          // Use MNIST ONNX for digit
          if (session) {
            const tensorData = renderToMnistTensor(cluster);
            const tensor = new ort.Tensor('float32', tensorData, [1, 1, 28, 28]);
            
            const results = await session.run({ [session.inputNames[0]]: tensor });
            const outputData = results[session.outputNames[0]].data;
            
            let maxIndex = 0, maxVal = outputData[0];
            for (let i = 1; i < outputData.length; i++) {
              if (outputData[i] > maxVal) { maxVal = outputData[i]; maxIndex = i; }
            }
            equation += maxIndex.toString();
          }
        }
        if (equation) equations.push({
          equation,
          // Calculate bounds of the line for UI placement
          bounds: {
            minX: Math.min(...line.map(c => c.bounds.minX)),
            maxX: Math.max(...line.map(c => c.bounds.maxX)),
            minY: Math.min(...line.map(c => c.bounds.minY)),
            maxY: Math.max(...line.map(c => c.bounds.maxY))
          }
        });
      }
      
      self.postMessage({ type: 'result', id, equations });
      
    } catch (err) {
      console.error("ML Worker Error:", err);
      self.postMessage({ type: 'result', id, equation: '' });
    }
  }
});
