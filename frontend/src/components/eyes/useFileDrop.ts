import { useState } from 'react';
import type { DragEvent } from 'react';

const hasFile = (e: DragEvent) => e.dataTransfer.types.includes('Files');

/**
 * Приём файла, брошенного мышью.
 *
 * Вешается на всё окно, а не на маленькую рамку: промахнись человек мимо
 * рамки — браузер открыл бы фото вместо страницы, и редактор пропал бы.
 */
export function useFileDrop(onFile: (file: File) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    handlers: {
      onDragOver: (e: DragEvent) => {
        if (!hasFile(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setOver(true);
      },
      onDragLeave: (e: DragEvent) => {
        // Переход между кнопками внутри окна — ещё не уход из него.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setOver(false);
      },
      onDrop: (e: DragEvent) => {
        if (!hasFile(e)) return;
        e.preventDefault();
        setOver(false);
        const file = e.dataTransfer.files[0];
        if (file) onFile(file);
      },
    },
  };
}
