import { useState, type ReactNode } from 'react';
import { MAX_MM, MIN_MM, cmToMm, mmToCm } from '../../utils/approval-geometry';

export const field =
  'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500';
export const btn =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50';

/** Пустое место под файл: и кнопка, и цель для перетаскивания. */
export const dropBox =
  'flex w-full cursor-pointer flex-col items-center gap-1.5 rounded-lg border-2 border-dashed border-gray-300 bg-white px-3 py-6 text-center text-sm font-medium text-gray-700 transition-colors hover:border-amber-400 hover:bg-amber-50';

export function Card({
  title,
  active,
  aside,
  onFocus,
  children,
}: {
  title: string;
  active: boolean;
  aside?: ReactNode;
  onFocus: () => void;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      onPointerDown={onFocus}
      onFocus={onFocus}
      className={`space-y-2.5 rounded-xl border p-3 transition-colors ${
        active ? 'border-amber-400 bg-amber-50/50' : 'border-gray-200'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  onStart,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onStart: () => void;
  onChange: (value: number) => void;
}) {
  const shown = Math.round(value / step) * step;
  return (
    <label className="grid grid-cols-[84px_1fr_52px] items-center gap-2 text-xs text-gray-600">
      <span>{label}</span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={shown}
        onPointerDown={onStart}
        onKeyDown={(e) => e.key.startsWith('Arrow') && !e.repeat && onStart()}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-amber-500"
      />
      <span className="text-right tabular-nums text-gray-500">
        {Number(shown.toFixed(1)).toLocaleString('ru-RU')}
        {unit}
      </span>
    </label>
  );
}

const cmText = (mm: number) => String(mmToCm(mm)).replace('.', ',');

/**
 * Поле размера в сантиметрах. Значение применяется по уходу из поля, а не на
 * каждое нажатие: иначе «28» по дороге успевает побывать двойкой и принт
 * прыгает.
 */
export function CmField({
  label,
  valueMm,
  onCommit,
}: {
  label: string;
  valueMm: number;
  onCommit: (mm: number) => void;
}) {
  const [text, setText] = useState(cmText(valueMm));
  // Размер меняют не только этим полем — ещё и углом принта на листе согласования.
  // Подстраиваемся прямо в рендере: эффект здесь дал бы лишний проход и
  // мигание старым числом.
  const [shownMm, setShownMm] = useState(valueMm);
  if (shownMm !== valueMm) {
    setShownMm(valueMm);
    setText(cmText(valueMm));
  }

  const commit = () => {
    const cm = Number(text.replace(',', '.'));
    if (!Number.isFinite(cm) || cm <= 0) {
      setText(cmText(valueMm));
      return;
    }
    const mm = Math.min(MAX_MM, Math.max(MIN_MM, cmToMm(cm)));
    if (mm !== valueMm) onCommit(mm);
    setText(cmText(mm));
  };

  return (
    <label className="block">
      <span className="text-sm font-medium text-gray-700">{label}</span>
      <input
        type="text"
        inputMode="decimal"
        className={`mt-1 ${field}`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
    </label>
  );
}
