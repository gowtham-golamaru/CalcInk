# CalcInk

[![CI](https://github.com/gowtham-golamaru/CalcInk/actions/workflows/ci.yml/badge.svg)](https://github.com/gowtham-golamaru/CalcInk/actions/workflows/ci.yml)

A purely offline, client-side web application for handwritten math recognition and evaluation. Supports **multi-line** and **side-by-side** equations, solving each expression as soon as you write `=`.

> **Live Demo:** *(Pending deployment)*

---

## Architecture

```mermaid
flowchart LR
  Canvas["HTML5 Canvas (Pan/Zoom, Undo/Redo, PNG Export)"] -->|unsolved strokes| Worker["Web Worker (mlWorker.js)"]
  Worker --> Seg["2D Union-Find Segmenter (strokeSegmenter.js)"]
  Seg --> Op["Geometric Operator Classifier (operatorClassifier.js)"]
  Op -->|null / digit| MNIST["onnxruntime-web (mnist-8.onnx, 28x28 CoM)"]
  Op -->|"+ - * / = . ( )"| Eq["Equation Grouping & '=' Split"]
  MNIST --> Eq
  Eq --> Mem["Incremental Equation Memory (equationMemory.js)"]
  Mem --> Solver["Recursive-Descent BODMAS Parser (mathSolver.js)"]
```

---

## Design Decisions

- **100% Client-Side, Offline-First PWA:** Inference runs inside a dedicated Web Worker using `onnxruntime-web` (WASM) with `mnist-8.onnx` (~26 KB), and a Service Worker (`public/sw.js`) caches the app shell, `.wasm`, and `.onnx` model for full offline reloads.
- **Monotonic Worker Request Sequencing:** Uses increasing request IDs (`latestReqIdRef`) to drop stale out-of-order Web Worker responses after rapid undo/erase actions.
- **Hybrid Geometry + CNN:** Deterministic scale-invariant geometric rules classify `+`, `-`, `*`, `/`, `=`, `.`, `(`, and `)` (including chord-deviation straightness checks so 2-stroke digits like `4`, `5`, and `7` fall through to MNIST).
- **2D Union-Find Segmentation:** Clusters strokes by 2D proximity (with center-X checks for zero-width `÷` dots and non-flat percentile scaling), then splits lines and side-by-side equations on wide horizontal gaps.
- **Incremental `solvedMemory` Caching:** Once an equation ending with `=` is solved, its `strokeIds` and `source` are cached, while undo, point/area-polygon erasers (`isPointInPolygon`), or edits automatically evict or replace stale answers.
- **AST Recursive-Descent Parser:** Evaluates `+`, `-`, `*`, `/`, parentheses, unary signs, and division-by-zero without `eval()`, producing step-by-step BODMAS evaluation traces.

---

## Evaluation & Latency (`?dev=1`)

Open the app with `?dev=1` in the URL to enable the **Dev / Eval Overlay**:
- Color-coded bounding boxes (**blue** = operator, **green** = digit, **red** = rejected below softmax confidence threshold).
- Click any cluster tag to confirm/correct its ground-truth label and export confirmed JSON samples.
- Run in-browser evaluation to compute overall accuracy, per-symbol precision/recall, and a confusion matrix, plus live **median** and **p95** segmentation/classification latency.

| Metric | Value | Notes |
| --- | --- | --- |
| Model | `mnist-8.onnx` (~26 KB) | Digits `0–9`, 28×28 center-of-mass normalized |
| Operators | `+ - * / = . ( )` | Scale-invariant geometric heuristics |
| Unit Tests | `npm test` (Vitest) | Parser, segmenter, operator classifier, memory |

---

## Known Limitations

- **Digits & Arithmetic Only:** `mnist-8.onnx` only recognizes `0–9`; algebraic variables (`x`, `y`), square roots, and vertical fractions are not supported.
- **Touching Digits:** Digits written touching each other in a single stroke cannot be split by connected-component clustering.
- **Single-Stroke Slashes (`/`):** A heavily slanted `1` can occasionally resemble `/`.

---

## Setup & Run

```bash
npm install
npm run dev      # start dev server (append ?dev=1 for debug/eval mode)
npm test         # run Vitest unit tests
npm run build    # build static bundle into dist/
```
