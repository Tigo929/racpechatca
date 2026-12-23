import { useState, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import { Download, FileImage, Redo2, Undo2, X } from 'lucide-react';
import { getErrorMessage } from '../../utils/get-error-message';
import { btn } from './controls';
import { PRINT_DPI, SHEET_DPI, saveBlob } from './render';
import type { useFileDrop } from './useFileDrop';

interface Props {
  /** «Глаза», «Папа» — в заголовок. */
  design: string;
  orderNumber: string;
  /** Подпись позиции: «Чёрный · M». */
  itemLabel: string | null;
  /** «28,8 × 24,8 см». */
  size: string;
  /** Кнопка «Запросить данные у клиента». */
  ask: ReactNode;
  history: {
    undo: () => void;
    redo: () => void;
    canUndo: boolean;
    canRedo: boolean;
    saving: boolean;
  };
  drop: ReturnType<typeof useFileDrop>;
  dropText: string;
  /** Имя готового файла без расширения. */
  fileName: string;
  /** Всё загрузилось, файл собрать можно. */
  ready: boolean;
  /** Чего не хватает; null — макет полный. На согласование уходит только он. */
  missing: string | null;
  renderPng: (dpi: number) => Promise<Blob>;
  renderPdf: () => Promise<Blob>;
  /** Отдаёт готовую картинку на лист согласования. */
  onToApproval: (png: Blob) => Promise<void>;
  onClose: () => void;
  children: ReactNode;
}

/** Окно редактора макета: шапка с кнопками, приём файлов, готовые PNG и PDF. */
export function EditorShell({
  design,
  orderNumber,
  itemLabel,
  size,
  ask,
  history,
  drop,
  dropText,
  fileName,
  ready,
  missing,
  renderPng,
  renderPdf,
  onToApproval,
  onClose,
  children,
}: Props) {
  const [busy, setBusy] = useState<'pdf' | 'png' | 'sheet' | null>(null);

  const produce = async (kind: 'pdf' | 'png' | 'sheet') => {
    if (!ready) return;
    if (kind !== 'sheet' && missing) toast(missing);
    setBusy(kind);
    try {
      if (kind === 'pdf') saveBlob(await renderPdf(), `${fileName}.pdf`);
      else if (kind === 'png')
        saveBlob(await renderPng(PRINT_DPI), `${fileName}.png`);
      else await onToApproval(await renderPng(SHEET_DPI));
    } catch (error) {
      toast.error(getErrorMessage(error, 'Не удалось собрать файл'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-label={`Макет «${design}», заказ ${orderNumber}`}
      className="fixed inset-0 z-[60] flex flex-col bg-white"
      {...drop.handlers}
    >
      {drop.over && (
        <div
          role="status"
          className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border-4 border-dashed border-amber-400 bg-amber-50/90 text-xl font-semibold text-amber-900"
        >
          {dropText}
        </div>
      )}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-4 py-2.5 sm:px-6">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold text-gray-900">
            Макет «{design}» · заказ № {orderNumber}
          </h2>
          <p className="text-xs text-gray-500">
            {itemLabel && `${itemLabel} · `}
            {size} · {history.saving ? 'сохраняется…' : 'сохраняется сам'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {ask}
          <button
            onClick={history.undo}
            disabled={!history.canUndo}
            title="Отменить (Ctrl+Z)"
            aria-label="Отменить"
            className={btn}
          >
            <Undo2 size={15} aria-hidden="true" />
          </button>
          <button
            onClick={history.redo}
            disabled={!history.canRedo}
            title="Повторить (Ctrl+Shift+Z)"
            aria-label="Повторить"
            className={btn}
          >
            <Redo2 size={15} aria-hidden="true" />
          </button>
          <button
            onClick={() => void produce('png')}
            disabled={!ready || busy !== null}
            title="600 точек на дюйм, прозрачный фон"
            className={btn}
          >
            <Download size={15} aria-hidden="true" />
            {busy === 'png' ? 'Собираем…' : 'PNG'}
          </button>
          <button
            onClick={() => void produce('pdf')}
            disabled={!ready || busy !== null}
            title="Буквы кривыми, фото в полном качестве"
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-amber-600 disabled:opacity-50"
          >
            <Download size={15} aria-hidden="true" />
            {busy === 'pdf' ? 'Собираем…' : 'PDF'}
          </button>
          <button
            onClick={() => void produce('sheet')}
            disabled={!ready || missing !== null || busy !== null}
            title={
              missing
                ? 'Сначала загрузите фото'
                : 'Поставить макет на футболку и открыть лист согласования'
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
          >
            <FileImage size={15} aria-hidden="true" />
            {busy === 'sheet' ? 'Ставим…' : 'В согласование'}
          </button>
          <button
            onClick={onClose}
            aria-label="Закрыть"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
          >
            <X size={22} aria-hidden="true" />
          </button>
        </div>
      </header>
      <div className="relative min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}
