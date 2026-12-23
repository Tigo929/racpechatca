import { Card, Slider, field } from '../print-editor/controls';
import {
  EYES_WEIGHTS,
  clampSize,
  clampStretch,
  clampTracking,
  type EyesText,
  type EyesWeight,
} from './eyes-state';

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
