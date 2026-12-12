# CalcInk

A purely offline client-side web application for handwritten math recognition and evaluation.

## Architecture

CalcInk operates entirely in the browser using a hybrid Stroke-Geometry + ML approach, ensuring zero network calls and 60 FPS performance:

1. **Stroke Capture**: Canvas captures raw `(x, y)` coordinate paths.
2. **Segmentation**: Strokes are clustered spatially into distinct characters.
3. **Operator Heuristics**: Deterministic geometric rules classify `+`, `-`, `×`, `÷`, `=`, and `.` instantly.
4. **Digit Recognition**: A lightweight pre-trained ONNX MNIST model classifies digits (0-9) via ONNX Runtime Web.
5. **Math Parser**: A safe recursive-descent parser evaluates the BODMAS expression, strictly avoiding `eval()` and safely handling division-by-zero.

## Pre-Trained Model

This project leverages the **MNIST CNN model** from the official ONNX Model Zoo:
- **Model**: `mnist-8.onnx` (~26KB)
- **Source**: [ONNX Model Zoo - MNIST](https://github.com/onnx/models/tree/main/validated/vision/classification/mnist)
- **Execution Runtime**: `onnxruntime-web` (WebAssembly)
- **Inference Time**: < 15ms per character (offline, zero-latency).

## Setup & Run

1. `npm install`
2. `npm run dev`
