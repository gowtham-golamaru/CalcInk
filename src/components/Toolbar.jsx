import React from 'react';
import {
  Menu, Undo, Redo, Trash2, Hand,
  PenTool, Highlighter, Eraser, Minus,
  ZoomIn, ZoomOut, Download
} from 'lucide-react';
import './Toolbar.css';

// Color palettes
const PEN_COLORS = [
  '#111827','#374151','#dc2626','#ea580c','#d97706',
  '#16a34a','#2563eb','#7c3aed','#db2777','#0891b2','#65a30d','#9f1239'
];
const HIGHLIGHTER_COLORS = ['#fef08a','#bbf7d0','#bfdbfe','#fbcfe8','#fde68a','#a5f3fc'];

// Line sub-type options
const LINE_SUBTYPES = [
  { id: 'straight',     label: 'Straight Line',     dash: []        },
  { id: 'dotted',       label: 'Dotted Line',        dash: [2, 6]   },
  { id: 'dashed',       label: 'Dashed Line',        dash: [10, 6]  },
  { id: 'dash-dot',     label: 'Dash-Dot',           dash: [10,4,2,4]},
  { id: 'double',       label: 'Double Line',        dash: []       }, 
  { id: 'arrow',        label: 'Arrow →',            dash: []       },
  { id: 'double-arrow', label: 'Double Arrow ↔',     dash: []       },
  { id: 'arc',          label: 'Arc / Curve',        dash: []       },
];

// Shape sub-type options
const SHAPE_SUBTYPES = [
  { id: 'rectangle',        label: 'Rectangle'          },
  { id: 'rounded-rect',     label: 'Rounded Rectangle'  },
  { id: 'circle',           label: 'Circle'             },
  { id: 'oval',             label: 'Oval / Ellipse'     },
  { id: 'triangle',         label: 'Triangle'           },
  { id: 'right-triangle',   label: 'Right Triangle'     },
  { id: 'diamond',          label: 'Diamond'            },
  { id: 'hexagon',          label: 'Hexagon'            },
  { id: 'star',             label: 'Star'               },
  { id: 'parallelogram',    label: 'Parallelogram'      },
];

// Tool panel visibility config
const DEFAULT_CONFIG = { showColors:false, showThickness:false, showEraserModes:false, showLineTypes:false, showShapeTypes:false, maxThickness:15, colors:[] };
const TOOL_CONFIG = {
  pen:         { showColors:true,  showThickness:true,  showEraserModes:false, showLineTypes:false, showShapeTypes:false, maxThickness:20, colors:PEN_COLORS },
  highlighter: { showColors:true,  showThickness:true,  showEraserModes:false, showLineTypes:false, showShapeTypes:false, maxThickness:40, colors:HIGHLIGHTER_COLORS },
  line:        { showColors:true,  showThickness:true,  showEraserModes:false, showLineTypes:true,  showShapeTypes:false, maxThickness:15, colors:PEN_COLORS },
  shape:       { showColors:true,  showThickness:true,  showEraserModes:false, showLineTypes:false, showShapeTypes:true,  maxThickness:15, colors:PEN_COLORS },
  eraser:      { showColors:false, showThickness:true,  showEraserModes:true,  showLineTypes:false, showShapeTypes:false, maxThickness:60, colors:[] },
};

// Sidebar tools list
const TOOLS = [
  { id: 'hand',        icon: Hand,        label: 'Pan',        shortcut: 'H' },
  { id: 'pen',         icon: PenTool,     label: 'Pen',        shortcut: 'P' },
  { id: 'highlighter', icon: Highlighter, label: 'Highlighter',shortcut: 'L' },
  { id: 'eraser',      icon: Eraser,      label: 'Eraser',     shortcut: 'E' },
  { id: 'line',        icon: Minus,       label: 'Lines',      shortcut: 'V' },
  { id: 'shape',       icon: null,        label: 'Shapes',     shortcut: 'S' },
];

