import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import {
  Check,
  Crosshair,
  Eye,
  Redo2,
  MoveHorizontal,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import {
  approvalsApi,
  mockupsApi,
  type SheetReader,
} from '../../api/approvals';
import { useBlobUrl } from '../../hooks/useBlobUrl';
import { getErrorMessage } from '../../utils/get-error-message';
import { tshirtColorKey, tshirtColorLabel } from '../../utils/tshirt-color';
import {
  QUALITY_LABEL,
  estimateDpi,
  formatSizeCm,
  fullWidthPlacement,
  isCalibrated,
  isOutsidePrintArea,
  printQuality,
} from '../../utils/approval-geometry';
import { TSHIRT_SIZE_LABELS } from '../../constants';
import type {
  ApprovalSideState,
  EnumApprovalSide,
  EnumTshirtSize,
  MockupTemplate,
  PrintApproval,
} from '../../types/index';
import { CmField, dropBox } from '../print-editor/controls';
import { DropVeil } from '../print-editor/DropVeil';
import { photoProblem } from '../print-editor/photo-files';
import { saveBlob } from '../print-editor/render';
import { useFileDrop } from '../print-editor/useFileDrop';
import { PrintStage } from './PrintStage';
import {
  isPdfFile,
  pdfFirstPageToImage,
  PDF_STAGE_LABELS,
  type PdfStage,
} from '../../utils/pdf-to-image';

interface Props {
  approvalId: string;
  orderNumber: string;
  /** Клиенту лист отдаёт человек (Авито, MAX): CRM сама его не отправит. */
  clientByHand?: boolean;
  onClose: () => void;
}

type Sides = Partial<Record<EnumApprovalSide, ApprovalSideState>>;

interface Draft {
  shirtColor: string;
  shirtSize: EnumTshirtSize;
  comment: string;
  sides: Sides;
}

/** Стороны, для которых есть мокапы. Порядок тот же, что на листе. */
const ALL_SIDES: EnumApprovalSide[] = ['FRONT', 'BACK'];

const SIDE_LABELS: Record<EnumApprovalSide, string> = {
  FRONT: 'Лицевая сторона',
  BACK: 'Спина',
};

/** Два вида одного листа — в предпросмотре, когда есть примечание. */
const SHEET_READERS: [SheetReader, string][] = [
  ['client', 'Увидит клиент'],
  ['partner', 'Увидит исполнитель'],
];

/** Пауза автосохранения. Достаточно, чтобы не писать на каждый пиксель. */
const AUTOSAVE_MS = 700;

const field =
  'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500';
const btn =
  'inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50';

/**
 * Редактор согласования: выбрать → загрузить → расположить → проверить → готово.
 *
 * Всё состояние живёт на сервере и сохраняется само, поэтому закрытая вкладка
 * или перезагрузка страницы ничего не теряют — согласование открывается там
 * же, где его оставили.
 */
export function ApprovalEditor({ approvalId, orderNumber, clientByHand = false, onClose }: Props) {
  const qc = useQueryClient();
  const [chosenSide, setChosenSide] = useState<EnumApprovalSide>('FRONT');
  const [localDraft, setLocalDraft] = useState<Draft | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewReader, setPreviewReader] = useState<SheetReader>('client');
  const [previewLoading, setPreviewLoading] = useState(false);
  /** Есть ли несохранённые правки. Ref, а не состояние: перерисовки не требует. */
  const dirty = useRef(false);

  // История для отмены. Хранит снимки сторон — именно их правят руками.
  const [past, setPast] = useState<Sides[]>([]);
  const [future, setFuture] = useState<Sides[]>([]);

  const { data: approval, isLoading } = useQuery({
    queryKey: ['approval', approvalId],
    queryFn: () => approvalsApi.get(approvalId),
  });

  const { data: templates = [] } = useQuery({
    queryKey: ['mockup-templates'],
    queryFn: mockupsApi.list,
    staleTime: 5 * 60_000,
  });

  /**
   * Черновик редактора. Пока сотрудник ничего не трогал, он выводится из
   * ответа сервера; с первой правкой ведущим становится локальный. Именно
   * так, а не копированием в состояние при загрузке: иначе ответ
   * автосохранения перетирал бы то, что человек уже двигает мышью.
   */
  const draft: Draft | null = useMemo(() => {
    if (localDraft) return localDraft;
    if (!approval) return null;
    return {
      shirtColor: approval.shirtColor,
      shirtSize: approval.shirtSize,
      comment: approval.comment ?? '',
      sides: approval.sides,
    };
  }, [localDraft, approval]);

  const editDraft = useCallback(
    (update: (prev: Draft) => Draft) => {
      if (!draft) return;
      dirty.current = true;
      setLocalDraft(update(draft));
    },
    [draft],
  );

  const saveMutation = useMutation({
    mutationFn: (next: Draft) =>
      approvalsApi.update(approvalId, {
        shirtColor: next.shirtColor,
        shirtSize: next.shirtSize,
        comment: next.comment,
        sides: next.sides,
      }),
    onSuccess: (updated) => {
      qc.setQueryData(['approval', approvalId], updated);
      qc.invalidateQueries({ queryKey: ['approvals', updated.orderId] });
    },
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Не удалось сохранить согласование')),
  });

  // Автосохранение: ждём паузы в действиях и пишем черновик целиком.
  // mutate из react-query стабилен между рендерами, поэтому таймер не
  // перезапускается сам по себе — только когда меняется черновик.
  const save = saveMutation.mutate;
  useEffect(() => {
    if (!draft || !dirty.current) return;
    const timer = setTimeout(() => {
      dirty.current = false;
      save(draft);
    }, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [draft, save]);

  const patchDraft = useCallback(
    (patch: Partial<Draft>) => editDraft((prev) => ({ ...prev, ...patch })),
    [editDraft],
  );

  /**
   * Шаг истории. Снимок делается ДО изменения, поэтому «Отменить» возвращает
   * то, что было. Глубина ограничена: помнить весь сеанс незачем.
   */
  const pushHistory = useCallback(() => {
    if (!draft) return;
    const sides = draft.sides;
    setPast((prev) => [...prev.slice(-29), sides]);
    setFuture([]);
  }, [draft]);

  const undo = useCallback(() => {
    if (!draft || past.length === 0) return;
    const previous = past[past.length - 1];
    setFuture((f) => [...f, draft.sides]);
    setPast((p) => p.slice(0, -1));
    dirty.current = true;
    setLocalDraft({ ...draft, sides: previous });
  }, [draft, past]);

  const redo = useCallback(() => {
    if (!draft || future.length === 0) return;
    const next = future[future.length - 1];
    setPast((p) => [...p, draft.sides]);
    setFuture((f) => f.slice(0, -1));
    dirty.current = true;
    setLocalDraft({ ...draft, sides: next });
  }, [draft, future]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Предпросмотр лежит поверх редактора, поэтому закрывается первым:
        // иначе Escape уносил бы всю работу вместе с открытой картинкой.
        if (previewUrl) {
          URL.revokeObjectURL(previewUrl);
          setPreviewUrl(null);
        } else {
          onClose();
        }
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, redo, undo, previewUrl]);

  const colors = useMemo(() => {
    const seen = new Map<string, string>();
    for (const t of templates) {
      if (!t.isActive) continue;
      const key = tshirtColorKey(t.color);
      if (!seen.has(key)) seen.set(key, t.color);
    }
    return [...seen.values()];
  }, [templates]);

  /*
   * Стороны берутся из заказа, а не из головы оператора.
   *
   * Сторону печати выбирают при оформлении заявки. Раньше лист про неё не
   * знал: обе кнопки были всегда, и забытая спина у двусторонней печати
   * уходила в производство — ошибку находили на готовой футболке. Теперь
   * лишней стороны тут нет, а пока обязательная пустая, лист не собрать.
   */
  const strictSides = approval?.strictSides === true;
  const requiredSides =
    strictSides && approval?.requiredSides?.length
      ? approval.requiredSides
      : ALL_SIDES;
  const missingSides = strictSides
    ? requiredSides.filter((value) => !draft?.sides[value]?.printFile)
    : [];
  const blocked = missingSides.length > 0;

  /*
   * Открытая сторона всегда одна из тех, что требует заказ. Иначе у заказа
   * «только спина» редактор открывался на лицевой: оператор видел пустой
   * холст и грузил принт не туда.
   *
   * Считается при отрисовке, а не правкой состояния в эффекте: состояние
   * хранит выбор человека, а показываем мы его же, приведённого к заказу.
   */
  const activeSide = requiredSides.includes(chosenSide)
    ? chosenSide
    : requiredSides[0];

  const template = useMemo<MockupTemplate | null>(() => {
    if (!draft) return null;
    const wanted = tshirtColorKey(draft.shirtColor);
    return (
      templates.find(
        (t) =>
          t.isActive &&
          t.side === activeSide &&
          tshirtColorKey(t.color) === wanted,
      ) ?? null
    );
  }, [templates, draft, activeSide]);

  const side = draft?.sides[activeSide] ?? null;

  const mockupUrl = useBlobUrl(
    template?.imageFile ? `${template.id}:${template.updatedAt}` : null,
    () => mockupsApi.fetchImage(template!.id),
  );
  const printUrl = useBlobUrl(
    side?.printFile ? `${approvalId}:${activeSide}:${side.printFile}` : null,
    () => approvalsApi.fetchPrint(approvalId, activeSide),
  );

  /**
   * Досылает несохранённое, не дожидаясь паузы автосохранения.
   *
   * Нужно перед любым действием, ответ которого перетирает черновик целиком
   * (загрузка принта) или читает состояние на сервере (предпросмотр, «Готово»).
   * Без этого правка второй стороны, сделанная за секунду до загрузки принта,
   * молча пропадала бы.
   */
  const flushDraft = useCallback(async () => {
    if (!draft || !dirty.current) return;
    dirty.current = false;
    await approvalsApi.update(approvalId, {
      shirtColor: draft.shirtColor,
      shirtSize: draft.shirtSize,
      comment: draft.comment,
      sides: draft.sides,
    });
  }, [approvalId, draft]);

  /*
   * PDF превращается в картинку здесь, в браузере, и на сервер уходит уже
   * она.
   *
   * Макеты со слоями весят сотни мегабайт, и ждать их отправку по обычному
   * интернету — минуты. При этом на сервере PDF всё равно становится
   * растром: слои, шрифты и история правок в лист согласования не попадают
   * никогда. Гнать их по сети незачем.
   *
   * Не справился браузер — отправляем файл как есть: разбор PDF на сервере
   * никуда не делся и отработает, если файл пролезет по размеру.
   */
  const [preparing, setPreparing] = useState<PdfStage | null>(null);

  const uploadMutation = useMutation({
    mutationFn: async ({
      file,
      size,
    }: {
      file: File;
      size?: { widthMm: number; heightMm: number } | null;
    }) => {
      await flushDraft();
      return approvalsApi.uploadPrint(approvalId, activeSide, file, size);
    },
    onSuccess: (updated) => applyServer(updated, 'Принт загружен'),
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Не удалось загрузить принт')),
  });

  const uploadPrintFile = async (file: File) => {
    if (!isPdfFile(file)) {
      // Размер картинки читает сервер: DPI записано в самом файле.
      uploadMutation.mutate({ file });
      return;
    }
    setPreparing('read');
    try {
      // Шаг видно на кнопке: подготовка тяжёлого макета занимает секунды,
      // и молчащая кнопка в это время выглядит как зависшая.
      const raster = await pdfFirstPageToImage(file, {
        onStage: (stage) => setPreparing(stage),
      });
      /*
       * Размер страницы едет вместе с картинкой: на сервер уходит растр,
       * и настоящий размер отпечатка из его пикселей уже не достать.
       */
      uploadMutation.mutate({ file: raster.file, size: raster.size });
    } catch (error) {
      console.warn('PDF не разобрался в браузере, отправляем как есть', error);
      // Запасной путь: PDF целиком. Размер страницы прочитает сервер.
      uploadMutation.mutate({ file });
    } finally {
      setPreparing(null);
    }
  };

  const uploading = preparing !== null || uploadMutation.isPending;

  /** Принт принимаем одинаково — выбранный кнопкой и брошенный мышью. */
  const takePrint = (files: File[]) => {
    // Пока грузится прежний файл или меняется сторона, новый лёг бы не туда.
    if (uploading || switchSideMutation.isPending || previewUrl) return;
    const [file] = files;
    const problem = !template
      ? `Нет шаблона мокапа для футболки «${draft?.shirtColor}»`
      : files.length > 1
        ? 'Перетащите один файл: на сторону ставится один принт'
        : isPdfFile(file)
          ? null
          : photoProblem(file, 'Нужен файл PNG, JPG, WEBP или PDF');
    if (problem) {
      toast.error(problem);
      return;
    }
    pushHistory();
    void uploadPrintFile(file);
  };
  const drop = useFileDrop(takePrint);

  const removePrintMutation = useMutation({
    mutationFn: async () => {
      await flushDraft();
      return approvalsApi.removePrint(approvalId, activeSide);
    },
    onSuccess: (updated) => applyServer(updated, 'Принт удалён'),
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Не удалось удалить принт')),
  });

  /*
   * Печать на другой стороне. Меняется в заказе, а не только на экране:
   * исполнитель читает сторону оттуда. Принт переезжает вместе с ней.
   */
  const canSwitchSide = approval?.canSwitchSide === true;
  const switchSideMutation = useMutation({
    mutationFn: async (value: EnumApprovalSide) => {
      await flushDraft();
      return approvalsApi.switchSide(approvalId, value);
    },
    onSuccess: (updated, value) => {
      applyServer(updated, `Печать: ${SIDE_LABELS[value].toLowerCase()}`);
      setChosenSide(value);
      // Прежние снимки держат принт на старой стороне: «Отменить» вернуло бы
      // его туда, а в заказе сторона уже другая.
      setPast([]);
      setFuture([]);
      void qc.invalidateQueries({ queryKey: ['approvals', updated.orderId] });
      void qc.invalidateQueries({ queryKey: ['order', updated.orderId] });
    },
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Не удалось сменить сторону печати')),
  });

  const finalizeMutation = useMutation({
    mutationFn: async () => {
      // Файл должен получиться из того, что сотрудник видит на экране,
      // а не из прошлой автозаписи.
      await flushDraft();
      const finalized = await approvalsApi.finalize(approvalId);
      /*
       * С примечанием листов два. В задание исполнителю прикладывают лист
       * с примечанием — его и скачиваем. Чистый нужен файлом, только когда
       * клиенту его пересылает человек: иначе CRM отправит его сама.
       */
      const readers: SheetReader[] = !finalized.partnerFile
        ? ['client']
        : clientByHand
          ? ['client', 'partner']
          : ['partner'];
      for (const reader of readers) {
        const { blob, filename } = await approvalsApi.download(approvalId, reader);
        saveBlob(blob, filename);
      }
      return finalized;
    },
    onSuccess: (updated) => {
      qc.setQueryData(['approval', approvalId], updated);
      qc.invalidateQueries({ queryKey: ['approvals', updated.orderId] });
      toast.success(
        !updated.partnerFile
          ? 'Согласование сформировано и скачано'
          : clientByHand
            ? 'Скачаны два листа: клиенту — чистый, исполнителю — с примечанием'
            : 'Скачан лист для исполнителя с примечанием. Клиенту уйдёт чистый',
      );
      onClose();
    },
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Не удалось сформировать файл')),
  });

  /** Ответ сервера после загрузки или удаления принта — он тут главный. */
  function applyServer(updated: PrintApproval, message: string) {
    qc.setQueryData(['approval', approvalId], updated);
    dirty.current = false;
    if (draft) setLocalDraft({ ...draft, sides: updated.sides });
    toast.success(message);
  }

  const setSide = useCallback(
    (next: ApprovalSideState) => {
      editDraft((prev) => ({
        ...prev,
        sides: { ...prev.sides, [activeSide]: next },
      }));
    },
    [editDraft, activeSide],
  );

  const hasNote = Boolean(draft?.comment.trim());

  const handlePreview = async (reader: SheetReader) => {
    setPreviewLoading(true);
    try {
      await flushDraft();
      const blob = await approvalsApi.preview(approvalId, reader);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(URL.createObjectURL(blob));
      setPreviewReader(reader);
    } catch (error) {
      toast.error(getErrorMessage(error, 'Не удалось сформировать предпросмотр'));
    } finally {
      setPreviewLoading(false);
    }
  };

  const filled = Object.values(draft?.sides ?? {}).filter((s) => s?.printFile);

  const dpi = side ? estimateDpi(side) : 0;
  const quality = printQuality(dpi);
  const outside = side && template ? isOutsidePrintArea(side, template) : false;

  if (isLoading || !draft || !approval) {
    return (
      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-white">
        <div
          role="status"
          aria-label="Загрузка"
          className="h-8 w-8 animate-spin rounded-full border-b-2 border-amber-500"
        />
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-label={`Согласование печати, заказ ${orderNumber}`}
      className="fixed inset-0 z-[60] flex flex-col bg-white"
      {...drop.handlers}
    >
      {drop.over && !previewUrl && (
        <DropVeil
          text={
            side?.printFile
              ? `Отпустите — принт заменится: ${SIDE_LABELS[activeSide].toLowerCase()}`
              : `Отпустите — принт загрузится: ${SIDE_LABELS[activeSide].toLowerCase()}`
          }
        />
      )}
      <header className="flex items-center justify-between gap-3 border-b border-gray-100 px-4 py-3 sm:px-6">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold text-gray-900">
            Согласование печати · заказ № {orderNumber}
          </h2>
          <p className="text-xs text-gray-500">
            Версия {approval.version} ·{' '}
            {saveMutation.isPending ? 'сохраняется…' : 'сохранено'}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={undo}
            disabled={past.length === 0}
            title="Отменить (Ctrl+Z)"
            aria-label="Отменить"
            className={btn}
          >
            <Undo2 size={15} aria-hidden="true" />
          </button>
          <button
            onClick={redo}
            disabled={future.length === 0}
            title="Повторить (Ctrl+Shift+Z)"
            aria-label="Повторить"
            className={btn}
          >
            <Redo2 size={15} aria-hidden="true" />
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

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-6xl gap-6 p-4 sm:p-6 lg:grid-cols-[360px_1fr]">
          {/* ── Параметры ─────────────────────────────────── */}
          <div className="space-y-4">
            <Block title={approval?.clientItem ? "Изделие клиента" : "Футболка"}>
              {approval?.clientItem && <p className="text-xs text-gray-500">Цвет ниже используется для примера на макете.</p>}
              {/*
                Цвет остаётся выбираемым и у привязанного макета: им
                выбирается мокап, на котором рисуется принт, а подходящего
                шаблона под цвет позиции может не оказаться. Но расхождение
                называем прямо — на лист уйдёт то, что выбрано здесь, и
                печатник возьмёт заготовку по подписи.
              */}
              {approval?.item &&
                tshirtColorKey(approval.item.color) !==
                  tshirtColorKey(draft.shirtColor) && (
                  <p className="text-xs font-medium text-red-700">
                    В позиции заказа — {tshirtColorLabel(approval.item.color)}. Лист уйдёт с
                    подписью «{draft.shirtColor}».
                  </p>
                )}
              <div className="flex flex-wrap gap-2">
                {colors.map((color) => (
                  <button
                    key={color}
                    onClick={() => patchDraft({ shirtColor: color })}
                    className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
                      tshirtColorKey(draft.shirtColor) === tshirtColorKey(color)
                        ? 'border-amber-500 bg-amber-50 text-amber-700'
                        : 'border-gray-200 text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    {color}
                  </button>
                ))}
              </div>
              <label className="block">
                <span className="text-sm font-medium text-gray-700">Размер</span>
                {approval?.clientItem ? (
                  <input className={`mt-1 ${field}`} value="Печать на изделии клиента" readOnly />
                ) : approval?.itemId ? (
                  /*
                   * Размер привязанного макета не выбирают: он взят из
                   * позиции заказа и указывает, какой из заказанных
                   * футболок этот лист. Правка здесь оставила бы одну
                   * позицию без макета, а другую — с двумя, и заказ ушёл
                   * бы в производство недосогласованным.
                   */
                  <input
                    className={`mt-1 ${field}`}
                    value={`${TSHIRT_SIZE_LABELS[draft.shirtSize] ?? draft.shirtSize} — из позиции заказа`}
                    readOnly
                  />
                ) : <select
                  className={`mt-1 ${field}`}
                  value={draft.shirtSize}
                  onChange={(e) =>
                    patchDraft({ shirtSize: e.target.value as EnumTshirtSize })
                  }
                >
                  {Object.entries(TSHIRT_SIZE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>}
              </label>
            </Block>

            <Block title={`Принт · ${SIDE_LABELS[activeSide]}`}>
              <div className="flex flex-wrap items-center gap-2">
                <label
                  className={side?.printFile ? `${btn} cursor-pointer` : dropBox}
                >
                  <Upload size={side?.printFile ? 14 : 22} aria-hidden="true" />
                  {preparing
                    ? PDF_STAGE_LABELS[preparing]
                    : uploadMutation.isPending
                      ? 'Загружаем…'
                      : side?.printFile
                        ? 'Заменить файл'
                        : 'Перетащите принт сюда или нажмите'}
                  <input
                    type="file"
                    /* PDF принимаем наравне с картинками: макеты приходят
                       от дизайнеров вектором, и пересохранять их в PNG
                       ради загрузки больше не нужно. Сервер рисует из
                       первой страницы картинку с прозрачным фоном. */
                    accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"
                    title="PNG, JPEG, WEBP или PDF. Из PDF берётся первая страница"
                    className="hidden"
                    disabled={uploading || !template}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) takePrint([file]);
                      e.target.value = '';
                    }}
                  />
                </label>
                {side?.printFile && (
                  <button
                    onClick={() => {
                      pushHistory();
                      removePrintMutation.mutate();
                    }}
                    className={`${btn} text-red-600 hover:bg-red-50`}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    Удалить
                  </button>
                )}
              </div>
              {side?.printFile && (
                <p className="text-xs text-gray-500">
                  Заменить можно и мышью: бросьте новый файл в любое место окна.
                </p>
              )}
              {side?.printOriginalName && (
                <p className="truncate text-xs text-gray-500">
                  Файл: {side.printOriginalName} · {side.printWidthPx} ×{' '}
                  {side.printHeightPx} px
                </p>
              )}

              {side && (
                <>
                  {/*
                    Настоящий размер макета — тот, с которым он уйдёт в
                    печать. Подставляется из самого файла: у PDF это размер
                    страницы, у картинки — её DPI. Раскладка на мокапе его
                    не меняет: принт на фотографии двигают на глаз, чтобы он
                    смотрелся на месте, а печатают прикреплённый файл.
                  */}
                  <p className="text-xs text-gray-500">
                    Размер макета — из файла, с ним он и уйдёт в печать.
                    Подгонка принта на фотографии его не меняет. Поправьте
                    руками, если файл о своём размере не сообщил.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <CmField
                      label="Ширина, см"
                      valueMm={side.widthMm}
                      onCommit={(mm) => {
                        pushHistory();
                        const ratio = side.heightMm / side.widthMm;
                        setSide({
                          ...side,
                          widthMm: mm,
                          heightMm: side.lockRatio
                            ? Math.round(mm * ratio)
                            : side.heightMm,
                        });
                      }}
                    />
                    <CmField
                      label="Высота, см"
                      valueMm={side.heightMm}
                      onCommit={(mm) => {
                        pushHistory();
                        const ratio = side.widthMm / side.heightMm;
                        setSide({
                          ...side,
                          heightMm: mm,
                          widthMm: side.lockRatio
                            ? Math.round(mm * ratio)
                            : side.widthMm,
                        });
                      }}
                    />
                  </div>
                  <label className="flex items-center gap-2 text-sm text-gray-700">
                    <input
                      type="checkbox"
                      checked={side.lockRatio}
                      onChange={(e) => {
                        pushHistory();
                        setSide({ ...side, lockRatio: e.target.checked });
                      }}
                      className="h-4 w-4 rounded border-gray-300 text-amber-600 focus:ring-amber-500"
                    />
                    Сохранять пропорции в сантиметрах
                  </label>
                  {!side.lockRatio && (
                    <p className="text-xs text-amber-700">
                      Пропорции сняты — ширину и высоту можно указать независимо.
                    </p>
                  )}

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-gray-700">
                        Поворот
                      </span>
                      <span className="text-sm tabular-nums text-gray-500">
                        {side.rotation}°
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      step={1}
                      value={side.rotation}
                      onChange={(e) =>
                        setSide({ ...side, rotation: Number(e.target.value) })
                      }
                      onPointerDown={pushHistory}
                      className="w-full accent-amber-500"
                    />
                    <div className="flex gap-2">
                      {[-90, 0, 90].map((deg) => (
                        <button
                          key={deg}
                          onClick={() => {
                            pushHistory();
                            setSide({ ...side, rotation: deg });
                          }}
                          className={`${btn} flex-1 justify-center`}
                        >
                          {deg === 0 ? '0°' : `${deg}°`}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => {
                        pushHistory();
                        setSide({ ...side, x: 0.5, y: 0.5 });
                      }}
                      className={btn}
                    >
                      <Crosshair size={14} aria-hidden="true" />
                      Центрировать
                    </button>
                    <button
                      onClick={() => {
                        if (!template || !side.printWidthPx) return;
                        pushHistory();
                        setSide({
                          ...side,
                          ...fullWidthPlacement(
                            side.printWidthPx,
                            side.printHeightPx,
                            template,
                          ),
                          rotation: 0,
                        });
                      }}
                      title="Как при загрузке: на всю ширину зоны печати, вверху, без поворота"
                      className={btn}
                    >
                      <MoveHorizontal size={14} aria-hidden="true" />
                      На всю ширину
                    </button>
                  </div>

                  {/* Контроль качества: тот же расчёт, что и на сервере. */}
                  <div
                    className={`rounded-lg border px-3 py-2 text-xs ${
                      quality === 'GOOD'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : quality === 'ACCEPTABLE'
                          ? 'border-amber-200 bg-amber-50 text-amber-800'
                          : 'border-red-200 bg-red-50 text-red-800'
                    }`}
                  >
                    Печать {formatSizeCm(side.widthMm, side.heightMm)} · ~{dpi} DPI
                    <br />
                    {QUALITY_LABEL[quality]}
                  </div>
                  {outside && (
                    <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                      Принт выходит за допустимую область печати.
                    </p>
                  )}
                </>
              )}
            </Block>

            <Block title="Примечание для исполнителя">
              <textarea
                rows={3}
                maxLength={1000}
                aria-label="Примечание для исполнителя"
                className={`${field} font-medium text-red-600 placeholder:font-normal placeholder:text-gray-400`}
                placeholder="Например: отступ от горловины 7 см"
                value={draft.comment}
                onChange={(e) => patchDraft({ comment: e.target.value })}
              />
              <p className="text-xs text-gray-500">
                Встанет красным над принтом на листе «Для исполнителя». Клиент
                его не увидит: ему уйдёт такой же лист без примечания.
              </p>
            </Block>
          </div>

          {/* ── Холст ─────────────────────────────────────── */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {canSwitchSide && (
                <span className="text-sm text-gray-500">Где печатать:</span>
              )}
              {(canSwitchSide ? ALL_SIDES : requiredSides).map((value) => (
                <button
                  key={value}
                  aria-pressed={activeSide === value}
                  disabled={switchSideMutation.isPending}
                  onClick={() => {
                    if (!canSwitchSide) setChosenSide(value);
                    else if (value !== activeSide)
                      switchSideMutation.mutate(value);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                    activeSide === value
                      ? 'bg-amber-500 text-white'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  {SIDE_LABELS[value]}
                  {draft.sides[value]?.printFile && ' ✓'}
                </button>
              ))}
            </div>

            {template ? (
              <PrintStage
                template={template}
                mockupUrl={mockupUrl}
                printUrl={printUrl}
                state={side}
                onBeforeChange={pushHistory}
                onChange={setSide}
                onCommit={() => (dirty.current = true)}
              />
            ) : (
              <div className="flex min-h-[320px] items-center justify-center rounded-xl border border-dashed border-gray-300 bg-gray-50 p-6 text-center">
                <p className="text-sm text-gray-500">
                  Нет шаблона мокапа для футболки «{draft.shirtColor}» (
                  {SIDE_LABELS[activeSide].toLowerCase()}).
                  <br />
                  Заведите его в настройках CRM, раздел «Мокапы согласования».
                </p>
              </div>
            )}

            {template && !isCalibrated(template) && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Шаблон «{template.title}» не откалиброван: загрузите фотографию и
                задайте зону печати в настройках — иначе размер в сантиметрах не
                будет соответствовать картинке.
              </p>
            )}

            {!side?.printFile && (
              <p className="text-center text-sm text-gray-500">
                Перетащите файл принта прямо сюда — он появится на футболке, и
                его можно будет двигать мышью.
              </p>
            )}
          </div>
        </div>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 px-4 py-3 sm:px-6">
        {blocked ? (
          <p className="text-xs font-medium text-red-700">
            По заказу печать здесь:{' '}
            {missingSides.map((value) => SIDE_LABELS[value].toLowerCase()).join(', ')}.
            Загрузите принт — без него лист уйдёт неполным.
          </p>
        ) : (
          <p className="text-xs text-gray-500">
            Сторон с принтом: {filled.length} из {requiredSides.length}
          </p>
        )}
        <div className="flex items-center gap-2">
          <button
            onClick={() => void handlePreview('client')}
            disabled={previewLoading || filled.length === 0 || blocked}
            className={btn}
          >
            <Eye size={15} aria-hidden="true" />
            {previewLoading ? 'Готовим…' : 'Предпросмотр'}
          </button>
          <button
            onClick={() => finalizeMutation.mutate()}
            disabled={finalizeMutation.isPending || filled.length === 0 || blocked}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-amber-700 disabled:opacity-60"
          >
            <Check size={16} aria-hidden="true" />
            {finalizeMutation.isPending ? 'Формируем…' : 'Готово'}
          </button>
        </div>
      </footer>

      {previewUrl && (
        <div className="fixed inset-0 z-[70] flex flex-col bg-black/80">
          <div className="flex items-center justify-end gap-2 p-3">
            {hasNote &&
              SHEET_READERS.map(([reader, label]) => (
                <button
                  key={reader}
                  aria-pressed={previewReader === reader}
                  disabled={previewLoading}
                  onClick={() => {
                    if (previewReader !== reader) void handlePreview(reader);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-60 ${
                    previewReader === reader
                      ? 'bg-white text-gray-900'
                      : 'text-white hover:bg-white/10'
                  }`}
                >
                  {label}
                </button>
              ))}
            <button
              onClick={() => {
                URL.revokeObjectURL(previewUrl);
                setPreviewUrl(null);
              }}
              aria-label="Закрыть предпросмотр"
              className="flex h-10 w-10 items-center justify-center rounded-lg text-white hover:bg-white/10"
            >
              <X size={22} aria-hidden="true" />
            </button>
          </div>
          <div className="flex-1 overflow-auto px-4 pb-6">
            <img
              src={previewUrl}
              alt="Предпросмотр согласования"
              className="mx-auto max-w-3xl rounded-lg bg-white shadow-2xl"
            />
          </div>
        </div>
      )}
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-4">
      <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
      {children}
    </section>
  );
}
