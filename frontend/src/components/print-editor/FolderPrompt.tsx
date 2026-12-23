import { FolderOpen, X } from 'lucide-react';
import { btn } from './controls';

/** Первое сохранение: объясняем, зачем браузер сейчас спросит папку. */
export function FolderPrompt({
  onPick,
  onDownload,
  onClose,
}: {
  onPick: () => void;
  onDownload: () => void;
  onClose: () => void;
}) {
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/40 p-4">
      <div
        role="dialog"
        aria-label="Куда сохранять макеты"
        className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-base font-semibold text-gray-900">
            Куда сохранять макеты
          </h3>
          <button
            onClick={onClose}
            aria-label="Отмена"
            className="text-gray-400 hover:text-gray-600"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <p className="text-sm text-gray-600">
          Выберите папку один раз, например «Макеты» на рабочем столе. Дальше
          CRM сама создаст в ней папку с номером заказа и положит туда файл с
          тем же номером.
        </p>
        <p className="text-xs text-gray-500">
          Сам рабочий стол браузер выбрать не даёт, только папку на нём. Когда
          спросит доступ, выберите вариант «при каждом посещении»: больше не
          спросит.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            autoFocus
            onClick={onPick}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-amber-600"
          >
            <FolderOpen size={15} aria-hidden="true" />
            Выбрать папку
          </button>
          <button onClick={onDownload} className={btn}>
            Просто скачать
          </button>
        </div>
      </div>
    </div>
  );
}
