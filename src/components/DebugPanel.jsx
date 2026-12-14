import { useMemo } from 'react';

const SYMBOLS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '+', '-', '*', '/', '=', '.', '(', ')'];

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx];
}

export default function DebugPanel({
  selectedCluster,
  onClearSelection,
  onSaveLabel,
  dataset,
  onClearDataset,
  onExportDataset,
  onRunEval,
  evalPredictions,
  timings,
}) {
  const latencyStats = useMemo(() => {
    const seg = timings.map((t) => t.segmentMs);
    const cls = timings.map((t) => t.classifyMs);
    return {
      count: timings.length,
      segMed: percentile(seg, 0.5).toFixed(2),
      segP95: percentile(seg, 0.95).toFixed(2),
      clsMed: percentile(cls, 0.5).toFixed(2),
      clsP95: percentile(cls, 0.95).toFixed(2),
    };
  }, [timings]);

  const countsByLabel = useMemo(() => {
    const counts = {};
    for (const item of dataset) {
      counts[item.label] = (counts[item.label] || 0) + 1;
    }
    return counts;
  }, [dataset]);

  const evalReport = useMemo(() => {
    if (!evalPredictions || evalPredictions.length === 0) return null;
    let correct = 0;
    const labelsSet = new Set();
    const matrix = {};

    for (const p of evalPredictions) {
      labelsSet.add(p.label);
      labelsSet.add(p.predicted);
      if (p.label === p.predicted) correct++;
      if (!matrix[p.label]) matrix[p.label] = {};
      matrix[p.label][p.predicted] = (matrix[p.label][p.predicted] || 0) + 1;
    }

    const labels = Array.from(labelsSet).sort();
    const metrics = labels
      .filter((lbl) => evalPredictions.some((p) => p.label === lbl))
      .map((lbl) => {
        const tp = matrix[lbl]?.[lbl] || 0;
        const actualTotal = evalPredictions.filter((p) => p.label === lbl).length;
        const predTotal = evalPredictions.filter((p) => p.predicted === lbl).length;
        return {
          label: lbl,
          support: actualTotal,
          precision: predTotal ? ((tp / predTotal) * 100).toFixed(0) : '0',
          recall: actualTotal ? ((tp / actualTotal) * 100).toFixed(0) : '0',
        };
      });

    return {
      total: evalPredictions.length,
      accuracy: ((correct / evalPredictions.length) * 100).toFixed(1),
      labels,
      matrix,
      metrics,
    };
  }, [evalPredictions]);

  return (
    <div
      style={{
        position: 'absolute',
        bottom: '16px',
        right: '16px',
        zIndex: 110,
        width: '360px',
        maxHeight: '72vh',
        overflowY: 'auto',
        background: '#111827',
        color: '#f9fafb',
        borderRadius: '12px',
        padding: '12px 14px',
        fontFamily: 'monospace',
        fontSize: '12px',
        boxShadow: '0 8px 24px rgba(0,0,0,0.28)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
        <strong>DEV / EVAL (?dev=1)</strong>
        <span style={{ color: '#9ca3af' }}>Blue=Op Green=Digit Red=Rej</span>
      </div>

      {/* Latency */}
      <div style={{ background: '#1f2937', padding: '8px', borderRadius: '8px', marginBottom: '8px' }}>
        <div><strong>Latency ({latencyStats.count} runs)</strong></div>
        <div>Segment: med {latencyStats.segMed}ms | p95 {latencyStats.segP95}ms</div>
        <div>Classify: med {latencyStats.clsMed}ms | p95 {latencyStats.clsP95}ms</div>
      </div>

      {/* Cluster Labeler */}
      <div style={{ background: '#1f2937', padding: '8px', borderRadius: '8px', marginBottom: '8px' }}>
        <div style={{ marginBottom: '4px' }}>
          <strong>Labeler:</strong>{' '}
          {selectedCluster
            ? `Predicted "${selectedCluster.symbol}" (${Math.round((selectedCluster.confidence ?? 1) * 100)}%)`
            : 'Click any cluster tag on canvas'}
        </div>
        {selectedCluster && (
          <div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: '6px' }}>
              {SYMBOLS.map((sym) => (
                <button
                  key={sym}
                  onClick={() => onSaveLabel(selectedCluster, sym)}
                  style={{
                    padding: '2px 7px',
                    borderRadius: '4px',
                    border: '1px solid #4b5563',
                    background: sym === selectedCluster.symbol ? '#16a34a' : '#374151',
                    color: '#fff',
                    cursor: 'pointer',
                  }}
                >
                  {sym}
                </button>
              ))}
            </div>
            <button
              onClick={onClearSelection}
              style={{ fontSize: '11px', color: '#9ca3af', background: 'none', border: 'none', cursor: 'pointer' }}
            >
              Cancel
            </button>
          </div>
        )}
      </div>

      {/* Confirmed Dataset & Eval Actions */}
      <div style={{ background: '#1f2937', padding: '8px', borderRadius: '8px', marginBottom: '8px' }}>
        <div style={{ marginBottom: '6px' }}>
          <strong>Confirmed Dataset ({dataset.length} samples)</strong>
        </div>
        <div style={{ color: '#d1d5db', marginBottom: '6px', wordBreak: 'break-word' }}>
          {Object.keys(countsByLabel).length === 0
            ? 'No confirmed samples yet.'
            : Object.entries(countsByLabel)
                .map(([k, v]) => `${k}:${v}`)
                .join('  ')}
        </div>
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          <button
            onClick={onRunEval}
            disabled={dataset.length === 0}
            style={{ padding: '4px 8px', borderRadius: '5px', background: '#2563eb', color: '#fff', border: 'none', cursor: 'pointer' }}
          >
            Run Eval
          </button>
          <button
            onClick={onExportDataset}
            disabled={dataset.length === 0}
            style={{ padding: '4px 8px', borderRadius: '5px', background: '#374151', color: '#fff', border: 'none', cursor: 'pointer' }}
          >
            Export JSON
          </button>
          <button
            onClick={onClearDataset}
            disabled={dataset.length === 0}
            style={{ padding: '4px 8px', borderRadius: '5px', background: '#7f1d1d', color: '#fff', border: 'none', cursor: 'pointer' }}
          >
            Clear
          </button>
        </div>
      </div>

      {/* Eval Results & Confusion Matrix */}
      {evalReport && (
        <div style={{ background: '#1f2937', padding: '8px', borderRadius: '8px' }}>
          <div style={{ marginBottom: '6px' }}>
            <strong>Eval Accuracy: {evalReport.accuracy}% ({evalReport.total} samples)</strong>
          </div>
          <div style={{ marginBottom: '6px' }}>
            {evalReport.metrics.map((m) => (
              <div key={m.label}>
                {m.label} (n={m.support}): P={m.precision}% R={m.recall}%
              </div>
            ))}
          </div>
          <div style={{ overflowX: 'auto' }}>
            <strong>Confusion Matrix (rows=true, cols=pred)</strong>
            <table style={{ borderCollapse: 'collapse', marginTop: '4px', fontSize: '10px' }}>
              <thead>
                <tr>
                  <th style={{ padding: '2px 4px', border: '1px solid #374151' }}></th>
                  {evalReport.labels.map((l) => (
                    <th key={l} style={{ padding: '2px 4px', border: '1px solid #374151' }}>{l}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {evalReport.labels.map((row) => (
                  <tr key={row}>
                    <td style={{ padding: '2px 4px', border: '1px solid #374151', fontWeight: 'bold' }}>{row}</td>
                    {evalReport.labels.map((col) => {
                      const val = evalReport.matrix[row]?.[col] || 0;
                      return (
                        <td
                          key={col}
                          style={{
                            padding: '2px 4px',
                            border: '1px solid #374151',
                            background: row === col && val > 0 ? '#14532d' : val > 0 ? '#7f1d1d' : 'transparent',
                            textAlign: 'center',
                          }}
                        >
                          {val || '.'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
