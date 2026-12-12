import { useState, useCallback, useEffect, useRef } from 'react';

export default function useHistory(initialStrokes = []) {
  // Use a single state object to avoid race conditions between history and index
  const [state, setState] = useState({
    history: [initialStrokes],
    index: 0
  });
  
  const debounceRef = useRef(null);

  // Load from localStorage on mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem('calcink_strokes');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setState({ history: [parsed], index: 0 });
        }
      }
    } catch (e) {}
  }, []);

  // Debounced localStorage save
  useEffect(() => {
    const current = state.history[state.index];
    if (!current) return;
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      try { localStorage.setItem('calcink_strokes', JSON.stringify(current)); } catch (e) {}
    }, 500);
    return () => clearTimeout(debounceRef.current);
  }, [state]);

  const addAction = useCallback((newStrokesOrUpdater) => {
    setState(prev => {
      const currentStrokes = prev.history[prev.index];
      let newStrokes = typeof newStrokesOrUpdater === 'function' 
        ? newStrokesOrUpdater(currentStrokes) 
        : newStrokesOrUpdater;
        
      if (!Array.isArray(newStrokes)) return prev;
      
      const slice = prev.history.slice(0, prev.index + 1);
      return {
        history: [...slice, newStrokes],
        index: prev.index + 1
      };
    });
  }, []);

  const undo = useCallback(() => {
    setState(prev => ({
      ...prev,
      index: Math.max(0, prev.index - 1)
    }));
  }, []);
  
  const redo = useCallback(() => {
    setState(prev => ({
      ...prev,
      index: Math.min(prev.history.length - 1, prev.index + 1)
    }));
  }, []);

  const clear = useCallback(() => addAction([]), [addAction]);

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
