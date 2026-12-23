import { useEffect } from 'react';

interface Keys {
  onEscape: () => void;
  undo: () => void;
  redo: () => void;
  /** Стрелки двигают выбранное; null — двигать нечего. */
  onArrow: ((dx: number, dy: number) => void) | null;
  /** Перед первым шагом стрелки — чтобы вся протяжка отменялась разом. */
  remember: () => void;
}

/** Клавиши редактора: Esc, Ctrl+Z, Ctrl+Shift+Z и стрелки (с Shift — крупнее). */
export function useEditorKeys({
  onEscape,
  undo,
  redo,
  onArrow,
  remember,
}: Keys) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onEscape();
        return;
      }
      const typing =
        e.target instanceof HTMLElement &&
        e.target.closest('input, textarea, select') !== null;
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (typing || !e.key.startsWith('Arrow') || !onArrow) return;
      e.preventDefault();
      if (!e.repeat) remember();
      const step = e.shiftKey ? 10 : 1;
      onArrow(
        e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
        e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0,
      );
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onArrow, onEscape, redo, remember, undo]);
}
