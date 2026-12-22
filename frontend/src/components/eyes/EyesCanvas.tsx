import { useEffect, useRef } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { MITER } from './eyes-export';
import {
  manualText,
  type Box,
  type EyesScene,
  type PlacedText,
} from './eyes-layout';
import {
  PHOTO_WINDOW,
  WINDOW_CENTER,
  keepCovered,
  zoomPhoto,
} from './eyes-photo';
import {
  SHEET,
  TEXT_KEYS,
  clampHeart,
  clampSize,
  clampStretch,
  type EyesState,
  type TextKey,
} from './eyes-state';

export type EyesTarget = TextKey | 'heart' | 'photo';

type Mode = 'move' | 'size' | 'stretch';

interface Drag {
  mode: Mode;
  target: EyesTarget;
  from: { x: number; y: number };
  state: EyesState;
  /** Размещение на момент захвата: от него считаются все движения. */
  placed: PlacedText | undefined;
  heart: Box;
  moved: boolean;
}

interface Props {
  state: EyesState;
  scene: EyesScene;
  photoUrl: string | null;
  selected: EyesTarget | null;
  onSelect: (target: EyesTarget | null) => void;
  /** Зовётся один раз перед началом правки — здесь снимается шаг отмены. */
  onBeforeChange: () => void;
  onChange: (state: EyesState) => void;
}

const HANDLE = 13;
/** Меньше этого — дрогнула рука, а не перетаскивание. */
const DEAD_ZONE = 1.5;

/**
 * Холст редактора.
 *
 * Рисует ровно те же кривые, что уйдут в файл. Мышью: потянуть надпись —
 * передвинуть, угол — изменить размер, бок — растянуть буквы, фото —
 * подвинуть, колесо над фото — приблизить.
 */
export function EyesCanvas({
  state,
  scene,
  photoUrl,
  selected,
  onSelect,
  onBeforeChange,
  onChange,
}: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const color = state.ink === 'white' ? '#ffffff' : '#000000';
  const { photo } = state;

  const point = (e: { clientX: number; clientY: number }) => {
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      matrix.inverse(),
    );
    return { x: p.x, y: p.y };
  };

  const start = (e: ReactPointerEvent, target: EyesTarget, mode: Mode) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    svg.current?.setPointerCapture(e.pointerId);
    onSelect(target);
    drag.current = {
      mode,
      target,
      from: point(e),
      state,
      placed:
        target === 'heart' || target === 'photo'
          ? undefined
          : scene.texts[target],
      heart: scene.heart,
      moved: false,
    };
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
    onChange(dragged(d, p, dx, dy));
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
      if (!photo) return;
      const p = point(e);
      const inside =
        p.x >= PHOTO_WINDOW.x &&
        p.x <= PHOTO_WINDOW.x + PHOTO_WINDOW.w &&
        p.y >= PHOTO_WINDOW.y &&
        p.y <= PHOTO_WINDOW.y + PHOTO_WINDOW.h;
      if (!inside) return;
      e.preventDefault();
      // Прокрутка — десятки событий подряд, а шаг отмены нужен один.
      if (e.timeStamp - lastWheel.current > 600) onBeforeChange();
      lastWheel.current = e.timeStamp;
      onChange({
        ...state,
        photo: zoomPhoto(photo, photo.scale * Math.exp(-e.deltaY / 900)),
      });
    };
  });
  useEffect(() => {
    const node = svg.current;
    if (!node) return;
    const listener = (e: WheelEvent) => wheel.current(e);
    node.addEventListener('wheel', listener, { passive: false });
    return () => node.removeEventListener('wheel', listener);
  }, []);

  const frame =
    selected === 'heart'
      ? scene.heart
      : selected && selected !== 'photo'
        ? scene.texts[selected]?.box
        : null;

  return (
    <svg
      ref={svg}
      viewBox={`-14 -14 ${SHEET.width + 28} ${SHEET.height + 28}`}
      role="img"
      aria-label="Макет «Глаза»"
      className={`w-full touch-none select-none rounded-xl ${
        state.ink === 'white' ? 'bg-neutral-900' : 'bg-white ring-1 ring-gray-200'
      }`}
      onPointerDown={() => onSelect(null)}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <defs>
        <clipPath id="eyes-window">
          <rect
            x={PHOTO_WINDOW.x}
            y={PHOTO_WINDOW.y}
            width={PHOTO_WINDOW.w}
            height={PHOTO_WINDOW.h}
          />
        </clipPath>
      </defs>

      <g
        clipPath="url(#eyes-window)"
        onPointerDown={(e) => photo && start(e, 'photo', 'move')}
        className={photo ? 'cursor-move' : undefined}
      >
        <rect
          x={PHOTO_WINDOW.x}
          y={PHOTO_WINDOW.y}
          width={PHOTO_WINDOW.w}
          height={PHOTO_WINDOW.h}
          fill="#9ca3af"
          opacity={photo ? 0 : 0.35}
        />
        {photo && photoUrl ? (
          <image
            href={photoUrl}
            width={photo.width}
            height={photo.height}
            preserveAspectRatio="none"
            transform={[
              `translate(${WINDOW_CENTER.x + photo.x} ${WINDOW_CENTER.y + photo.y})`,
              `rotate(${photo.rotation})`,
              `scale(${photo.scale})`,
              `translate(${-photo.width / 2} ${-photo.height / 2})`,
            ].join(' ')}
            style={photo.gray ? { filter: 'grayscale(1)' } : undefined}
          />
        ) : (
          <text
            x={WINDOW_CENTER.x}
            y={WINDOW_CENTER.y + 50}
            textAnchor="middle"
            fontSize={24}
            fill={color}
          >
            {photo ? 'Фото загружается…' : 'Здесь будет фото глаз'}
          </text>
        )}
      </g>

      <g pointerEvents="none" fill={color}>
        {scene.shapes.map((shape) => (
          <path
            key={shape.id}
            d={shape.d}
            {...(shape.stroke
              ? {
                  fill: 'none',
                  stroke: color,
                  strokeWidth: shape.stroke,
                  strokeMiterlimit: MITER,
                }
              : {})}
          />
        ))}
      </g>

      {/* Невидимые поля захвата: попасть мышью в саму букву трудно. */}
      {TEXT_KEYS.map((key) => {
        const box = scene.texts[key]?.box;
        return box ? (
          <Grip key={key} box={box} onDown={(e) => start(e, key, 'move')} />
        ) : null;
      })}
      <Grip box={scene.heart} onDown={(e) => start(e, 'heart', 'move')} />

      {frame && selected && selected !== 'photo' && (
        <g>
          <rect
            x={frame.x - 4}
            y={frame.y - 4}
            width={frame.w + 8}
            height={frame.h + 8}
            fill="none"
            stroke="#f59e0b"
            strokeWidth={1.5}
            strokeDasharray="6 4"
            pointerEvents="none"
          />
          <Handle
            x={frame.x - 4}
            y={frame.y - 4}
            title="Размер"
            cursor="nwse-resize"
            onDown={(e) => start(e, selected, 'size')}
          />
          {selected !== 'heart' && (
            <Handle
              x={frame.x - 4}
              y={frame.y + frame.h / 2}
              title="Ширина букв"
              cursor="ew-resize"
              round
              onDown={(e) => start(e, selected, 'stretch')}
            />
          )}
          {selected === 'phrase' && (
            <>
              <Handle
                x={frame.x + frame.w + 4}
                y={frame.y - 4}
                title="Размер"
                cursor="nesw-resize"
                onDown={(e) => start(e, selected, 'size')}
              />
              <Handle
                x={frame.x + frame.w + 4}
                y={frame.y + frame.h / 2}
                title="Ширина букв"
                cursor="ew-resize"
                round
                onDown={(e) => start(e, selected, 'stretch')}
              />
            </>
          )}
        </g>
      )}
      {selected === 'photo' && photo && (
        <rect
          x={PHOTO_WINDOW.x}
          y={PHOTO_WINDOW.y}
          width={PHOTO_WINDOW.w}
          height={PHOTO_WINDOW.h}
          fill="none"
          stroke="#f59e0b"
          strokeWidth={2}
          strokeDasharray="8 5"
          pointerEvents="none"
        />
      )}
    </svg>
  );
}

