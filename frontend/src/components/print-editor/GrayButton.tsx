import { Contrast } from 'lucide-react';

/**
 * Одна кнопка на весь макет: все его фото чёрно-белые или снова цветные.
 * Надписи и цвет краски не трогает.
 */
export function GrayButton({
  photos,
  onStart,
  onChange,
}: {
  photos: readonly ({ gray: boolean } | null)[];
  /** Зовётся перед правкой — здесь снимается шаг отмены. */
  onStart: () => void;
  onChange: (gray: boolean) => void;
}) {
  const own = photos.filter((photo) => photo !== null);
  // Часть фото уже чёрно-белая — нажатие доделывает остальные.
  const gray = own.length > 0 && own.every((photo) => photo.gray);
  const many = photos.length > 1;
  return (
    <button
      type="button"
      disabled={own.length === 0}
      title={own.length === 0 ? 'Сначала загрузите фото' : undefined}
      onClick={() => {
        onStart();
        onChange(!gray);
      }}
      className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50 ${
        gray
          ? 'bg-amber-500 text-white hover:bg-amber-600'
          : 'bg-gray-100 text-gray-800 hover:bg-gray-200'
      }`}
    >
      <Contrast size={16} aria-hidden="true" />
      {gray
        ? 'Вернуть цвет фото'
        : `Сделать фото ${many ? 'чёрно-белыми' : 'чёрно-белым'}`}
    </button>
  );
}
