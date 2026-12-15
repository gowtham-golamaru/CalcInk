# CalcInk

CalcInk is an offline-first, client-side web application for handwritten mathematical expression recognition and evaluation. It supports multi-line and side-by-side equations, solving each expression automatically once a trailing `=` is written.

---

## Key Capabilities

- **100% Client-Side Inference:** Runs entirely in the browser inside a dedicated Web Worker using `onnxruntime-web` (WebAssembly) and `mnist-8.onnx` (~26 KB), with zero backend API calls.
- **Offline-First PWA:** Pre-caches the application shell, ONNX model, and WASM binaries via a Service Worker (`public/sw.js`) so the app continues to load and run offline.
- **Multi-Line & Multi-Equation Segmentation:** Uses iterative Union-Find 2D connected components with polyline proximity checks to separate overlapping bounding boxes, group lines, and split side-by-side equations.
- **Hybrid Operator + Digit Pipeline:** Scale-invariant geometric rules classify `+`, `-`, `*`, `/`, `=`, `.`, `(`, and `)`, while remaining character clusters are normalized by center-of-mass onto a 28x28 tensor for MNIST inference.
- **Incremental Equation Memory:** Caches solved equations by `strokeIds` and recognized source string, evicting or replacing stale answers on undo, point/area-polygon erasures, or line edits.
- **AST Math Parser & Trace:** Evaluates arithmetic expressions with a recursive-descent AST parser (supporting operator precedence, parentheses, unary signs, and division-by-zero handling without `eval()`), producing step-by-step evaluation traces.
- **Inline Correction & Running Total:** Allows click-to-edit overrides on solved expressions (preserved across worker updates until strokes change) and computes a running sum across multiple solved equations.
- **In-Browser Evaluation Mode (`?dev=1`):** Provides cluster bounding boxes, confidence tags, ground-truth labeling, JSON dataset export, median/p95 latency tracking, precision/recall metrics, and a confusion matrix.

---

## Architecture

```text
HTML5 Canvas (pan/zoom, undo/redo, PNG export, chronological eraser clipping)
  |
  v  (debounced active strokes + monotonic requestId)
Web Worker (src/mlWorker.js)
  |--> 2D Union-Find Segmenter (src/utils/strokeSegmenter.js)
  |--> Geometric Operator Classifier (src/utils/operatorClassifier.js)
  |--> Reusable 28x28 Center-of-Mass Tensor + ONNX Runtime Web (mnist-8.onnx)
  |--> Cluster Inference Cache + Equation Splitter ('=')
  |
  v  (equations, debugClusters, segmentMs / classifyMs timings)
Main Thread (src/App.jsx)
  |--> Incremental Memory Reconciliation (src/utils/equationMemory.js)
  |--> AST Recursive-Descent Evaluator (src/utils/mathSolver.js)
```

---

## Engineering Design Decisions

1. **Web Worker + WASM Isolation:** Offloading segmentation, `OffscreenCanvas` rendering, and ONNX inference off the main UI thread keeps freehand ink capture responsive at 60 FPS.
2. **Polyline Distance Over Pure Bounding Boxes:** Rectangular bounding boxes of diagonal or curved symbols (such as `/`, `(`, or slanted digits) often overlap neighboring digits. Checking subsampled segment-to-segment distance and intersections prevents false merges while keeping multi-stroke digits (`4`, `5`, `7`) intact.
3. **Chronological & Polygon Eraser Semantics:** Erasers are applied strictly to pen strokes drawn before them, and area-lasso erasers use point-in-polygon checks so interior strokes are removed cleanly from both canvas state and equation memory.
4. **Monotonic Request Sequencing:** Assigning incrementing `requestId` values to worker predictions ensures out-of-order responses from slower runs never overwrite newer canvas state after rapid undo or clear actions.

---

## Measuring Metrics for Evaluation & CV Reporting

To collect reproducible accuracy and latency benchmarks using your own handwriting:

1. Open the app and click the **DEV** button in the sidebar footer (or append `?dev=1` to the URL).
2. Write expressions covering all supported symbols (`0-9`, `+`, `-`, `*`, `/`, `=`, `.`, `(`, `)`) across roughly 15 samples per symbol.
3. Click the colored tag above each cluster box on the canvas to confirm or correct its true label. Only manually confirmed labels are stored in the evaluation dataset (`localStorage`).
4. Click **Run Eval** in the Dev/Eval panel to compute overall accuracy, per-symbol precision and recall, and the confusion matrix directly against the live WASM model in the browser.
5. Record **Segment** and **Classify** median and p95 latencies reported in the same panel across your runs, and click **Export JSON** to archive your confirmed test dataset.

---

## Known Limitations

- **Arithmetic Scope Only:** `mnist-8.onnx` classifies digits `0-9`; algebraic variables (`x`, `y`), exponents, roots, and stacked vertical fractions are not supported.
- **Touching Characters:** Digits drawn touching each other in a continuous stroke cannot be separated by connected-component clustering.
- **Single-Stroke Slashes:** Heavily slanted `1` strokes can occasionally satisfy the single-stroke `/` diagonal heuristic.

---

## Project Structure

```text
CalcInk/
├── .github/workflows/ci.yml        # GitHub Actions CI (npm ci, test, build)
├── public/
│   ├── models/mnist-8.onnx         # Pre-trained MNIST CNN (~26 KB)
│   ├── ort-wasm*.wasm              # ONNX Runtime WebAssembly binaries
│   ├── manifest.webmanifest        # PWA manifest
│   └── sw.js                       # Offline-first Service Worker
├── src/
│   ├── components/
│   │   ├── Canvas.jsx              # Pan/zoom canvas, ink capture, debug boxes
│   │   ├── DebugPanel.jsx          # ?dev=1 labeler, eval metrics, latency stats
│   │   └── Toolbar.jsx             # Tool selection, properties, PNG export
│   ├── hooks/useHistory.js         # Undo/redo stack with localStorage sync
│   ├── utils/
│   │   ├── equationMemory.js       # Solved-line caching, polygon eraser eviction
│   │   ├── mathSolver.js           # Recursive-descent AST parser and step trace
│   │   ├── operatorClassifier.js   # Scale-invariant geometric operator rules
│   │   └── strokeSegmenter.js      # 2D Union-Find clustering & line splitting
│   ├── App.jsx                     # Application state, inline edit, running total
│   ├── main.jsx                    # Entry point & production SW registration
│   └── mlWorker.js                 # Web Worker inference & cluster caching
└── tests/pipeline.test.js          # Vitest unit tests (seeded stroke builders)
```

---

## Setup & Commands

```bash
npm install
npm run dev      # Start local dev server (append ?dev=1 for debug/eval mode)
npm test         # Run Vitest unit tests
npm run lint     # Run oxlint static analysis
npm run build    # Build static production bundle into dist/
```
