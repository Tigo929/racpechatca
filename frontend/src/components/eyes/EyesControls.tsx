import type { ReactNode } from 'react';
import {
  EYES_WEIGHTS,
  clampSize,
  clampStretch,
  clampTracking,
  type EyesText,
  type EyesWeight,
} from './eyes-state';

export const field =
  'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500';
export const btn =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50';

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

/** Одна надпись: текст, начертание, размер, ширина букв. */
export function TextCard({
  title,
  placeholder,
  multiline = false,
  spec,
  shown,
  active,
  onFocus,
  onStart,
  onText,
  onWeight,
  onTune,
  onAuto,
}: {
  title: string;
  placeholder: string;
  multiline?: boolean;
  spec: EyesText;
  /** Что стоит на макете сейчас — у автоподгонки это не то же, что в spec. */
  shown: { size: number; stretch: number };
  active: boolean;
  onFocus: () => void;
  onStart: () => void;
  onText: (text: string) => void;
  onWeight: (weight: EyesWeight) => void;
  onTune: (patch: Partial<EyesText>) => void;
  onAuto: () => void;
}) {
  const input = {
    'aria-label': title,
    placeholder,
    value: spec.text,
    maxLength: 200,
    onFocus: onStart,
    className: field,
  };
  return (
    <Card
      title={title}
      active={active}
      onFocus={onFocus}
      aside={
        spec.auto ? (
          <span className="text-xs text-emerald-700">вписано само</span>
        ) : (
          <button
            onClick={onAuto}
            className="text-xs font-medium text-amber-700 underline-offset-2 hover:underline"
          >
            Вписать само
          </button>
        )
      }
    >
      {multiline ? (
        <textarea
          {...input}
          rows={2}
          onChange={(e) => onText(e.target.value)}
        />
      ) : (
        <input {...input} onChange={(e) => onText(e.target.value)} />
      )}
      {spec.text.trim() !== '' && (
        <>
          <label className="grid grid-cols-[84px_1fr] items-center gap-2 text-xs text-gray-600">
            <span>Начертание</span>
            <select
              aria-label={`${title}: начертание`}
              className={`${field} py-1.5`}
              value={spec.weight}
              onChange={(e) => {
                onStart();
                onWeight(e.target.value as EyesWeight);
              }}
            >
              {EYES_WEIGHTS.map((weight) => (
                <option key={weight.value} value={weight.value}>
                  {weight.label}
                </option>
              ))}
            </select>
          </label>
          <Slider
            label="Размер"
            value={shown.size}
            min={10}
            max={200}
            step={0.5}
            onStart={onStart}
            onChange={(size) => onTune({ size: clampSize(size) })}
          />
          <Slider
            label="Ширина букв"
            value={shown.stretch * 100}
            min={30}
            max={200}
            unit="%"
            onStart={onStart}
            onChange={(v) => onTune({ stretch: clampStretch(v / 100) })}
          />
          <Slider
            label="Между букв"
            value={spec.tracking}
            min={-50}
            max={200}
            step={5}
            onStart={onStart}
            onChange={(v) => onTune({ tracking: clampTracking(v) })}
          />
        </>
      )}
    </Card>
  );
}
