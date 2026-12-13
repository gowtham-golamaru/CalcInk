import { useState, useEffect, useRef, useMemo } from 'react';
import Toolbar from './components/Toolbar';
import Canvas from './components/Canvas';
import useHistory from './hooks/useHistory';
import { solveMath } from './utils/mathSolver';
import './App.css';

function App() {
  const [backgroundStyle, setBackgroundStyle] = useState('plane');
  const [activeTool, setActiveTool]   = useState('pen');
  const [strokeColor, setStrokeColor] = useState('#111827');
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [eraserMode, setEraserMode]   = useState('stroke');
  const [lineSubtype, setLineSubtype] = useState('straight');
  const [shapeSubtype, setShapeSubtype] = useState('rectangle');
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [camera, setCamera] = useState({ x:0, y:0, zoom:1 });

  const [mlReady, setMlReady] = useState(false);
  const [mlProgress, setMlProgress] = useState('');
  const [mlResult, setMlResult] = useState(null);
  const [solvedMemory, setSolvedMemory] = useState([]);
  const [pendingEquations, setPendingEquations] = useState([]);
  const workerRef = useRef(null);

  const lockedStrokeIds = useMemo(
    () => new Set(solvedMemory.flatMap(entry => entry.strokeIds || [])),
    [solvedMemory]
  );

  const mlAnswers = useMemo(
    () => solvedMemory.map(({ id, text, color, fontSize, x, y }) => ({ id, text, color, fontSize, x, y })),
    [solvedMemory]
  );

  const { strokes, setStrokes, undo, redo, clear, canUndo, canRedo } = useHistory([]);

  // Initialize Web Worker for ML
  useEffect(() => {
    workerRef.current = new Worker(new URL('./mlWorker.js', import.meta.url), { type: 'module' });
    
    workerRef.current.onmessage = (e) => {
      if (e.data.type === 'progress') {
        if (e.data.data.status === 'error') {
          setMlProgress(`Error loading ML: ${e.data.data.message}`);
        } else {
          setMlProgress(`Loading ML: ${Math.round(e.data.data.progress || 0)}%`);
        }
      }
      if (e.data.type === 'ready') { setMlReady(true); setMlProgress(''); }
      if (e.data.type === 'result') {
        const equations = e.data.equations || [];
        const solvedNow = [];
        const pending = [];

        equations.forEach(eqData => {
          const hasEquals = eqData.equation.trim().endsWith('=');
          if (!hasEquals) {
            if (eqData.equation) pending.push(eqData.equation);
            return;
          }

          const solved = solveMath(eqData.equation);
          if (solved) {
            const height = eqData.bounds.maxY - eqData.bounds.minY;
            solvedNow.push({
              id: Date.now() + Math.random(),
              source: eqData.equation, // new: used to detect edited lines
              summary: `${solved.equation} = ${solved.answer}`,
              text: ` ${solved.answer}`,
              color: '#16a34a',
              fontSize: Math.max(30, height * 0.7),
              x: eqData.bounds.maxX + 10,
              y: (eqData.bounds.minY + eqData.bounds.maxY) / 2,
              strokeIds: eqData.strokeIds || [],
            });
          } else if (eqData.equation) {
            pending.push(eqData.equation);
          }
        });

        // Every stroke this pass looked at, solved or not
        const coveredIds = new Set(equations.flatMap(eq => eq.strokeIds || []));
        const sameIds = (a, b) => a.length === b.length && a.every(id => b.includes(id));

        setSolvedMemory(prev => {
          const reused = new Set();
          const kept = prev.filter(entry => {
            const ids = entry.strokeIds || [];
            const match = solvedNow.find(n => n.source === entry.source && sameIds(n.strokeIds, ids));
            if (match) { reused.add(match); return true; } // unchanged line: keep as is
            return !ids.some(id => coveredIds.has(id));     // edited line: drop the old answer
          });
          const added = solvedNow.filter(n => !reused.has(n) && n.strokeIds.length > 0);
          if (added.length === 0 && kept.length === prev.length) return prev;
          return [...kept, ...added];
        });
        setPendingEquations(pending);
      }
    };

    workerRef.current.postMessage({ type: 'load' });
    return () => workerRef.current?.terminate();
  }, []);

  // Evict solved equations from memory if their strokes were undone, cleared, or erased
  useEffect(() => {
    if (strokes.length === 0) {
      setSolvedMemory([]);
      setPendingEquations([]);
      setMlResult(null);
      return;
    }

    const activePenStrokes = new Map();
    const erasers = [];
    for (const s of strokes) {
      if (s.type === 'freehand' && s.tool === 'pen') activePenStrokes.set(s.id, s);
      else if (s.tool === 'point-eraser' || s.tool === 'area-eraser') erasers.push(s);
    }

    if (activePenStrokes.size === 0) {
      setSolvedMemory([]);
      setPendingEquations([]);
      setMlResult(null);
      return;
    }

    setSolvedMemory(prev => {
      if (prev.length === 0) return prev;
      const filtered = prev.filter(entry => {
        if (!entry.strokeIds || entry.strokeIds.length === 0) return false;
        for (const sid of entry.strokeIds) {
          const st = activePenStrokes.get(sid);
          if (!st) return false;
          if (erasers.length > 0) {
            const touchedByEraser = erasers.some(eraser => {
              const radius = eraser.tool === 'area-eraser' ? 30 : 10;
              return st.points.some(p =>
                eraser.points.some(ep => Math.abs(p.x - ep.x) < radius && Math.abs(p.y - ep.y) < radius && Math.hypot(p.x - ep.x, p.y - ep.y) < radius)
              );
            });
            if (touchedByEraser) return false;
          }
        }
        return true;
      });
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [strokes]);

  useEffect(() => {
    const combined = [
      ...solvedMemory.map(m => m.summary),
      ...pendingEquations,
    ];
    setMlResult(combined.length > 0 ? combined : null);
  }, [solvedMemory, pendingEquations]);

  useEffect(() => {
    const handler = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [undo, redo]);

  return (
    <div className="app-wrapper flex-row">
      <Toolbar
        onClear={clear}
        undo={undo} redo={redo} canUndo={canUndo} canRedo={canRedo}
        backgroundStyle={backgroundStyle} setBackgroundStyle={setBackgroundStyle}
        activeTool={activeTool} setActiveTool={setActiveTool}
        strokeColor={strokeColor} setStrokeColor={setStrokeColor}
        strokeWidth={strokeWidth} setStrokeWidth={setStrokeWidth}
        eraserMode={eraserMode} setEraserMode={setEraserMode}
        lineSubtype={lineSubtype} setLineSubtype={setLineSubtype}
        shapeSubtype={shapeSubtype} setShapeSubtype={setShapeSubtype}
        camera={camera} setCamera={setCamera}
        isSidebarOpen={isSidebarOpen} setIsSidebarOpen={setIsSidebarOpen}
      />
      <div className="canvas-wrapper">
        <Canvas
          backgroundStyle={backgroundStyle}
          activeTool={activeTool}
          strokeColor={strokeColor}
          strokeWidth={strokeWidth}
          strokes={strokes} setStrokes={setStrokes}
          eraserMode={eraserMode}
          lineSubtype={lineSubtype}
          shapeSubtype={shapeSubtype}
          camera={camera} setCamera={setCamera}
          workerRef={workerRef}
          mlAnswers={mlAnswers}
          lockedStrokeIds={lockedStrokeIds}
          onClearPending={() => setPendingEquations([])}
        />
        
        {/* ML Overlay */}
        <div className="ml-overlay" style={{
          position: 'absolute', top: '16px', right: '16px', zIndex: 100,
          background: 'white', padding: '12px 20px', borderRadius: '12px',
          boxShadow: '0 4px 12px rgba(0,0,0,0.1)', border: '1px solid #e5e7eb',
          fontFamily: 'monospace', fontSize: '18px', color: '#111827',
          display: mlProgress || mlResult ? 'block' : 'none'
        }}>
          {!mlReady ? (
            <span style={{color: '#6b7280', fontSize: '14px'}}>⏳ {mlProgress}</span>
          ) : Array.isArray(mlResult) && mlResult.length > 0 ? (
            <div style={{display: 'flex', flexDirection: 'column', gap: '4px'}}>
              {mlResult.map((line, idx) => (
                <div key={idx}><strong>Math {mlResult.length > 1 ? `#${idx + 1}` : ''}:</strong> {line}</div>
              ))}
            </div>
          ) : (
            <span><strong>Math:</strong> {mlResult || 'Draw an equation...'}</span>
          )}
        </div>
      </div>
    </div>
  );
}

export default App;
