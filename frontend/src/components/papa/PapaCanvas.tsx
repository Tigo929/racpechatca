import { useEffect, useRef } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  keepCovered,
  photoTransform,
  zoomPhoto,
} from '../print-editor/photo-window';
import { LETTERS, SHEET, WORD_LABEL } from './papa-letters';
import {
  letterAt,
  setLetter,
  type LetterPhoto,
  type PapaState,
} from './papa-state';

interface Props {
  state: PapaState;
  /** Адреса снимков по номеру фото. */
  urls: Record<string, string>;
  /** Буквы, в которые сейчас грузится фото. */
  loading: readonly number[];
  /** Белая футболка — светлый фон: видно, не сливается ли с ней фото. */
  light: boolean;
  selected: number | null;
  onSelect: (index: number | null) => void;
  /** Щелчок по пустой букве — выбрать для неё файл. */
  onPick: (index: number) => void;
  onBeforeChange: () => void;
  onChange: (state: PapaState) => void;
}

/** Меньше этого — дрогнула рука, а не перетаскивание. */
const DEAD_ZONE = 1.5;

/**
 * Холст макета «Папа»: те же буквы, что уйдут в файл. Фото внутри буквы
 * тянут мышью, колесо приближает. У выбранной буквы бледно видно весь
 * снимок — понятно, что осталось за краем.
 */
export function PapaCanvas({
  state,
  urls,
  loading,
  light,
  selected,
  onSelect,
  onPick,
  onBeforeChange,
  onChange,
}: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{
    index: number;
    from: { x: number; y: number };
    photo: LetterPhoto;
    moved: boolean;
  } | null>(null);
  const letters = LETTERS[state.word];

  const point = (e: { clientX: number; clientY: number }) => {
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      matrix.inverse(),
    );
    return { x: p.x, y: p.y };
  };

  const start = (e: ReactPointerEvent, index: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    onSelect(index);
    const photo = state.letters[index];
    if (!photo) return;
    svg.current?.setPointerCapture(e.pointerId);
    drag.current = { index, from: point(e), photo, moved: false };
  };

  const move = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = point(e);
    const dx = p.x - d.from.x;
    const dy = p.y - d.from.y;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < DEAD_ZONE) return;
      d.moved = true;
      onBeforeChange();
    }
    onChange(
      setLetter(
        state,
        d.index,
        keepCovered(
          { ...d.photo, x: d.photo.x + dx, y: d.photo.y + dy },
          letters[d.index].window,
        ),
      ),
    );
  };

  const end = () => {
    drag.current = null;
  };

  /*
   * Колесо слушаем напрямую: React вешает его «пассивным», и страница
   * уезжала бы вместе с приближением фото.
   */
  const wheel = useRef<(e: WheelEvent) => void>(() => undefined);
  const lastWheel = useRef(0);
  useEffect(() => {
    wheel.current = (e) => {
      const index = letterAt(e.target);
      const photo = index === null ? null : state.letters[index];
      if (index === null || !photo) return;
      e.preventDefault();
      // Прокрутка — десятки событий подряд, а шаг отмены нужен один.
      if (e.timeStamp - lastWheel.current > 600) onBeforeChange();
      lastWheel.current = e.timeStamp;
      onSelect(index);
      onChange(
        setLetter(
          state,
          index,
          zoomPhoto(
            photo,
            photo.scale * Math.exp(-e.deltaY / 900),
            letters[index].window,
          ),
        ),
      );
    };
  });
  useEffect(() => {
    const node = svg.current;
    if (!node) return;
    const listener = (e: WheelEvent) => wheel.current(e);
    node.addEventListener('wheel', listener, { passive: false });
    return () => node.removeEventListener('wheel', listener);
  }, []);

  const picture = (photo: LetterPhoto, index: number) => (
    <image
      href={urls[photo.photoId]}
      width={photo.width}
      height={photo.height}
      preserveAspectRatio="none"
      transform={photoTransform(photo, letters[index].window)}
      style={photo.gray ? { filter: 'grayscale(1)' } : undefined}
    />
  );
  const chosen = selected === null ? null : state.letters[selected];

  return (
    <svg
      ref={svg}
      viewBox={`-20 -20 ${SHEET.width + 40} ${SHEET.height + 40}`}
      role="img"
      aria-label={`Макет «${WORD_LABEL[state.word]}»`}
      className={`w-full touch-none select-none rounded-xl ${
        light ? 'bg-white ring-1 ring-gray-200' : 'bg-neutral-900'
      }`}
      onPointerDown={() => onSelect(null)}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <defs>
        {letters.map((letter, i) => (
          <clipPath key={i} id={`papa-letter-${i}`}>
            <path d={letter.d} />
          </clipPath>
        ))}
      </defs>

      {chosen && selected !== null && urls[chosen.photoId] && (
        <g opacity={0.22} pointerEvents="none">
          {picture(chosen, selected)}
        </g>
      )}

      {letters.map((letter, i) => {
        const photo = state.letters[i];
        const { window: box } = letter;
        const shown = photo && urls[photo.photoId];
        return (
          <g
            key={i}
            data-letter={i}
            onPointerDown={(e) => start(e, i)}
            onClick={() => !photo && !loading.includes(i) && onPick(i)}
            className={photo ? 'cursor-move' : 'cursor-pointer'}
          >
            {shown ? (
              <g clipPath={`url(#papa-letter-${i})`}>
                {/* Под фото — глухая подложка: иначе сквозь него видно бледный снимок. */}
                <path d={letter.d} fill={light ? '#ffffff' : '#171717'} />
                {picture(photo, i)}
              </g>
            ) : (
              <>
                <path d={letter.d} fill={light ? '#d1d5db' : '#525252'} />
                <text
                  x={box.x + box.w / 2}
                  y={box.y + box.h * 0.42}
                  textAnchor="middle"
                  fontSize={20}
                  fill={light ? '#374151' : '#ffffff'}
                >
                  {photo || loading.includes(i)
                    ? 'Загружаем…'
                    : `Фото ${i + 1}`}
                </text>
              </>
            )}
            {selected === i && (
              <path
                d={letter.d}
                fill="none"
                stroke="#f59e0b"
                strokeWidth={2.5}
                strokeDasharray="8 5"
                pointerEvents="none"
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}
