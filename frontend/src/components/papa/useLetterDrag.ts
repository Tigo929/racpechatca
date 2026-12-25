import { useState } from 'react';
import type { DragEvent } from 'react';
import { letterAt } from './papa-state';

/**
 * Фото берут мышью за миниатюру и бросают на другую букву — на миниатюру или
 * прямо в макете, — и снимки меняются местами.
 *
 * Своё перетаскивание с приёмом файлов (useFileDrop) не путается: файлов в
 * нём нет, поэтому миниатюру тянут за кнопку, а не за саму картинку — её
 * браузер подал бы как файл, и фото загрузилось бы второй раз.
 */
export function useLetterDrag(onSwap: (from: number, to: number) => void) {
  const [from, setFrom] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const reset = () => {
    setFrom(null);
    setOver(null);
  };
  return {
    from,
    /** Над какой буквой держат фото; своя буква не считается. */
    over: over === from ? null : over,
    /** На миниатюру. */
    source: (index: number, enabled: boolean) => ({
      draggable: enabled,
      onDragStart: (e: DragEvent) => {
        e.dataTransfer.effectAllowed = 'move';
        // Без данных Firefox перетаскивание не начинает.
        e.dataTransfer.setData('text/plain', String(index + 1));
        setFrom(index);
      },
      onDragEnd: reset,
    }),
    /** На общую область с миниатюрами и макетом. */
    area: {
      onDragOver: (e: DragEvent) => {
        if (from === null) return;
        const target = letterAt(e.target);
        setOver(target);
        if (target === null) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      },
      onDrop: (e: DragEvent) => {
        if (from === null) return;
        e.preventDefault();
        const target = letterAt(e.target);
        reset();
        if (target !== null && target !== from) onSwap(from, target);
      },
    },
  };
}
