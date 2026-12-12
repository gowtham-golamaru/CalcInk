import { useState, useEffect, useRef } from 'react';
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
  const [mlAnswers, setMlAnswers] = useState([]);
  const workerRef = useRef(null);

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
        
        const newAnswers = [];
        let lastResult = null;
        
        equations.forEach(eqData => {
          const solved = solveMath(eqData.equation);
          if (solved) {
            lastResult = `${solved.equation} = ${solved.answer}`;
            
            const height = eqData.bounds.maxY - eqData.bounds.minY;
            newAnswers.push({
              id: Date.now() + Math.random(),
              text: ` ${solved.answer}`,
              color: '#16a34a',
              fontSize: Math.max(30, height * 0.7),
              x: eqData.bounds.maxX + 10,
              y: (eqData.bounds.minY + eqData.bounds.maxY) / 2
            });
          }
        });
        
        setMlAnswers(newAnswers);
        setMlResult(lastResult || (equations.length > 0 ? `Found: ${equations[0].equation}` : ''));
      }
    };

    workerRef.current.postMessage({ type: 'load' });
    return () => workerRef.current?.terminate();
  }, []);

  useEffect(() => {
    if (strokes.length === 0) {
      setMlAnswers([]);
      setMlResult(null);
    }
  }, [strokes]);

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
          ) : (
            <span><strong>Math:</strong> {mlResult || 'Draw an equation...'}</span>
          )}
        </div>
      </div>
    </div>
  );
}

export default App;
