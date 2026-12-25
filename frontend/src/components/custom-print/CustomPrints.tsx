import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Download, FileImage, ImageUp, Trash2, Upload } from 'lucide-react';
import { eyesLayoutsApi, type EyesLayout } from '../../api/eyesLayouts';
import { useBlobUrl } from '../../hooks/useBlobUrl';
import type { EnumApprovalSide, ItemTshirt } from '../../types/index';
import { positionLabel } from '../../utils/approval-coverage';
import {
  QUALITY_LABEL,
  estimateDpi,
  mmToCm,
  printQuality,
} from '../../utils/approval-geometry';
import { getErrorMessage } from '../../utils/get-error-message';
import { AskClientButton } from '../print-editor/AskClientButton';
import { CmField, btn, dropBox } from '../print-editor/controls';
import { PHOTO_TYPES, photoProblem } from '../print-editor/photo-files';
import { useDropGuard, useFileDrop } from '../print-editor/useFileDrop';
import { layoutsKey } from '../print-editor/useLayoutEditor';
import { usePrintFiles, type PrintFiles } from '../print-editor/usePrintFiles';
import { renderPrintPdf, renderPrintPng } from './print-file';
import {
  DEFAULT_LONG_MM,
  longFrom,
  parseCustomPrint,
  printSides,
  printSizeMm,
  type CustomPrint,
} from './print-size';

/** Готовый принт для листа согласования. */
export interface ReadyPrint {
  item: ItemTshirt;
  side: EnumApprovalSide;
  sheet: { widthMm: number; heightMm: number };
  image: Blob;
  name: string;
}

interface Props {
  orderId: string;
  /** Папка заказа для готовых файлов. */
  folder: string;
  items: ItemTshirt[];
  rowsOf: (item: ItemTshirt) => EyesLayout[];
  nameOf: (row: EyesLayout) => string;
  onRemove: (id: string) => void;
  onToApproval: (print: ReadyPrint) => Promise<void>;
}

/**
 * Принт клиента: фото в карточку — и файл готов.
 *
 * Редактора нет намеренно (25.12.2026, просьба владельца): каждый раз он
 * открывал программу, подгонял сантиметры и сохранял заново. Фото само
 * встаёт на 28,5 см по длинной стороне, размер правят здесь же.
 */
export function CustomPrints(props: Props) {
  const files = usePrintFiles(props.folder);
  useDropGuard();

  const slots = props.items.flatMap((item) => {
    const rows = props.rowsOf(item);
    const sides = printSides(item);
    return sides.map((side) => ({
      item,
      side,
      row:
        sides.length === 1
          ? rows[0]
          : rows.find((row) => parseCustomPrint(row.state).side === side),
    }));
  });

  return (
    <div className="space-y-2 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
      {files.prompt}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="inline-flex items-center gap-2 text-sm font-semibold text-amber-900">
          <ImageUp size={16} aria-hidden="true" />
          Принт клиента
        </p>
        <AskClientButton orderId={props.orderId} kind="custom" />
      </div>
      {slots.map(({ item, side, row }) => (
        <PrintSlot
          key={`${item.id}-${side}`}
          {...props}
          files={files}
          item={item}
          side={side}
          row={row}
          title={
            slots.length > 1
              ? `${positionLabel(item)}, ${side === 'BACK' ? 'на спине' : 'спереди'}`
              : null
          }
        />
      ))}
    </div>
  );
}

