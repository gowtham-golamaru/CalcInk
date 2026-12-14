import { useState, useCallback, useEffect, useRef } from 'react';

const STORAGE_KEY = 'calcink_strokes';

export default function useHistory(initialStrokes = []) {
  const [state, setState] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return { history: [parsed], index: 0 };
        }
      }
    } catch {
      // ignore storage errors
    }
    return { history: [initialStrokes], index: 0 };
  });

  const debounceRef = useRef(null);

  // Debounced localStorage save
  useEffect(() => {
    const current = state.history[state.index];
    if (!current) return;
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      try {
        if (current.length === 0) {
          localStorage.removeItem(STORAGE_KEY);
        } else {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
        }
      } catch {
        // ignore storage errors
      }
    }, 300);
    return () => clearTimeout(debounceRef.current);
  }, [state]);

  const addAction = useCallback((newStrokesOrUpdater) => {
    setState((prev) => {
      const currentStrokes = prev.history[prev.index];
      const newStrokes =
        typeof newStrokesOrUpdater === 'function'
          ? newStrokesOrUpdater(currentStrokes)
          : newStrokesOrUpdater;

      if (!Array.isArray(newStrokes)) return prev;

      const slice = prev.history.slice(0, prev.index + 1);
      return {
        history: [...slice, newStrokes],
        index: prev.index + 1,
      };
    });
  }, []);

  const undo = useCallback(() => {
    setState((prev) => ({
      ...prev,
      index: Math.max(0, prev.index - 1),
    }));
  }, []);

  const redo = useCallback(() => {
    setState((prev) => ({
      ...prev,
      index: Math.min(prev.history.length - 1, prev.index + 1),
    }));
  }, []);

  const clear = useCallback(() => {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    addAction([]);
  }, [addAction]);

  return {
    strokes: state.history[state.index] || [],
    setStrokes: addAction,
    undo,
    redo,
    clear,
    canUndo: state.index > 0,
    canRedo: state.index < state.history.length - 1,
  };
}
