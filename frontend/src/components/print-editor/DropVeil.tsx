/** Подсказка поверх всего окна, пока файл держат над ним мышью. */
export function DropVeil({ text }: { text: string }) {
  return (
    <div
      role="status"
      className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border-4 border-dashed border-amber-400 bg-amber-50/90 p-6 text-center text-xl font-semibold text-amber-900"
    >
      {text}
    </div>
  );
}
