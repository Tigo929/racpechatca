import { RotateCcw, RotateCw } from 'lucide-react';
import { Slider, btn } from './controls';
import {
  photoDpi,
  photoQuality,
  placePhoto,
  rotatePhoto,
  zoomPhoto,
  type PhotoWindow,
  type PlacedPhoto,
} from './photo-window';

const QUALITY = {
  good: ['text-emerald-700', 'Фото чёткое, для печати хватает'],
  fair: ['text-amber-700', 'Фото среднее — вблизи будет чуть мягким'],
  poor: ['text-red-700', 'Фото слабое — попросите у клиента снимок крупнее'],
} as const;

/** Крупнее, наклон, поворот — и хватит ли снимка на печать. */
export function PhotoTools<P extends PlacedPhoto>({
  photo,
  window,
  grayLabel,
  onStart,
  onChange,
}: {
  photo: P;
  window: PhotoWindow;
  /** Галочка для одного фото из нескольких; весь макет меняет GrayButton. */
  grayLabel?: string;
  onStart: () => void;
  onChange: (photo: P) => void;
}) {
  const smallest = placePhoto(photo.width, photo.height, window).scale;
  const dpi = photoDpi(photo);
  const [tone, verdict] = QUALITY[photoQuality(dpi)];
  return (
    <>
      <Slider
        label="Крупнее"
        value={(photo.scale / smallest) * 100}
        min={100}
        max={1000}
        unit="%"
        onStart={onStart}
        onChange={(v) =>
          onChange(zoomPhoto(photo, (smallest * v) / 100, window))
        }
      />
      <Slider
        label="Наклон"
        value={photo.rotation}
        min={-180}
        max={180}
        step={0.5}
        unit="°"
        onStart={onStart}
        onChange={(v) => onChange(rotatePhoto(photo, v, window))}
      />
      <div className="flex flex-wrap items-center gap-2">
        {([-90, 90] as const).map((turn) => (
          <button
            key={turn}
            onClick={() => {
              onStart();
              onChange(rotatePhoto(photo, photo.rotation + turn, window));
            }}
            aria-label={turn < 0 ? 'Повернуть влево' : 'Повернуть вправо'}
            className={btn}
          >
            {turn < 0 ? <RotateCcw size={14} /> : <RotateCw size={14} />}
          </button>
        ))}
        {grayLabel && (
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={photo.gray}
              onChange={(e) => {
                onStart();
                onChange({ ...photo, gray: e.target.checked });
              }}
              className="h-4 w-4 rounded border-gray-300 accent-amber-500"
            />
            {grayLabel}
          </label>
        )}
      </div>
      <p className={`text-xs ${tone}`}>
        {verdict} · {dpi} точек на дюйм
      </p>
    </>
  );
}