const BG_OPTIONS = [
  { id:'plane', label:'Plain' },
  { id:'dots',  label:'Dots'  },
  { id:'lines', label:'Lines' },
];

// Shapes icon SVG
function ShapesIcon({ size = 17 }) {
  const s = size;
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      {/* rect top-left */}
      <rect x="1" y="1" width="8" height="6" rx="1"/>
      {/* circle top-right */}
      <circle cx="19" cy="4" r="3.5"/>
      {/* triangle bottom-center */}
      <polygon points="12,13 7,21 17,21"/>
      {/* diamond bottom-right */}
      <polygon points="20,13 23,17 20,21 17,17"/>
    </svg>
  );
}

export default function Toolbar({
  onClear, canClear, onExportPng, undo, redo, canUndo, canRedo,
  backgroundStyle, setBackgroundStyle,
  activeTool, setActiveTool,
  strokeColor, setStrokeColor,
  strokeWidth, setStrokeWidth,
  eraserMode, setEraserMode,
  lineSubtype, setLineSubtype,
  shapeSubtype, setShapeSubtype,
  camera, setCamera,
  isSidebarOpen, setIsSidebarOpen,
  devMode = false, onToggleDevMode,
}) {
  const config = TOOL_CONFIG[activeTool] ?? DEFAULT_CONFIG;

  const handleToolSelect = (tool) => {
    setActiveTool(tool);
    if (['pen','line','shape'].includes(tool) && !PEN_COLORS.includes(strokeColor)) setStrokeColor(PEN_COLORS[0]);
    if (tool === 'highlighter' && !HIGHLIGHTER_COLORS.includes(strokeColor)) setStrokeColor(HIGHLIGHTER_COLORS[0]);
  };

  return (
    <>
      {/* Docked left sidebar */}
      {isSidebarOpen && (
        <div className="docked-sidebar">
          <div className="sidebar-header">
            <span className="sidebar-logo">CalcInk</span>
          </div>

          {/* Tools */}
          <div className="sidebar-section">
            <span className="sidebar-label">TOOLS</span>
            <div className="tool-list">
              {TOOLS.map(({ id, icon: Icon, label, shortcut }) => (
                <button
                  key={id}
                  className={`tool-row-btn ${activeTool === id ? 'active' : ''}`}
                  onClick={() => handleToolSelect(id)}
                  title={`${label} (${shortcut})`}
                >
                  {id === 'shape' ? <ShapesIcon size={17} /> : <Icon size={17} />}
                  <span>{label}</span>
                  <kbd>{shortcut}</kbd>
                </button>
              ))}
            </div>
          </div>

          {/* Properties */}
          {(config.showColors || config.showThickness || config.showEraserModes || config.showLineTypes || config.showShapeTypes) && (
            <div className="sidebar-section">
              <span className="sidebar-label">PROPERTIES</span>

              {/* Line sub-types */}
              {config.showLineTypes && (
                <div className="subtype-list">
                  {LINE_SUBTYPES.map(lt => (
                    <button
                      key={lt.id}
                      className={`subtype-btn ${lineSubtype === lt.id ? 'active' : ''}`}
                      onClick={() => setLineSubtype(lt.id)}
                    >
                      {lt.label}
                    </button>
                  ))}
                </div>
              )}

              {/* Shape sub-types */}
              {config.showShapeTypes && (
                <div className="subtype-list">
                  {SHAPE_SUBTYPES.map(st => (
                    <button
                      key={st.id}
                      className={`subtype-btn ${shapeSubtype === st.id ? 'active' : ''}`}
                      onClick={() => setShapeSubtype(st.id)}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              )}

              {/* Eraser modes */}
              {config.showEraserModes && (
                <div className="eraser-modes">
                  {[
                    { id:'stroke', icon:'〜', label:'Stroke Eraser' },
                    { id:'point',  icon:'◎', label:'Point Eraser'  },
                    { id:'area',   icon:'⬡', label:'Area Lasso'    },
                  ].map(m => (
                    <button
                      key={m.id}
                      className={`eraser-mode-btn ${eraserMode === m.id ? 'active' : ''}`}
                      onClick={() => setEraserMode(m.id)}
                    >
                      <span className="eraser-icon">{m.icon}</span> {m.label}
                    </button>
                  ))}
                </div>
              )}

              {/* Thickness */}
              {config.showThickness && (
                <div className="prop-row">
                  <label>Size <strong>{strokeWidth}</strong></label>
                  <div className="slider-with-dot">
                    <input
                      type="range" min="1" max={config.maxThickness}
                      value={strokeWidth}
                      onChange={e => setStrokeWidth(Number(e.target.value))}
                    />
                    <div
                      className="size-dot"
                      style={{
                        width:  `${Math.min(strokeWidth * 2, 32)}px`,
                        height: `${Math.min(strokeWidth * 2, 32)}px`,
                        backgroundColor: config.showColors ? (strokeColor || '#111') : '#6b7280',
                      }}
                    />
                  </div>
                </div>
              )}

              {/* Color palette */}
              {config.showColors && (
                <div className="prop-row">
                  <label>Color</label>
                  <div className="color-grid">
                    {config.colors.map(c => (
                      <button
                        key={c}
                        className={`color-swatch ${strokeColor === c ? 'selected' : ''}`}
                        style={{ backgroundColor: c }}
                        onClick={() => setStrokeColor(c)}
                        title={c}
                      />
                    ))}
                  </div>
                  <div className="custom-color-row">
                    <label>Custom</label>
                    <input type="color" value={strokeColor} onChange={e => setStrokeColor(e.target.value)} className="color-picker-input" />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Background */}
          <div className="sidebar-section">
            <span className="sidebar-label">BACKGROUND</span>
            <div className="bg-options">
              {BG_OPTIONS.map(opt => (
                <button key={opt.id} className={`bg-btn ${backgroundStyle === opt.id ? 'active' : ''}`} onClick={() => setBackgroundStyle(opt.id)}>
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Footer */}
          <div className="sidebar-footer">
            <button className="icon-btn" onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)"><Undo size={18}/></button>
            <button className="icon-btn" onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)"><Redo size={18}/></button>
            <button className="icon-btn" onClick={onExportPng} title="Export PNG"><Download size={18}/></button>
            <button className="icon-btn danger" onClick={onClear} disabled={!canClear} title="Clear All"><Trash2 size={18}/></button>
            <button
              type="button"
              onClick={onToggleDevMode}
              title="Toggle Dev / Eval Overlay (?dev=1)"
              style={{
                marginLeft: 'auto',
                padding: '4px 9px',
                borderRadius: '6px',
                border: `1px solid ${devMode ? '#4f46e5' : '#e5e7eb'}`,
                background: devMode ? '#eef2ff' : '#f9fafb',
                color: devMode ? '#4f46e5' : '#6b7280',
                fontFamily: 'monospace',
                fontSize: '11px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              DEV
            </button>
          </div>
        </div>
      )}

      {/* Sidebar toggle */}
      <button
        className="hamburger-btn"
        onClick={() => setIsSidebarOpen(o => !o)}
        title="Toggle Sidebar"
        style={{ left: isSidebarOpen ? '272px' : '12px' }}
      >
        <Menu size={18}/>
      </button>

      {/* Zoom controls */}
      <div className="zoom-bar">
        <button className="icon-btn" onClick={() => setCamera(p => ({ ...p, zoom: Math.max(0.1, +( p.zoom - 0.1).toFixed(1)) }))}><ZoomOut size={16}/></button>
        <span className="zoom-pct">{Math.round(camera.zoom * 100)}%</span>
        <button className="icon-btn" onClick={() => setCamera(p => ({ ...p, zoom: Math.min(5, +(p.zoom + 0.1).toFixed(1)) }))}><ZoomIn size={16}/></button>
        <button className="icon-btn" onClick={() => setCamera({ x:0, y:0, zoom:1 })} title="Reset View" style={{fontSize:'16px'}}>⌂</button>
      </div>
    </>
  );
}
