import { useEffect, useState } from 'react';
import type { DragEvent } from 'react';

const hasFile = (e: DragEvent) => e.dataTransfer.types.includes('Files');

/**
 * Приём файлов, брошенных мышью. Второй довод — над чем их отпустили.
 *
 * Вешается на всё окно, а не на маленькую рамку: промахнись человек мимо
 * рамки — браузер открыл бы фото вместо страницы, и редактор пропал бы.
 */
export function useFileDrop(onFiles: (files: File[], over: Element) => void) {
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
        const files = Array.from(e.dataTransfer.files);
        if (files.length > 0) onFiles(files, e.target as Element);
      },
    },
  };
}

/**
 * Файл, брошенный мимо, браузер открыл бы вместо страницы. Для мест, где
 * приёмник занимает не всё окно, такой промах просто гасим.
 */
export function useDropGuard() {
  useEffect(() => {
    const ignore = (e: globalThis.DragEvent) => {
      if (e.defaultPrevented || !e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'none';
    };
    window.addEventListener('dragover', ignore);
    window.addEventListener('drop', ignore);
    return () => {
      window.removeEventListener('dragover', ignore);
      window.removeEventListener('drop', ignore);
    };
  }, []);
}
