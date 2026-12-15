import { useState, useEffect, useRef, useMemo } from 'react';
import Toolbar from './components/Toolbar';
import Canvas from './components/Canvas';
import DebugPanel from './components/DebugPanel';
import useHistory from './hooks/useHistory';
import {
  reconcileSolvedMemory,
  evictInvalidatedMemory,
  applyManualCorrection,
  computeRunningTotal,
} from './utils/equationMemory';
import './App.css';

const EVAL_STORAGE_KEY = 'calcink_eval_dataset';

function App() {
  const [backgroundStyle, setBackgroundStyle] = useState('plane');
  const [activeTool, setActiveTool] = useState('pen');
  const [strokeColor, setStrokeColor] = useState('#111827');
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [eraserMode, setEraserMode] = useState('stroke');
  const [lineSubtype, setLineSubtype] = useState('straight');
  const [shapeSubtype, setShapeSubtype] = useState('rectangle');
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [camera, setCamera] = useState({ x: 0, y: 0, zoom: 1 });

  const [devMode, setDevMode] = useState(
    () => new URLSearchParams(window.location.search).get('dev') === '1'
  );

  const toggleDevMode = () => {
    setDevMode((prev) => {
      const next = !prev;
      const url = new URL(window.location.href);
      if (next) url.searchParams.set('dev', '1');
      else url.searchParams.delete('dev');
      window.history.replaceState({}, '', url);
      if (!next) setSelectedCluster(null);
      return next;
    });
  };

  const [mlReady, setMlReady] = useState(false);
  const [mlProgress, setMlProgress] = useState('Loading model...');
  const [mlResult, setMlResult] = useState(null);
  const [solvedMemory, setSolvedMemory] = useState([]);
  const [pendingEquations, setPendingEquations] = useState([]);

  const [debugClusters, setDebugClusters] = useState([]);
  const [selectedCluster, setSelectedCluster] = useState(null);
  const [timings, setTimings] = useState([]);
  const [copiedIdx, setCopiedIdx] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [editDraft, setEditDraft] = useState('');
  const [editError, setEditError] = useState(false);
  const [evalPredictions, setEvalPredictions] = useState(null);
  const [evalDataset, setEvalDataset] = useState(() => {
    try {
      const saved = localStorage.getItem(EVAL_STORAGE_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const workerRef = useRef(null);
  const exportRef = useRef(null);
  const latestReqIdRef = useRef(0);

  const { strokes, setStrokes, undo, redo, clear, canUndo, canRedo } = useHistory([]);

  const mlAnswers = useMemo(
    () => solvedMemory.map(({ id, text, color, fontSize, x, y }) => ({ id, text, color, fontSize, x, y })),
    [solvedMemory]
  );

  const runningTotal = useMemo(() => computeRunningTotal(solvedMemory), [solvedMemory]);

  // Persist confirmed eval samples
  useEffect(() => {
    try {
      localStorage.setItem(EVAL_STORAGE_KEY, JSON.stringify(evalDataset));
    } catch {
      // ignore storage errors
    }
  }, [evalDataset]);

  // Spawn Web Worker and load ONNX model asynchronously after first paint
  useEffect(() => {
    let cancelled = false;

    const startWorker = () => {
      if (cancelled) return;
      const worker = new Worker(new URL('./mlWorker.js', import.meta.url), { type: 'module' });
      workerRef.current = worker;

      worker.onmessage = (e) => {
        if (e.data.type === 'progress') {
          if (e.data.data.status === 'error') {
            setMlProgress(`Error loading model: ${e.data.data.message}`);
          } else {
            setMlProgress('Loading model...');
          }
        }
        if (e.data.type === 'ready') {
          setMlReady(true);
          setMlProgress('');
        }
        if (e.data.type === 'eval_result') {
          setEvalPredictions(e.data.predictions || []);
        }
        if (e.data.type === 'result') {
          if (typeof e.data.id === 'number' && e.data.id < latestReqIdRef.current) {
            return;
          }
          const equations = e.data.equations || [];
          setSolvedMemory((prev) => {
            const { nextMemory, pendingEquations: nextPending } = reconcileSolvedMemory(prev, equations);
            setPendingEquations(nextPending);
            return nextMemory;
          });

          if (e.data.debugClusters) {
            setDebugClusters(e.data.debugClusters);
          }
          if (e.data.timing) {
            setTimings((prev) => [...prev.slice(-49), e.data.timing]);
          }
        }
      };

      worker.postMessage({ type: 'load' });
    };

    // Wait for first paint frame so Toolbar + Canvas render immediately
    const rafId = window.requestAnimationFrame(() => {
      window.setTimeout(startWorker, 0);
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  // Evict solved equations from memory if their strokes were undone, cleared, or erased
  useEffect(() => {
    if (strokes.length === 0) {
      setSolvedMemory([]);
      setPendingEquations([]);
      setDebugClusters([]);
      setSelectedCluster(null);
      setMlResult(null);
      return;
    }

    setSolvedMemory((prev) => evictInvalidatedMemory(prev, strokes));
  }, [strokes]);

  useEffect(() => {
    const combined = [
      ...solvedMemory.map((m) => ({
        id: m.id,
        text: m.summary,
        expr: m.summary.split('=')[0].trim(),
        steps: m.steps || [],
        manualOverride: Boolean(m.manualOverride),
        solved: true,
      })),
      ...pendingEquations.map((eq, idx) => ({
        id: `pending-${idx}`,
        text: eq,
        expr: eq,
        steps: [],
        manualOverride: false,
        solved: false,
      })),
    ];
    setMlResult(combined.length > 0 ? combined : null);
  }, [solvedMemory, pendingEquations]);

  useEffect(() => {
    const handler = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        exportRef.current?.();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [undo, redo]);

  const handleSaveLabel = (debugCluster, confirmedLabel) => {
    if (!debugCluster?.cluster) return;
    setEvalDataset((prev) => [
      ...prev,
      {
        id: Date.now() + Math.random(),
        label: confirmedLabel,
        predicted: debugCluster.symbol,
        cluster: debugCluster.cluster,
      },
    ]);
    setSelectedCluster(null);
  };

  const handleExportDataset = () => {
    const payload = evalDataset.map(({ label, cluster }) => ({ label, cluster }));
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `calcink-confirmed-dataset-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRunEval = () => {
    if (!workerRef.current || evalDataset.length === 0) return;
    workerRef.current.postMessage({
      type: 'evaluate',
      id: Date.now(),
      samples: evalDataset.map(({ label, cluster }) => ({ label, cluster })),
    });
  };

  return (
    <div className="app-wrapper flex-row">
      <Toolbar
        onClear={clear}
        canClear={strokes.length > 0}
        onExportPng={() => exportRef.current?.()}
        undo={undo}
        redo={redo}
        canUndo={canUndo}
        canRedo={canRedo}
        backgroundStyle={backgroundStyle}
        setBackgroundStyle={setBackgroundStyle}
        activeTool={activeTool}
        setActiveTool={setActiveTool}
        strokeColor={strokeColor}
        setStrokeColor={setStrokeColor}
        strokeWidth={strokeWidth}
        setStrokeWidth={setStrokeWidth}
        eraserMode={eraserMode}
        setEraserMode={setEraserMode}
        lineSubtype={lineSubtype}
        setLineSubtype={setLineSubtype}
        shapeSubtype={shapeSubtype}
        setShapeSubtype={setShapeSubtype}
        camera={camera}
        setCamera={setCamera}
        isSidebarOpen={isSidebarOpen}
        setIsSidebarOpen={setIsSidebarOpen}
        devMode={devMode}
        onToggleDevMode={toggleDevMode}
      />
      <div className="canvas-wrapper">
        <Canvas
          backgroundStyle={backgroundStyle}
          activeTool={activeTool}
          strokeColor={strokeColor}
          strokeWidth={strokeWidth}
          strokes={strokes}
          setStrokes={setStrokes}
          eraserMode={eraserMode}
          lineSubtype={lineSubtype}
          shapeSubtype={shapeSubtype}
          camera={camera}
          setCamera={setCamera}
          workerRef={workerRef}
          mlAnswers={mlAnswers}
          onClearPending={() => setPendingEquations([])}
          devMode={devMode}
          debugClusters={debugClusters}
          onSelectDebugCluster={setSelectedCluster}
          exportRef={exportRef}
          latestReqIdRef={latestReqIdRef}
          mlReady={mlReady}
        />

        {/* ML Overlay */}
        <div
          className="ml-overlay"
          style={{
            position: 'absolute',
            top: '16px',
            right: '16px',
            zIndex: 100,
            background: 'white',
            padding: '12px 20px',
            borderRadius: '12px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
            border: '1px solid #e5e7eb',
            fontFamily: 'monospace',
            fontSize: '18px',
            color: '#111827',
            display: !mlReady || mlProgress || mlResult ? 'block' : 'none',
          }}
        >
          {!mlReady ? (
            <span style={{ color: '#6b7280', fontSize: '14px' }}>{mlProgress || 'Loading model...'}</span>
          ) : Array.isArray(mlResult) && mlResult.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {mlResult.map((item, idx) => (
                <div key={item.id ?? idx}>
                  {editingId === item.id ? (
                    <form
                      onSubmit={(ev) => {
                        ev.preventDefault();
                        const updated = applyManualCorrection(solvedMemory, item.id, editDraft);
                        if (!updated) {
                          setEditError(true);
                          return;
                        }
                        setSolvedMemory(updated);
                        setEditingId(null);
                        setEditError(false);
                      }}
                      style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
                    >
                      <input
                        autoFocus
                        value={editDraft}
                        onChange={(ev) => {
                          setEditDraft(ev.target.value);
                          setEditError(false);
                        }}
                        onKeyDown={(ev) => {
                          if (ev.key === 'Escape') {
                            setEditingId(null);
                            setEditError(false);
                          }
                        }}
                        style={{
                          width: '150px',
                          padding: '3px 6px',
                          fontFamily: 'monospace',
                          fontSize: '15px',
                          borderRadius: '6px',
                          border: `1px solid ${editError ? '#dc2626' : '#9ca3af'}`,
                        }}
                      />
                      <button
                        type="submit"
                        style={{
                          padding: '3px 8px',
                          borderRadius: '6px',
                          border: 'none',
                          background: '#16a34a',
                          color: '#fff',
                          cursor: 'pointer',
                          fontSize: '12px',
                        }}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(null);
                          setEditError(false);
                        }}
                        style={{
                          padding: '3px 6px',
                          borderRadius: '6px',
                          border: '1px solid #d1d5db',
                          background: '#f9fafb',
                          cursor: 'pointer',
                          fontSize: '12px',
                        }}
                      >
                        Esc
                      </button>
                    </form>
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                      <div
                        onClick={() => {
                          if (!item.solved) return;
                          navigator.clipboard?.writeText(item.text).catch(() => {});
                          setCopiedIdx(idx);
                          setTimeout(() => setCopiedIdx((c) => (c === idx ? null : c)), 1200);
                        }}
                        title={item.solved ? 'Click to copy equation' : undefined}
                        style={{ cursor: item.solved ? 'pointer' : 'default' }}
                      >
                        <strong>Math {mlResult.length > 1 ? `#${idx + 1}` : ''}:</strong> {item.text}
                        {item.manualOverride && (
                          <span style={{ marginLeft: '6px', fontSize: '11px', color: '#2563eb' }}>(edited)</span>
                        )}
                        {copiedIdx === idx && (
                          <span style={{ marginLeft: '8px', fontSize: '12px', color: '#16a34a' }}>Copied!</span>
                        )}
                      </div>
                      {item.solved && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(item.id);
                            setEditDraft(item.expr);
                            setEditError(false);
                          }}
                          title="Correct recognized expression"
                          style={{
                            border: '1px solid #e5e7eb',
                            background: '#f9fafb',
                            borderRadius: '6px',
                            padding: '2px 6px',
                            fontSize: '12px',
                            cursor: 'pointer',
                            color: '#374151',
                          }}
                        >
                          ✎
                        </button>
                      )}
                    </div>
                  )}
                  {item.steps.length > 1 && (
                    <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '2px' }}>
                      {item.steps.join(' → ')}
                    </div>
                  )}
                </div>
              ))}
              {runningTotal.count >= 2 && (
                <div
                  onClick={() => {
                    navigator.clipboard?.writeText(String(runningTotal.total)).catch(() => {});
                    setCopiedIdx('total');
                    setTimeout(() => setCopiedIdx((c) => (c === 'total' ? null : c)), 1200);
                  }}
                  title="Click to copy running total"
                  style={{
                    borderTop: '1px solid #e5e7eb',
                    paddingTop: '6px',
                    marginTop: '2px',
                    fontSize: '15px',
                    color: '#15803d',
                    cursor: 'pointer',
                  }}
                >
                  <strong>Total (Σ):</strong> {runningTotal.total}
                  {copiedIdx === 'total' && (
                    <span style={{ marginLeft: '8px', fontSize: '12px', color: '#16a34a' }}>Copied!</span>
                  )}
                </div>
              )}
            </div>
          ) : (
            <span>
              <strong>Math:</strong> {mlResult || 'Draw an equation...'}
            </span>
          )}
        </div>

        {devMode && (
          <DebugPanel
            selectedCluster={selectedCluster}
            onClearSelection={() => setSelectedCluster(null)}
            onSaveLabel={handleSaveLabel}
            dataset={evalDataset}
            onClearDataset={() => {
              setEvalDataset([]);
              setEvalPredictions(null);
            }}
            onExportDataset={handleExportDataset}
            onRunEval={handleRunEval}
            evalPredictions={evalPredictions}
            timings={timings}
          />
        )}
      </div>
    </div>
  );
}

export default App;