function dragged(
  d: Drag,
  p: { x: number; y: number },
  dx: number,
  dy: number,
): EyesState {
  const { state, target } = d;
  if (target === 'photo') {
    if (!state.photo) return state;
    const { photo } = state;
    return {
      ...state,
      photo: keepCovered({ ...photo, x: photo.x + dx, y: photo.y + dy }),
    };
  }
  if (target === 'heart') {
    const center = {
      x: d.heart.x + d.heart.w / 2,
      y: d.heart.y + d.heart.h / 2,
    };
    const heart =
      d.mode === 'size'
        ? {
            ...center,
            scale: clampHeart(
              state.heart.scale *
                ratio(center.x - p.x, center.x - d.from.x),
            ),
          }
        : { x: center.x + dx, y: center.y + dy, scale: state.heart.scale };
    return { ...state, heart: { auto: false, ...heart } };
  }

  const text = manualText(state[target], d.placed);
  if (d.mode === 'move')
    return { ...state, [target]: { ...text, x: text.x + dx, y: text.y + dy } };
  // Опора — середина фразы или правый край имени и даты: она остаётся на месте.
  const k = ratio(Math.abs(text.x - p.x), Math.abs(text.x - d.from.x));
  return {
    ...state,
    [target]:
      d.mode === 'size'
        ? { ...text, size: clampSize(text.size * k) }
        : { ...text, stretch: clampStretch(text.stretch * k) },
  };
}

function ratio(now: number, was: number): number {
  return was > 0 ? Math.max(0.05, now / was) : 1;
}

function Grip({
  box,
  onDown,
}: {
  box: Box;
  onDown: (e: ReactPointerEvent) => void;
}) {
  return (
    <rect
      x={box.x - 4}
      y={box.y - 4}
      width={box.w + 8}
      height={box.h + 8}
      fill="transparent"
      className="cursor-move"
      onPointerDown={onDown}
    />
  );
}

function Handle({
  x,
  y,
  title,
  cursor,
  round = false,
  onDown,
}: {
  x: number;
  y: number;
  title: string;
  cursor: string;
  round?: boolean;
  onDown: (e: ReactPointerEvent) => void;
}) {
  return (
    <rect
      x={x - HANDLE / 2}
      y={y - HANDLE / 2}
      width={HANDLE}
      height={HANDLE}
      rx={round ? HANDLE / 2 : 2}
      fill="#ffffff"
      stroke="#f59e0b"
      strokeWidth={2}
      style={{ cursor }}
      onPointerDown={onDown}
    >
      <title>{title}</title>
    </rect>
  );
}
