import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { getErrorMessage } from '../../utils/get-error-message';
import { FolderPrompt } from './FolderPrompt';
import {
  allowWriting,
  canUseFolder,
  pickFolder,
  rememberedFolder,
  saveToOrderFolder,
  type Folder,
} from './order-folder';
import { saveBlob } from './render';

interface PrintFile {
  /** Имя без расширения. */
  name: string;
  kind: 'pdf' | 'png';
  render: () => Promise<Blob>;
}

export type PrintFiles = ReturnType<typeof usePrintFiles>;

/** Готовые файлы макета: PNG и PDF в папку заказа. */
export function usePrintFiles(orderFolder: string) {
  /** Что сейчас собирается: у заказа с двумя принтами кнопок по две. */
  const [busy, setBusy] = useState<{
    name: string;
    kind: 'pdf' | 'png' | 'sheet';
  } | null>(null);
  // Папка для готовых файлов: undefined — ещё вспоминаем.
  const [folder, setFolder] = useState<Folder | null | undefined>(undefined);
  /** Какой файл ждёт, пока человек выберет папку. */
  const [asking, setAsking] = useState<PrintFile | null>(null);

  useEffect(() => {
    void rememberedFolder().then(setFolder);
  }, []);

  /** Долгое дело под кнопкой: пока идёт, остальные кнопки ждут. */
  const run = async (
    name: string,
    kind: 'pdf' | 'png' | 'sheet',
    job: () => Promise<void>,
  ) => {
    setBusy({ name, kind });
    try {
      await job();
    } catch (error) {
      toast.error(getErrorMessage(error, 'Не удалось собрать файл'));
    } finally {
      setBusy(null);
    }
  };

  /**
   * Файл — в папку заказа. Не вышло (папку удалили, доступ не дали) — в
   * «Загрузки», как раньше: собранный макет не должен пропасть.
   */
  const produce = ({ name, kind, render }: PrintFile, target: Folder | null) =>
    run(name, kind, async () => {
      const blob = await render();
      const file = `${name}.${kind}`;
      if (target) {
        try {
          const where = await saveToOrderFolder(
            target,
            orderFolder,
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
    });

  /** Нажали PNG или PDF: сначала папка, потом сборка — она долгая. */
  const save = async (file: PrintFile) => {
    if (!canUseFolder()) return produce(file, null);
    if (!folder) return setAsking(file);
    const allowed = await allowWriting(folder).catch(() => false);
    if (!allowed) toast('Доступа к папке нет, файл будет в «Загрузках»');
    return produce(file, allowed ? folder : null);
  };

  /** Выбрать папку — для файла, который ждёт, или просто сменить. */
  const choose = async (file: PrintFile | null = null) => {
    setAsking(null);
    try {
      const picked = await pickFolder();
      if (!picked) return;
      setFolder(picked);
      if (file) await produce(file, picked);
      else toast.success(`Макеты будут в папке «${picked.name}»`);
    } catch (error) {
      toast.error(getErrorMessage(error, 'Папку выбрать не вышло'));
    }
  };

  return {
    folder,
    busy,
    run,
    save,
    changeFolder: () => void choose(),
    /** Окно с вопросом о папке — поверх всего экрана. */
    prompt: asking && (
      <FolderPrompt
        onPick={() => void choose(asking)}
        onDownload={() => {
          setAsking(null);
          void produce(asking, null);
        }}
        onClose={() => setAsking(null)}
      />
    ),
  };
}