function PrintSlot({
  orderId,
  files,
  item,
  side,
  row,
  title,
  nameOf,
  onRemove,
  onToApproval,
}: Omit<Props, 'items' | 'rowsOf' | 'folder'> & {
  files: PrintFiles;
  item: ItemTshirt;
  side: EnumApprovalSide;
  row: EyesLayout | undefined;
  title: string | null;
}) {
  const qc = useQueryClient();
  const put = (next: EyesLayout) =>
    qc.setQueryData<EyesLayout[]>(layoutsKey(orderId), (rows = []) =>
      rows.some((r) => r.id === next.id)
        ? rows.map((r) => (r.id === next.id ? next : r))
        : [...rows, next],
    );

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      let target = row;
      if (!target) {
        const { id } = await eyesLayoutsApi.create(orderId, 'custom', item.id);
        const fresh: CustomPrint = { longMm: DEFAULT_LONG_MM, side };
        target = await eyesLayoutsApi.save(id, fresh);
        put(target);
      }
      return eyesLayoutsApi.uploadPhoto(target.id, file);
    },
    onSuccess: put,
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Фото не загрузилось')),
  });

  const sizeMutation = useMutation({
    mutationFn: (next: EyesLayout) =>
      eyesLayoutsApi.save(next.id, next.state as CustomPrint),
    onError: (error) => {
      void qc.invalidateQueries({ queryKey: layoutsKey(orderId) });
      toast.error(getErrorMessage(error, 'Размер не сохранился'));
    },
  });

  const takePhoto = (file: File) => {
    if (uploadMutation.isPending) return;
    const problem = photoProblem(file);
    if (problem) toast.error(problem);
    else uploadMutation.mutate(file);
  };
  const drop = useFileDrop(([file]) => takePhoto(file));

  const photoUrl = useBlobUrl(
    row?.photoFile ? `${row.id}:${row.photoFile}` : null,
    () => eyesLayoutsApi.fetchPhoto(row!.id),
  );

  const input = (
    <input
      type="file"
      accept={PHOTO_TYPES.join(',')}
      className="sr-only"
      disabled={uploadMutation.isPending}
      onChange={(e) => {
        const file = e.target.files?.[0];
        if (file) takePhoto(file);
        e.target.value = '';
      }}
    />
  );
  const heading = title && (
    <p className="text-sm font-medium text-gray-900">{title}</p>
  );
  const lit = drop.over ? 'ring-4 ring-amber-400' : '';

  if (!row?.photoFile || !row.photoWidth || !row.photoHeight) {
    return (
      <div className="space-y-1.5" {...drop.handlers}>
        {heading}
        <label
          className={`${dropBox} ${lit} focus-within:ring-2 focus-within:ring-amber-500`}
        >
          <Upload size={22} aria-hidden="true" />
          {uploadMutation.isPending
            ? 'Загружаем…'
            : 'Перетащите фото сюда или нажмите'}
          <span className="text-xs font-normal text-gray-500">
            Встанет на {String(mmToCm(DEFAULT_LONG_MM)).replace('.', ',')} см по
            длинной стороне
          </span>
          {input}
        </label>
      </div>
    );
  }

  const { photoWidth: width, photoHeight: height } = row;
  const print = parseCustomPrint(row.state);
  const sheet = printSizeMm(width, height, print.longMm);
  const dpi = estimateDpi({
    printWidthPx: width,
    printHeightPx: height,
    ...sheet,
  });
  const quality = printQuality(dpi);
  const name = nameOf(row);
  const busy = files.busy?.name === name ? files.busy.kind : null;

  const resize = (mm: number, edited: number) => {
    const next = {
      ...row,
      state: { ...print, longMm: longFrom(mm, edited, width, height) },
    };
    put(next);
    sizeMutation.mutate(next);
  };
  /**
   * Размер на момент нажатия. Вписали число и сразу нажали кнопку — экран
   * перерисоваться не успел, и файл ушёл бы в прежних сантиметрах.
   */
  const longNow = () =>
    parseCustomPrint(
      qc
        .getQueryData<EyesLayout[]>(layoutsKey(orderId))
        ?.find((r) => r.id === row.id)?.state,
    ).longMm;
  const save = (kind: 'png' | 'pdf') =>
    void files.save({
      name,
      kind,
      render: async () => {
        const long = longNow();
        const photo = await eyesLayoutsApi.fetchPhoto(row.id);
        return kind === 'png'
          ? renderPrintPng(photo, long)
          : renderPrintPdf(photo, long);
      },
    });
  const waiting = files.busy !== null || uploadMutation.isPending;

  return (
    <div
      className={`space-y-3 rounded-lg bg-white p-3 ${lit}`}
      {...drop.handlers}
    >
      {heading}
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex h-32 w-32 shrink-0 items-center justify-center rounded-lg bg-gray-300 p-1">
          {photoUrl && (
            <img
              src={photoUrl}
              alt="Принт клиента"
              className="max-h-full max-w-full object-contain"
            />
          )}
        </div>
        <div className="min-w-0 flex-1 basis-56 space-y-2">
          <div className="grid max-w-xs grid-cols-2 gap-2">
            <CmField
              label="Ширина, см"
              valueMm={sheet.widthMm}
              onCommit={(mm) => resize(mm, width)}
            />
            <CmField
              label="Высота, см"
              valueMm={sheet.heightMm}
              onCommit={(mm) => resize(mm, height)}
            />
          </div>
          <p
            className={`text-xs ${
              quality === 'LOW'
                ? 'text-red-700'
                : quality === 'ACCEPTABLE'
                  ? 'text-amber-800'
                  : 'text-gray-500'
            }`}
          >
            ~{dpi} DPI, {QUALITY_LABEL[quality]}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          onClick={() => save('png')}
          disabled={waiting}
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-amber-600 disabled:opacity-50"
        >
          <Download size={15} aria-hidden="true" />
          {busy === 'png' ? 'Собираем…' : 'PNG'}
        </button>
        <button onClick={() => save('pdf')} disabled={waiting} className={btn}>
          <Download size={15} aria-hidden="true" />
          {busy === 'pdf' ? 'Собираем…' : 'PDF'}
        </button>
        <button
          onClick={() =>
            void files.run(name, 'sheet', async () =>
              onToApproval({
                item,
                side,
                sheet: printSizeMm(width, height, longNow()),
                name,
                image: await eyesLayoutsApi.fetchPhoto(row.id),
              }),
            )
          }
          disabled={waiting}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
        >
          <FileImage size={15} aria-hidden="true" />
          {busy === 'sheet' ? 'Ставим…' : 'В согласование'}
        </button>
        <label
          className={`${btn} cursor-pointer focus-within:ring-2 focus-within:ring-amber-500`}
        >
          <Upload size={14} aria-hidden="true" />
          {uploadMutation.isPending ? 'Загружаем…' : 'Другое фото'}
          {input}
        </label>
        <button
          onClick={() => {
            if (window.confirm('Удалить это фото?')) onRemove(row.id);
          }}
          aria-label="Удалить фото"
          className={`${btn} text-red-600 hover:bg-red-50`}
        >
          <Trash2 size={14} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
