/**
 * Какой лак на холсте: глянцевый или матовый.
 *
 * Лак в заказ сам не попадает — его отмечают галочкой. Отметили, значит,
 * глянцевый: такой просят почти всегда. Матовый выбирают здесь. Вид уходит
 * подрядчику словами, чтобы он не переспрашивал.
 */
export function VarnishKind({
  matte,
  onChange,
}: {
  matte: boolean;
  onChange: (matte: boolean) => void;
}) {
  return (
    <div className="flex gap-1" role="group" aria-label="Вид лака">
      {(
        [
          [false, 'Глянцевый'],
          [true, 'Матовый'],
        ] as const
      ).map(([value, label]) => (
        <button
          key={label}
          type="button"
          aria-pressed={matte === value}
          onClick={() => onChange(value)}
          className={`rounded-md border px-2 py-1 text-xs transition-colors ${
            matte === value
              ? 'border-cyan-500 bg-cyan-50 font-medium text-cyan-800'
              : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
