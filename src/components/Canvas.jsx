import React, { useRef, useEffect, useState, useCallback } from 'react';
import { isPointErased, getStrokeBoundsWithPad, boundsOverlap } from '../utils/equationMemory';
import './Canvas.css';

// Geometry helpers
const distToSegmentSq = (p, v, w) => {
  const l2 = (w.x-v.x)**2 + (w.y-v.y)**2;
  if (l2 === 0) return (p.x-v.x)**2 + (p.y-v.y)**2;
  const t = Math.max(0, Math.min(1, ((p.x-v.x)*(w.x-v.x) + (p.y-v.y)*(w.y-v.y)) / l2));
  return (p.x-(v.x+t*(w.x-v.x)))**2 + (p.y-(v.y+t*(w.y-v.y)))**2;
};

/* draw an arrowhead */
function arrowHead(ctx, from, to, size = 10) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - size*Math.cos(angle-Math.PI/6), to.y - size*Math.sin(angle-Math.PI/6));
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - size*Math.cos(angle+Math.PI/6), to.y - size*Math.sin(angle+Math.PI/6));
}

// Main interactive canvas component
export default function Canvas({
  backgroundStyle, activeTool, strokeColor, strokeWidth,
  strokes, setStrokes, eraserMode, lineSubtype, shapeSubtype, camera, setCamera, workerRef,
  mlAnswers = [], onClearPending,
  devMode = false, debugClusters = [], onSelectDebugCluster, exportRef, latestReqIdRef
}) {
  const mainRef    = useRef(null);
  const offRef     = useRef(document.createElement('canvas'));
  const camRef     = useRef(camera);
  const strokesRef = useRef(strokes);
  const clearPendingRef = useRef(onClearPending);
  const reqIdRef   = useRef(latestReqIdRef);
  const idleTimer  = useRef(null);

  const [currentStroke, setCurrentStroke] = useState(null);
  const curStrokeRef = useRef(null);

  const [isDrawing, setIsDrawing]   = useState(false);
  const [isPanning, setIsPanning]   = useState(false);
  const panStartRef = useRef(null);

  // Area eraser lasso state
  const [lassoPoints, setLassoPoints] = useState([]);
  const lassoRef = useRef([]);

  useEffect(() => { camRef.current = camera; }, [camera]);
  useEffect(() => { strokesRef.current = strokes; }, [strokes]);
  useEffect(() => { clearPendingRef.current = onClearPending; }, [onClearPending]);
  useEffect(() => { reqIdRef.current = latestReqIdRef; }, [latestReqIdRef]);

  // World to screen conversion helper is defined inside drawStroke as toS

  // Render a single stroke (pen, highlighter, eraser, shape, or answer text)
  const drawStroke = useCallback((ctx, stroke, cam) => {
    if (!stroke || stroke.points.length === 0) return;
    const { x:cx, y:cy, zoom:z } = cam;
    const toS = pt => [(pt.x - cx)*z, (pt.y - cy)*z];

    ctx.save();
    ctx.lineCap  = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    // Erasers
    if (stroke.tool === 'point-eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
      ctx.lineWidth   = stroke.width * z;
      ctx.beginPath();
      const pts = stroke.points;
      const [x0, y0] = toS(pts[0]);
      ctx.moveTo(x0, y0);
      for (let i = 1; i < pts.length; i++) { const [xi, yi] = toS(pts[i]); ctx.lineTo(xi, yi); }
      ctx.stroke();
      ctx.restore(); return;
    }
    if (stroke.tool === 'area-eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0,0,0,1)';
      ctx.beginPath();
      stroke.points.forEach((pt, i) => {
        const [x, y] = toS(pt);
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      });
      ctx.closePath(); ctx.fill();
      ctx.restore(); return;
    }

    // Highlighter draws underneath existing strokes using destination-over
    if (stroke.tool === 'highlighter') {
      ctx.globalCompositeOperation = 'destination-over'; // renders under existing pixels
      ctx.globalAlpha  = 0.5;
      ctx.strokeStyle  = stroke.color;
      ctx.lineWidth    = stroke.width * 2.5 * z;
      ctx.lineCap      = 'square'; // chisel effect
      ctx.beginPath();
      const pts = stroke.points;
      if (pts.length === 1) {
        const [px, py] = toS(pts[0]);
        ctx.arc(px, py, ctx.lineWidth/2, 0, Math.PI*2);
        ctx.fill();
      } else {
        const [x0, y0] = toS(pts[0]);
        ctx.moveTo(x0, y0);
        for (let i=1; i<pts.length-1; i++) {
          const [cpx, cpy] = toS(pts[i]);
          const mid = { x:(pts[i].x+pts[i+1].x)/2, y:(pts[i].y+pts[i+1].y)/2 };
          const [mx, my] = toS(mid);
          ctx.quadraticCurveTo(cpx, cpy, mx, my);
        }
        const [lx, ly] = toS(pts[pts.length-1]);
        ctx.lineTo(lx, ly);
        ctx.stroke();
      }
      ctx.restore(); return;
    }

    // Standard pen / shape
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth   = stroke.width * z;

    // Line subtypes
    if (stroke.type === 'line') {
      if (stroke.points.length < 2) { ctx.restore(); return; }
      const start = stroke.points[0];
      const end   = stroke.points[stroke.points.length - 1];
      const [sx, sy] = toS(start);
      const [ex, ey] = toS(end);

      const dashMap = {
        straight: [], dotted: [2,6], dashed: [10,6], 'dash-dot': [10,4,2,4],
      };
      const dash = dashMap[stroke.lineSubtype] ?? [];
      ctx.setLineDash(dash.map(d => d * z));

      ctx.beginPath();
      ctx.moveTo(sx, sy); ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.setLineDash([]);

      /* arrows */
      if (stroke.lineSubtype === 'arrow' || stroke.lineSubtype === 'double-arrow') {
        ctx.beginPath();
        arrowHead(ctx, {x:sx,y:sy}, {x:ex,y:ey}, 12*z);
        ctx.stroke();
      }
      if (stroke.lineSubtype === 'double-arrow') {
        ctx.beginPath();
        arrowHead(ctx, {x:ex,y:ey}, {x:sx,y:sy}, 12*z);
        ctx.stroke();
      }
      /* double line */
      if (stroke.lineSubtype === 'double') {
        const ang = Math.atan2(ey-sy, ex-sx) + Math.PI/2;
        const off = 4*z;
        ctx.beginPath();
        ctx.moveTo(sx+Math.cos(ang)*off, sy+Math.sin(ang)*off);
        ctx.lineTo(ex+Math.cos(ang)*off, ey+Math.sin(ang)*off);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(sx-Math.cos(ang)*off, sy-Math.sin(ang)*off);
        ctx.lineTo(ex-Math.cos(ang)*off, ey-Math.sin(ang)*off);
        ctx.stroke();
      }
      /* arc */
      if (stroke.lineSubtype === 'arc') {
        const mx = (sx+ex)/2, my = (sy+ey)/2;
        const ctrl = { x: mx - (ey-sy)*0.4, y: my + (ex-sx)*0.4 };
        ctx.beginPath();
        ctx.moveTo(sx,sy);
        ctx.quadraticCurveTo(ctrl.x, ctrl.y, ex, ey);
        ctx.stroke();
      }
      ctx.restore(); return;
    }

    // Shape subtypes
    if (stroke.type === 'shape') {
      if (stroke.points.length < 2) { ctx.restore(); return; }
      const s = stroke.points[0];
      const e2 = stroke.points[stroke.points.length-1];
      const [sx, sy] = toS(s);
      const [ex, ey] = toS(e2);
      const w = ex-sx, h = ey-sy;
      const mx = sx+w/2, my = sy+h/2;

      ctx.beginPath();
      switch(stroke.shapeSubtype) {
        case 'rectangle':
          ctx.rect(sx, sy, w, h); break;
        case 'rounded-rect':
          ctx.roundRect(sx, sy, w, h, 12*z); break;
        case 'circle': {
          const r = Math.min(Math.abs(w), Math.abs(h))/2;
          ctx.arc(mx, my, r, 0, Math.PI*2); break;
        }
        case 'oval':
          ctx.ellipse(mx, my, Math.abs(w)/2, Math.abs(h)/2, 0, 0, Math.PI*2); break;
        case 'triangle':
          ctx.moveTo(mx, sy);
          ctx.lineTo(ex, ey);
          ctx.lineTo(sx, ey);
          ctx.closePath(); break;
        case 'right-triangle':
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx, ey);
          ctx.lineTo(ex, ey);
          ctx.closePath(); break;
        case 'diamond':
          ctx.moveTo(mx, sy);
          ctx.lineTo(ex, my);
          ctx.lineTo(mx, ey);
          ctx.lineTo(sx, my);
          ctx.closePath(); break;
        case 'hexagon': {
          for (let i=0; i<6; i++) {
            const a = (Math.PI/3)*i - Math.PI/6;
            const rx = mx + Math.abs(w)/2*Math.cos(a), ry = my + Math.abs(h)/2*Math.sin(a);
            i===0 ? ctx.moveTo(rx,ry) : ctx.lineTo(rx,ry);
          }
          ctx.closePath(); break;
        }
        case 'star': {
          const outerR = Math.min(Math.abs(w), Math.abs(h))/2;
          const innerR = outerR*0.4;
          for (let i=0; i<10; i++) {
            const a = (Math.PI/5)*i - Math.PI/2;
            const r2 = i%2===0 ? outerR : innerR;
            const rx = mx + r2*Math.cos(a), ry = my + r2*Math.sin(a);
            i===0 ? ctx.moveTo(rx,ry) : ctx.lineTo(rx,ry);
          }
          ctx.closePath(); break;
        }
        case 'parallelogram': {
          const off2 = Math.abs(w)*0.2;
          ctx.moveTo(sx+off2, sy);
          ctx.lineTo(ex, sy);
          ctx.lineTo(ex-off2, ey);
          ctx.lineTo(sx, ey);
          ctx.closePath(); break;
        }
        default:
          ctx.rect(sx, sy, w, h);
      }
      ctx.stroke();
      ctx.restore(); return;
    }

    // Text (ML answers)
    if (stroke.type === 'text') {
      const [tx, ty] = toS(stroke.points[0]);
      ctx.font = `600 ${Math.max(20, stroke.fontSize * z)}px "Inter", sans-serif`;
      ctx.fillStyle = stroke.color;
      ctx.textBaseline = 'middle';
      ctx.fillText(stroke.text, tx, ty);
      ctx.restore(); return;
    }

    // Freehand pen
    const pts = stroke.points;
    ctx.beginPath();
    if (pts.length === 1) {
      const [px,py] = toS(pts[0]);
      ctx.arc(px, py, ctx.lineWidth/2, 0, Math.PI*2);
      ctx.fill();
    } else {
      const [x0,y0] = toS(pts[0]);
      ctx.moveTo(x0,y0);
      for (let i=1; i<pts.length-1; i++) {
        const [cpx,cpy] = toS(pts[i]);
        const mid = {x:(pts[i].x+pts[i+1].x)/2, y:(pts[i].y+pts[i+1].y)/2};
        const [mx2,my2] = toS(mid);
        ctx.quadraticCurveTo(cpx,cpy,mx2,my2);
      }
      const [lx,ly] = toS(pts[pts.length-1]);
      ctx.lineTo(lx,ly);
      ctx.stroke();
    }
    ctx.restore();
  }, []);

  // Offscreen cache for committed strokes
  const rebuildCache = useCallback(() => {
    const os  = offRef.current;
    const ctx = os.getContext('2d');
    ctx.clearRect(0, 0, os.width, os.height);
    strokesRef.current.forEach(s => drawStroke(ctx, s, camRef.current));
  }, [drawStroke]);

  // Composite cached strokes, active stroke, answers, and debug boxes onto main canvas
  const renderMain = useCallback(() => {
    const main = mainRef.current;
    if (!main) return;
    const dpr = window.devicePixelRatio || 1;
    const ctx = main.getContext('2d');
    ctx.clearRect(0, 0, main.width, main.height);
    ctx.drawImage(offRef.current, 0, 0);
    
    // Draw ML Answers
    if (mlAnswers && mlAnswers.length > 0) {
      ctx.save();
      ctx.scale(dpr, dpr);
      const cam = camRef.current;
      mlAnswers.forEach(ans => {
        const x = (ans.x - cam.x) * cam.zoom;
        const y = (ans.y - cam.y) * cam.zoom;
        ctx.fillStyle = ans.color || '#16a34a';
        ctx.font = `bold ${ans.fontSize * cam.zoom}px monospace`;
        ctx.textBaseline = 'middle';
        ctx.fillText(ans.text, x, y);
      });
      ctx.restore();
    }

    if (curStrokeRef.current) {
      ctx.save(); ctx.scale(dpr, dpr);
      drawStroke(ctx, curStrokeRef.current, camRef.current);
      ctx.restore();
    }

    /* ?dev=1 Debug Cluster Overlay */
    if (devMode && debugClusters.length > 0) {
      const cam = camRef.current;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.font = 'bold 11px monospace';
      for (const c of debugClusters) {
        const x = (c.bounds.minX - cam.x) * cam.zoom;
        const y = (c.bounds.minY - cam.y) * cam.zoom;
        const w = Math.max(8, c.bounds.width * cam.zoom);
        const h = Math.max(8, c.bounds.height * cam.zoom);
        const color =
          c.kind === 'operator' ? '#2563eb' : c.kind === 'digit' ? '#16a34a' : '#dc2626';

        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(x - 3, y - 3, w + 6, h + 6);
        ctx.setLineDash([]);

        const label = `${c.symbol} ${Math.round((c.confidence ?? 1) * 100)}%`;
        const tagW = ctx.measureText(label).width + 10;
        const tagY = Math.max(2, y - 22);
        ctx.fillStyle = color;
        ctx.fillRect(x - 3, tagY, tagW, 18);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(label, x + 2, tagY + 13);
      }
      ctx.restore();
    }

    /* Area eraser lasso preview */
    if (activeTool === 'eraser' && eraserMode === 'area' && lassoRef.current.length > 1) {
      const cam = camRef.current;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = '#4f46e5';
      ctx.lineWidth   = 1.5;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      lassoRef.current.forEach((pt, i) => {
        const [x, y] = [(pt.x - cam.x)*cam.zoom, (pt.y - cam.y)*cam.zoom];
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.stroke();

      // center dot
      const pts = lassoRef.current;
      const cx2 = pts.reduce((a,p)=>a+p.x,0)/pts.length;
      const cy2 = pts.reduce((a,p)=>a+p.y,0)/pts.length;
      const [scx, scy] = [(cx2-cam.x)*cam.zoom, (cy2-cam.y)*cam.zoom];
      ctx.fillStyle = '#4f46e5';
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.arc(scx, scy, 5, 0, Math.PI*2);
      ctx.fill();
      ctx.restore();
    }
  }, [drawStroke, activeTool, eraserMode, mlAnswers, devMode, debugClusters]);

  // Resize observer
  const resizeCanvas = useCallback(() => {
    const main = mainRef.current;
    if (!main || !main.parentElement) return;
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = main.parentElement.getBoundingClientRect();

    main.width  = width  * dpr;
    main.height = height * dpr;
    main.style.width  = width  + 'px';
    main.style.height = height + 'px';

    offRef.current.width  = width  * dpr;
    offRef.current.height = height * dpr;
    const osCtx = offRef.current.getContext('2d');
    osCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    rebuildCache();
    renderMain();
  }, [rebuildCache, renderMain]);

  useEffect(() => {
    const container = mainRef.current?.parentElement;
    if (!container) return;
    const ro = new ResizeObserver(resizeCanvas);
    ro.observe(container);
    resizeCanvas();
    return () => ro.disconnect();
  }, [resizeCanvas]);

  useEffect(() => { rebuildCache(); renderMain(); }, [strokes, camera, rebuildCache, renderMain]);
  useEffect(() => { curStrokeRef.current = currentStroke; renderMain(); }, [currentStroke, renderMain]);
  useEffect(() => { lassoRef.current = lassoPoints; renderMain(); }, [lassoPoints, renderMain]);
  useEffect(() => { renderMain(); }, [mlAnswers, debugClusters, devMode, renderMain]);

  useEffect(() => {
    if (!exportRef) return;
    exportRef.current = () => {
      const main = mainRef.current;
      if (!main) return;
      const out = document.createElement('canvas');
      out.width = main.width;
      out.height = main.height;
      const octx = out.getContext('2d');
      octx.fillStyle = '#ffffff';
      octx.fillRect(0, 0, out.width, out.height);
      octx.drawImage(main, 0, 0);
      const link = document.createElement('a');
      link.download = `calcink-${Date.now()}.png`;
      link.href = out.toDataURL('image/png');
      link.click();
    };
  }, [exportRef]);

  // Debounced ML inference trigger
  useEffect(() => {
    clearTimeout(idleTimer.current);
    if (!workerRef?.current || strokes.length === 0) {
      clearPendingRef.current?.();
      return;
    }
    idleTimer.current = setTimeout(() => {
      // Precompute eraser bounding boxes so non-overlapping strokes skip point tests in O(1)
      const erasers = [];
      for (let idx = 0; idx < strokes.length; idx++) {
        const e = strokes[idx];
        if (e.tool === 'point-eraser' || e.tool === 'area-eraser') {
          const pad = e.tool === 'area-eraser' ? 12 : Math.max(10, (e.width || 10) / 2);
          erasers.push({ eraser: e, idx, bounds: getStrokeBoundsWithPad(e.points || [], pad) });
        }
      }

      // Process erasers chronologically: an eraser only affects pen strokes drawn BEFORE it
      const finalStrokes = [];
      for (let idx = 0; idx < strokes.length; idx++) {
        const s = strokes[idx];
        if (s.type !== 'freehand' || s.tool !== 'pen' || !s.points?.length) continue;

        const strokeBounds = erasers.length > 0 ? getStrokeBoundsWithPad(s.points, 0) : null;
        const laterErasers = erasers.filter(
          (e) => e.idx > idx && boundsOverlap(strokeBounds, e.bounds)
        );

        if (laterErasers.length === 0) {
          finalStrokes.push({ ...s, points: [...s.points] });
          continue;
        }

        let currentSplit = [];
        for (const p of s.points) {
          const isErased = laterErasers.some(({ eraser }) => isPointErased(p, eraser));

          if (isErased) {
            if (currentSplit.length > 0) {
              finalStrokes.push({ ...s, points: currentSplit });
              currentSplit = [];
            }
          } else {
            currentSplit.push(p);
          }
        }
        if (currentSplit.length > 0) {
          finalStrokes.push({ ...s, points: currentSplit });
        }
      }
      const validStrokes = finalStrokes;

      if (validStrokes.length === 0) {
        clearPendingRef.current?.();
        return;
      }

      const idRef = reqIdRef.current;
      const reqId = idRef ? ++idRef.current : Date.now();
      workerRef.current.postMessage({ 
        type: 'predict', 
        strokes: validStrokes,
        id: reqId 
      });
    }, 600); // Trigger 600ms after user stops drawing
    return () => clearTimeout(idleTimer.current);
  }, [strokes, workerRef]);

  // Wheel zoom around cursor
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    const handler = (e) => {
      e.preventDefault();
      const rect = main.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        const mx = (e.clientX - rect.left) / camRef.current.zoom + camRef.current.x;
        const my = (e.clientY - rect.top)  / camRef.current.zoom + camRef.current.y;
        const newZoom = Math.max(0.1, Math.min(5, camRef.current.zoom * (1 - e.deltaY * 0.001)));
        setCamera({
          zoom: newZoom,
          x: mx - (e.clientX - rect.left) / newZoom,
          y: my - (e.clientY - rect.top)  / newZoom,
        });
      } else {
        setCamera(prev => ({ ...prev, x: prev.x + e.deltaX/prev.zoom, y: prev.y + e.deltaY/prev.zoom }));
      }
    };
    main.addEventListener('wheel', handler, { passive: false });
    return () => main.removeEventListener('wheel', handler);
  }, [setCamera]);

  // Screen to world coordinate conversion
  const toWorld = (clientX, clientY) => {
    const rect = mainRef.current.getBoundingClientRect();
    return {
      x: (clientX - rect.left) / camRef.current.zoom + camRef.current.x,
      y: (clientY - rect.top)  / camRef.current.zoom + camRef.current.y,
    };
  };

  // Pointer handlers
  const onPointerDown = (e) => {
    e.currentTarget.setPointerCapture(e.pointerId);

    if (activeTool === 'hand') {
      setIsPanning(true);
      panStartRef.current = { cx: camRef.current.x, cy: camRef.current.y, px: e.clientX, py: e.clientY };
      return;
    }

    // Area eraser: start lasso
    if (activeTool === 'eraser' && eraserMode === 'area') {
      if (devMode && debugClusters.length > 0 && onSelectDebugCluster) {
      const rect = mainRef.current.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const cam = camRef.current;
      const hit = debugClusters.find((c) => {
        const bx = (c.bounds.minX - cam.x) * cam.zoom - 3;
        const by = Math.max(2, (c.bounds.minY - cam.y) * cam.zoom - 22);
        const bw = Math.max(60, c.bounds.width * cam.zoom + 6);
        return sx >= bx && sx <= bx + bw && sy >= by && sy <= by + 20;
      });
      if (hit) {
        onSelectDebugCluster(hit);
        return;
      }
    }

    setIsDrawing(true);
      const p = toWorld(e.clientX, e.clientY);
      lassoRef.current = [p];
      setLassoPoints([p]);
      return;
    }

    if (devMode && debugClusters.length > 0 && onSelectDebugCluster) {
      const rect = mainRef.current.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const cam = camRef.current;
      const hit = debugClusters.find((c) => {
        const bx = (c.bounds.minX - cam.x) * cam.zoom - 3;
        const by = Math.max(2, (c.bounds.minY - cam.y) * cam.zoom - 22);
        const bw = Math.max(60, c.bounds.width * cam.zoom + 6);
        return sx >= bx && sx <= bx + bw && sy >= by && sy <= by + 20;
      });
      if (hit) {
        onSelectDebugCluster(hit);
        return;
      }
    }

    setIsDrawing(true);
    const pos = toWorld(e.clientX, e.clientY);

    if (['pen','highlighter'].includes(activeTool) ||
        (activeTool === 'eraser' && eraserMode === 'point')) {
      const ns = {
        id: Date.now(),
        tool: activeTool === 'eraser' ? 'point-eraser' : activeTool,
        type: 'freehand',
        color: strokeColor,
        width: Number(strokeWidth),
        points: [pos],
      };
      curStrokeRef.current = ns;
      setCurrentStroke(ns);
    }
    if (activeTool === 'line') {
      const ns = { id: Date.now(), tool: 'line', type: 'line', lineSubtype, color: strokeColor, width: Number(strokeWidth), points: [pos, pos] };
      curStrokeRef.current = ns;
      setCurrentStroke(ns);
    }
    if (activeTool === 'shape') {
      const ns = { id: Date.now(), tool: 'shape', type: 'shape', shapeSubtype, color: strokeColor, width: Number(strokeWidth), points: [pos, pos] };
      curStrokeRef.current = ns;
      setCurrentStroke(ns);
    }
  };

  const onPointerMove = (e) => {
    if (isPanning) {
      const ps = panStartRef.current;
      setCamera(prev => ({
        ...prev,
        x: ps.cx - (e.clientX - ps.px) / prev.zoom,
        y: ps.cy - (e.clientY - ps.py) / prev.zoom,
      }));
      return;
    }
    if (!isDrawing) return;
    const pos = toWorld(e.clientX, e.clientY);

    // Area eraser lasso tracking
    if (activeTool === 'eraser' && eraserMode === 'area') {
      const next = [...lassoRef.current, pos];
      lassoRef.current = next;
      setLassoPoints([...next]);
      return;
    }

    // Stroke eraser
    if (activeTool === 'eraser' && eraserMode === 'stroke') {
      const threshold = Math.max(8, Number(strokeWidth)) ** 2;
      const next = strokesRef.current.filter(stroke => {
        if (stroke.tool === 'point-eraser' || stroke.tool === 'area-eraser') return true;
        if (stroke.type === 'shape') {
          const s = stroke.points[0], en = stroke.points[stroke.points.length-1];
          const edges = [[s,{x:en.x,y:s.y}],[{x:en.x,y:s.y},en],[en,{x:s.x,y:en.y}],[{x:s.x,y:en.y},s]];
          return !edges.some(([a,b]) => distToSegmentSq(pos,a,b) < threshold);
        }
        // Single-point stroke (a dot) — check distance to that one point directly
        if (stroke.points.length === 1) {
          const dx = pos.x - stroke.points[0].x;
          const dy = pos.y - stroke.points[0].y;
          return dx*dx + dy*dy >= threshold;
        }
        // Multi-point: segment distance check
        for (let i=0; i<stroke.points.length-1; i++) {
          if (distToSegmentSq(pos, stroke.points[i], stroke.points[i+1]) < threshold) return false;
        }
        return true;
      });
      if (next.length !== strokesRef.current.length) setStrokes(next);
      return;
    }

    setCurrentStroke(prev => {
      if (!prev) return prev;
      if (prev.type === 'line' || prev.type === 'shape') return { ...prev, points: [prev.points[0], pos] };
      return { ...prev, points: [...prev.points, pos] };
    });
  };

  const onPointerUp = (e) => {
    e.currentTarget.releasePointerCapture(e.pointerId);
    if (isPanning) { setIsPanning(false); return; }
    if (!isDrawing) return;
    setIsDrawing(false);

    // Commit area eraser lasso
    if (activeTool === 'eraser' && eraserMode === 'area') {
      const lasso = lassoRef.current;
      if (lasso.length > 2) {
        const erased = { id:Date.now(), tool:'area-eraser', type:'freehand', color:'', width:0, points:lasso };
        setStrokes([...strokesRef.current, erased]);
      }
      lassoRef.current = [];
      setLassoPoints([]);
      return;
    }

    const cs = curStrokeRef.current;
    if (cs && cs.points.length > 0) {
      setStrokes([...strokesRef.current, cs]);
    }
    curStrokeRef.current = null;
    setCurrentStroke(null);
  };

  // Dynamic tool cursor
  let cursor = 'crosshair';
  if (activeTool === 'hand') cursor = isPanning ? 'grabbing' : 'grab';
  if (activeTool === 'eraser') {
    if (eraserMode === 'area') {
      cursor = 'crosshair';
    } else {
      const px = Math.max(14, Number(strokeWidth) * 2);
      cursor = `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='${px}' height='${px}'><circle cx='${px/2}' cy='${px/2}' r='${px/2-1}' fill='rgba(255,255,255,0.4)' stroke='%23333' stroke-width='1.5' stroke-dasharray='3 2'/></svg>") ${px/2} ${px/2}, crosshair`;
    }
  }

  let bgClass = 'bg-plane';
  if (backgroundStyle === 'dots')  bgClass = 'bg-dots';
  if (backgroundStyle === 'lines') bgClass = 'bg-lines';

  return (
    <div
      className={`canvas-container ${bgClass}`}
      style={{
        backgroundPosition: `${-camera.x * camera.zoom}px ${-camera.y * camera.zoom}px`,
        backgroundSize: `${24 * camera.zoom}px ${24 * camera.zoom}px`,
        cursor,
      }}
    >
      <canvas
        ref={mainRef}
        style={{ touchAction:'none', display:'block' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      />
    </div>
  );
}