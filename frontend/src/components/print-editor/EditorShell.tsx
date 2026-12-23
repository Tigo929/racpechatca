import { useEffect, useState, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import { Download, FileImage, FolderOpen, Redo2, Undo2, X } from 'lucide-react';
import { getErrorMessage } from '../../utils/get-error-message';
import { btn } from './controls';
import { FolderPrompt } from './FolderPrompt';
import {
  allowWriting,
  canUseFolder,
  pickFolder,
  rememberedFolder,
  saveToOrderFolder,
  type Folder,
} from './order-folder';
import { PRINT_DPI, saveBlob } from './render';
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
  /** Папка заказа и имя готового файла без расширения. */
  output: { folder: string; name: string };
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
  output,
  ready,
  missing,
  renderPng,
  renderPdf,
  onToApproval,
  onClose,
  children,
}: Props) {
  const [busy, setBusy] = useState<'pdf' | 'png' | 'sheet' | null>(null);

  // Папка для готовых файлов: undefined — ещё вспоминаем.
  const [folder, setFolder] = useState<Folder | null | undefined>(undefined);
  /** Какой файл ждёт, пока человек выберет папку. */
  const [asking, setAsking] = useState<'pdf' | 'png' | null>(null);

  useEffect(() => {
    void rememberedFolder().then(setFolder);
  }, []);

  /**
   * Файл — в папку заказа. Не вышло (папку удалили, доступ не дали) — в
   * «Загрузки», как раньше: собранный макет не должен пропасть.
   */
  const deliver = async (
    kind: 'pdf' | 'png',
    blob: Blob,
    target: Folder | null,
  ) => {
    const file = `${output.name}.${kind}`;
    if (target) {
      try {
        const where = await saveToOrderFolder(
          target,
          output.folder,
          file,
          blob,
        );
        toast.success(`Сохранено: ${where}`);
        return;
      } catch {
        setFolder(null);
        toast.error('В папку не записалось, файл в «Загрузках»');
      }
    }
    saveBlob(blob, file);
  };

  /** Нажали PNG или PDF: сначала папка, потом сборка — она долгая. */
  const save = async (kind: 'pdf' | 'png') => {
    if (!canUseFolder()) return produce(kind, null);
    if (!folder) return setAsking(kind);
    const allowed = await allowWriting(folder).catch(() => false);
    if (!allowed) toast('Доступа к папке нет, файл будет в «Загрузках»');
    return produce(kind, allowed ? folder : null);
  };

  const choose = async (kind: 'pdf' | 'png' | null) => {
    setAsking(null);
    try {
      const picked = await pickFolder();
      if (!picked) return;
      setFolder(picked);
      if (kind) await produce(kind, picked);
      else toast.success(`Макеты будут в папке «${picked.name}»`);
    } catch (error) {
      toast.error(getErrorMessage(error, 'Папку выбрать не вышло'));
    }
  };

  const produce = async (
    kind: 'pdf' | 'png' | 'sheet',
    target: Folder | null = null,
  ) => {
    if (!ready) return;
    if (kind !== 'sheet' && missing) toast(missing);
    setBusy(kind);
    try {
      if (kind === 'pdf') await deliver(kind, await renderPdf(), target);
      else if (kind === 'png')
        await deliver(kind, await renderPng(PRINT_DPI), target);
      else await onToApproval(await renderPng(PRINT_DPI));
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
      {asking && (
        <FolderPrompt
          onPick={() => void choose(asking)}
          onDownload={() => {
            setAsking(null);
            void produce(asking, null);
          }}
          onClose={() => setAsking(null)}
        />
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
            onClick={() => void save('png')}
            disabled={!ready || busy !== null}
            title={`${PRINT_DPI} точек на дюйм, прозрачный фон${folder ? `. В папку «${folder.name}»` : ''}`}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-amber-600 disabled:opacity-50"
          >
            <Download size={15} aria-hidden="true" />
            {busy === 'png' ? 'Собираем…' : 'PNG'}
          </button>
          <button
            onClick={() => void save('pdf')}
            disabled={!ready || busy !== null}
            title={`Буквы кривыми, фото ${PRINT_DPI} точек на дюйм`}
            className={btn}
          >
            <Download size={15} aria-hidden="true" />
            {busy === 'pdf' ? 'Собираем…' : 'PDF'}
          </button>
          {folder && (
            <button
              onClick={() => void choose(null)}
              disabled={busy !== null}
              title={`Файлы ложатся в папку «${folder.name}». Нажмите, чтобы сменить`}
              aria-label="Сменить папку для макетов"
              className={btn}
            >
              <FolderOpen size={15} aria-hidden="true" />
            </button>
          )}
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
