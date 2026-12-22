import { useState } from 'react';
import type { MouseEvent } from 'react';
import type { EyesPhoto } from './eyes-state';

interface Point {
  x: number;
  y: number;
}

interface Props {
  photo: EyesPhoto;
  photoUrl: string;
  onDone: (first: Point, second: Point) => void;
  onCancel: () => void;
}

/**
 * Отметить зрачки двумя щелчками — вместо кадрирования в Photoshop.
 * Масштаб, наклон и место фото программа посчитает сама.
 */
export function EyesMarker({ photo, photoUrl, onDone, onCancel }: Props) {
  const [first, setFirst] = useState<Point | null>(null);

  const mark = (e: MouseEvent<HTMLImageElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const point = {
      x: ((e.clientX - box.left) / box.width) * photo.width,
      y: ((e.clientY - box.top) / box.height) * photo.height,
    };
    if (first) onDone(first, point);
    else setFirst(point);
  };

  return (
    <div
      role="dialog"
      aria-label="Отметьте глаза на фото"
      className="absolute inset-0 z-10 flex flex-col items-center gap-3 bg-neutral-900/95 p-4"
    >
      <div className="flex w-full flex-wrap items-center justify-center gap-3 text-white">
        <p className="text-base font-semibold">
          {first
            ? 'Теперь щёлкните по второму зрачку'
            : 'Щёлкните по одному зрачку, потом по другому'}
        </p>
        <button
          onClick={onCancel}
          className="rounded-lg border border-white/40 px-3 py-1.5 text-sm hover:bg-white/10"
        >
          Поставлю сам
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center">
        <div className="relative max-h-full">
          <img
            src={photoUrl}
            alt="Фото клиента"
            draggable={false}
            onClick={mark}
            className="block max-h-[78vh] max-w-full cursor-crosshair select-none"
          />
          {first && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-amber-400 bg-amber-400/30"
              style={{
                left: `${(first.x / photo.width) * 100}%`,
                top: `${(first.y / photo.height) * 100}%`,
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
