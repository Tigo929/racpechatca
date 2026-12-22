import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import {
  Download,
  Eye,
  FileImage,
  Redo2,
  RotateCcw,
  RotateCw,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { eyesLayoutsApi, type EyesLayout } from '../../api/eyesLayouts';
import { useBlobUrl } from '../../hooks/useBlobUrl';
import { getErrorMessage } from '../../utils/get-error-message';
import { btn, Card, Slider, TextCard } from './EyesControls';
import { EyesCanvas, type EyesTarget } from './EyesCanvas';
import { EyesMarker } from './EyesMarker';
import {
  PRINT_DPI,
  SHEET_DPI,
  loadImage,
  renderPdf,
  renderPng,
  saveBlob,
} from './eyes-export';
import { createShaper, loadEyesFont } from './eyes-fonts';
import { buildScene, manualText } from './eyes-layout';
import {
  alignByEyes,
  photoDpi,
  photoQuality,
  placePhoto,
  rotatePhoto,
  zoomPhoto,
} from './eyes-photo';
import { useFileDrop } from './useFileDrop';
import {
  TEXT_KEYS,
  parseEyesState,
  type EyesInk,
  type EyesState,
  type EyesText,
  type EyesWeight,
  type TextKey,
} from './eyes-state';

interface Props {
  layout: EyesLayout;
  /** Номер заказа — из него складывается имя файла. */
  orderNumber: string;
  /** Подпись позиции: «Чёрный · M». */
  itemLabel: string | null;
  defaultInk: EyesInk;
  onClose: () => void;
  /** Отдаёт готовую картинку на лист согласования. */
  onToApproval: (png: Blob) => Promise<void>;
}

/** Пауза автосохранения — чтобы не писать на каждый пиксель. */
const AUTOSAVE_MS = 700;
const HISTORY = 60;
/** Что умеет показать браузер: макет собирается в нём. */
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const CARDS: Record<
  TextKey,
  { title: string; placeholder: string; multiline?: boolean }
> = {
  phrase: {
    title: 'Фраза под глазами',
    placeholder: 'THOSE EYES MY LUCK',
    multiline: true,
  },
  name: { title: 'Имя', placeholder: 'SOFA' },
  date: { title: 'Дата', placeholder: '08/05/25' },
};

const QUALITY = {
  good: ['text-emerald-700', 'Фото чёткое, для печати хватает'],
  fair: ['text-amber-700', 'Фото среднее — вблизи будет чуть мягким'],
  poor: ['text-red-700', 'Фото слабое — попросите у клиента снимок крупнее'],
} as const;

/**
 * Редактор макета «Глаза».
 *
 * Вместо сборки в Illustrator: вписать имя, дату и фразу, загрузить фото,
 * отметить два зрачка — и макет готов. Всё подогнанное программой можно
 * подвинуть и растянуть руками. Раскладка сохраняется сама.
 */
export function EyesEditor({
  layout,
  orderNumber,
  itemLabel,
  defaultInk,
  onClose,
  onToApproval,
}: Props) {
  const qc = useQueryClient();
  const [state, setState] = useState<EyesState>(() =>
    parseEyesState(layout.state, defaultInk),
  );
  const [past, setPast] = useState<EyesState[]>([]);
  const [future, setFuture] = useState<EyesState[]>([]);
  const [selected, setSelected] = useState<EyesTarget | null>(null);
  const [marking, setMarking] = useState(false);
  const [busy, setBusy] = useState<'pdf' | 'png' | 'sheet' | null>(null);
  const dirty = useRef(false);

  /* ── История и сохранение ───────────────────────────────── */

  const change = useCallback((next: EyesState) => {
    dirty.current = true;
    setState(next);
  }, []);

  /** Шаг отмены: зовётся ДО правки. Одинаковые подряд не копим. */
  const remember = useCallback(() => {
    setPast((prev) =>
      prev.at(-1) === state ? prev : [...prev.slice(1 - HISTORY), state],
    );
    setFuture([]);
  }, [state]);

  const undo = useCallback(() => {
    // Клик в поле запоминает шаг, даже если ничего не поменяли, — пропускаем.
    const steps = [...past];
    let previous = steps.pop();
    while (previous === state) previous = steps.pop();
    if (!previous) return;
    setPast(steps);
    setFuture((f) => [...f, state]);
    change(previous);
  }, [past, state, change]);

  const redo = useCallback(() => {
    const next = future.at(-1);
    if (!next) return;
    setFuture((f) => f.slice(0, -1));
    setPast((p) => [...p, state]);
    change(next);
  }, [future, state, change]);

  const remembered = useCallback(
    (updated: EyesLayout) =>
      qc.setQueryData<EyesLayout[]>(['eyes-layouts', layout.orderId], (rows) =>
        rows?.map((row) => (row.id === updated.id ? updated : row)),
      ),
    [qc, layout.orderId],
  );

  const saveMutation = useMutation({
    mutationFn: (next: EyesState) => eyesLayoutsApi.save(layout.id, next),
    onSuccess: remembered,
    onError: (error) => {
      dirty.current = true;
      toast.error(getErrorMessage(error, 'Макет не сохранился'));
    },
  });
  const save = saveMutation.mutate;

  useEffect(() => {
    if (!dirty.current) return;
    const timer = setTimeout(() => {
      dirty.current = false;
      save(state);
    }, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [state, save]);

  const close = useCallback(() => {
    // Последняя правка могла не дождаться паузы автосохранения.
    if (dirty.current) {
      dirty.current = false;
      save(state);
    }
    onClose();
  }, [onClose, save, state]);

  /* ── Шрифты и сборка макета ─────────────────────────────── */

  const weights = [...new Set(TEXT_KEYS.map((key) => state[key].weight))];
  const { fonts, fontError } = useQueries({
    queries: weights.map((weight) => ({
      queryKey: ['eyes-font', weight],
      queryFn: () => loadEyesFont(weight),
      staleTime: Infinity,
      gcTime: Infinity,
    })),
    combine: (results) => ({
      fonts: Object.fromEntries(
        results.flatMap((r, i) => (r.data ? [[weights[i], r.data]] : [])),
      ),
      fontError: results.find((r) => r.error)?.error ?? null,
    }),
  });
  const fontsReady = Object.keys(fonts).length > 0;
  const allFonts = weights.every((weight) => weight in fonts);
  const scene = useMemo(
    () => (fontsReady ? buildScene(state, createShaper(fonts)) : null),
    [state, fonts, fontsReady],
  );

  /* ── Правки ─────────────────────────────────────────────── */

  const patchText = (key: TextKey, patch: Partial<EyesText>) =>
    change({ ...state, [key]: { ...state[key], ...patch } });

  /** Размер и ширина — ручная правка: начинаем с того, что подобралось само. */
  const tuneText = (key: TextKey, patch: Partial<EyesText>) => {
    const own = 'size' in patch || 'stretch' in patch;
    const base = own ? manualText(state[key], scene?.texts[key]) : state[key];
    change({ ...state, [key]: { ...base, ...patch } });
  };

  const nudge = useCallback(
    (dx: number, dy: number) => {
      if (!scene || !selected || selected === 'photo') return;
      if (selected === 'heart') {
        const { heart } = scene;
        change({
          ...state,
          heart: {
            auto: false,
            scale: state.heart.auto ? 1 : state.heart.scale,
            x: heart.x + heart.w / 2 + dx,
            y: heart.y + heart.h / 2 + dy,
          },
        });
        return;
      }
      const text = manualText(state[selected], scene.texts[selected]);
      change({
        ...state,
        [selected]: { ...text, x: text.x + dx, y: text.y + dy },
      });
    },
    [scene, selected, state, change],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (marking) setMarking(false);
        else close();
        return;
      }
      const typing =
        e.target instanceof HTMLElement &&
        e.target.closest('input, textarea, select') !== null;
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (typing || !e.key.startsWith('Arrow') || !selected) return;
      e.preventDefault();
      if (!e.repeat) remember();
      const step = e.shiftKey ? 10 : 1;
      nudge(
        e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
        e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0,
      );
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [close, marking, nudge, redo, remember, selected, undo]);

  /* ── Фото ───────────────────────────────────────────────── */

  const photoUrl = useBlobUrl(
    layout.photoFile ? `${layout.id}:${layout.photoFile}` : null,
    () => eyesLayoutsApi.fetchPhoto(layout.id),
  );
  const { photo } = state;

  const uploadMutation = useMutation({
    mutationFn: (file: File) => eyesLayoutsApi.uploadPhoto(layout.id, file),
    onSuccess: (updated) => {
      remembered(updated);
      if (!updated.photoWidth || !updated.photoHeight) return;
      /*
       * Прежние шаги держат размеры старого снимка: «Отменить» наложило бы
       * их на новый. Поэтому история начинается заново.
       */
      setPast([]);
      setFuture([]);
      setState((prev) => ({
        ...prev,
        photo: placePhoto(
          updated.photoWidth!,
          updated.photoHeight!,
          prev.photo?.gray,
        ),
      }));
      dirty.current = true;
      setSelected('photo');
      setMarking(true);
    },
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Фото не загрузилось')),
  });

  /** Фото принимаем одинаково — выбранное кнопкой и брошенное мышью. */
  const takePhoto = (file: File) => {
    if (uploadMutation.isPending) return;
    if (/\.hei[cf]$/i.test(file.name)) {
      toast.error('Это снимок с айфона в HEIC — сохраните его в JPG');
      return;
    }
    if (!PHOTO_TYPES.includes(file.type)) {
      toast.error('Нужно фото в JPG, PNG или WEBP');
      return;
    }
    uploadMutation.mutate(file);
  };
  const drop = useFileDrop(takePhoto);

  const setPhoto = (next: EyesState['photo']) =>
    change({ ...state, photo: next });

  /* ── Готовые файлы ──────────────────────────────────────── */

  const ready = scene !== null && allFonts && (!photo || photoUrl !== null);

  const produce = async (kind: 'pdf' | 'png' | 'sheet') => {
    if (!scene || !ready) return;
    if (kind !== 'sheet' && !photo) toast('Фото ещё нет — окно будет пустым');
    setBusy(kind);
    try {
      const art = {
        scene,
        ink: state.ink,
        photo,
        image: photo && photoUrl ? await loadImage(photoUrl) : null,
      };
      if (kind === 'pdf') {
        saveBlob(await renderPdf(art), `${orderNumber} глаза.pdf`);
      } else if (kind === 'png') {
        saveBlob(await renderPng(art, PRINT_DPI), `${orderNumber} глаза.png`);
      } else {
        const png = await renderPng(art, SHEET_DPI);
        if (dirty.current) {
          dirty.current = false;
          await saveMutation.mutateAsync(state);
        }
        await onToApproval(png);
      }
    } catch (error) {
      toast.error(getErrorMessage(error, 'Не удалось собрать файл'));
    } finally {
      setBusy(null);
    }
  };

  const dpi = photo ? photoDpi(photo) : 0;
  const [tone, verdict] = QUALITY[photoQuality(dpi)];

  return (
    <div
      role="dialog"
      aria-label={`Макет «Глаза», заказ ${orderNumber}`}
      className="fixed inset-0 z-[60] flex flex-col bg-white"
      {...drop.handlers}
    >
      {drop.over && (
        <div
          role="status"
          className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border-4 border-dashed border-amber-400 bg-amber-50/90 text-xl font-semibold text-amber-900"
        >
          {photo ? 'Отпустите — фото заменится' : 'Отпустите фото здесь'}
        </div>
      )}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-4 py-2.5 sm:px-6">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold text-gray-900">
            Макет «Глаза» · заказ № {orderNumber}
          </h2>
          <p className="text-xs text-gray-500">
            {itemLabel && `${itemLabel} · `}28,8 × 24,8 см ·{' '}
            {saveMutation.isPending ? 'сохраняется…' : 'сохраняется сам'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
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
            disabled={!ready || !photo || busy !== null}
            title={
              photo
                ? 'Поставить макет на футболку и открыть лист согласования'
                : 'Сначала загрузите фото'
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-50"
          >
            <FileImage size={15} aria-hidden="true" />
            {busy === 'sheet' ? 'Ставим…' : 'В согласование'}
          </button>
          <button
            onClick={close}
            aria-label="Закрыть"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
          >
            <X size={22} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="relative min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-7xl gap-5 p-4 lg:grid-cols-[360px_1fr]">
          <div className="space-y-3">
            <Card
              title="Фото глаз"
              active={selected === 'photo'}
              onFocus={() => setSelected('photo')}
            >
              <div className="flex flex-wrap gap-2">
                <label
                  className={
                    photo
                      ? `${btn} cursor-pointer`
                      : 'flex w-full cursor-pointer flex-col items-center gap-1.5 rounded-lg border-2 border-dashed border-gray-300 bg-white px-3 py-6 text-center text-sm font-medium text-gray-700 transition-colors hover:border-amber-400 hover:bg-amber-50'
                  }
                >
                  <Upload size={photo ? 14 : 22} aria-hidden="true" />
                  {uploadMutation.isPending
                    ? 'Загружаем…'
                    : photo
                      ? 'Другое фото'
                      : 'Перетащите фото сюда или нажмите'}
                  <input
                    type="file"
                    accept={PHOTO_TYPES.join(',')}
                    className="hidden"
                    disabled={uploadMutation.isPending}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) takePhoto(file);
                      e.target.value = '';
                    }}
                  />
                </label>
                {photo && photoUrl && (
                  <button onClick={() => setMarking(true)} className={btn}>
                    <Eye size={14} aria-hidden="true" />
                    Отметить глаза
                  </button>
                )}
              </div>
              {photo && (
                <>
                  <p className="text-xs text-gray-500">
                    Заменить можно и мышью: бросьте новое фото в любое место окна.
                  </p>
                  <Slider
                    label="Крупнее"
                    value={(photo.scale / placePhoto(photo.width, photo.height).scale) * 100}
                    min={100}
                    max={1000}
                    unit="%"
                    onStart={remember}
                    onChange={(v) =>
                      setPhoto(
                        zoomPhoto(
                          photo,
                          (placePhoto(photo.width, photo.height).scale * v) / 100,
                        ),
                      )
                    }
                  />
                  <Slider
                    label="Наклон"
                    value={photo.rotation}
                    min={-180}
                    max={180}
                    step={0.5}
                    unit="°"
                    onStart={remember}
                    onChange={(v) => setPhoto(rotatePhoto(photo, v))}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    {([-90, 90] as const).map((turn) => (
                      <button
                        key={turn}
                        onClick={() => {
                          remember();
                          setPhoto(rotatePhoto(photo, photo.rotation + turn));
                        }}
                        aria-label={turn < 0 ? 'Повернуть влево' : 'Повернуть вправо'}
                        className={btn}
                      >
                        {turn < 0 ? <RotateCcw size={14} /> : <RotateCw size={14} />}
                      </button>
                    ))}
                    <label className="flex items-center gap-2 text-sm text-gray-700">
                      <input
                        type="checkbox"
                        checked={photo.gray}
                        onChange={(e) => {
                          remember();
                          setPhoto({ ...photo, gray: e.target.checked });
                        }}
                        className="h-4 w-4 rounded border-gray-300 accent-amber-500"
                      />
                      Чёрно-белое
                    </label>
                  </div>
                  <p className={`text-xs ${tone}`}>
                    {verdict} · {dpi} точек на дюйм
                  </p>
                </>
              )}
            </Card>

            {TEXT_KEYS.map((key) => (
              <TextCard
                key={key}
                {...CARDS[key]}
                spec={state[key]}
                shown={scene?.texts[key] ?? state[key]}
                active={selected === key}
                onFocus={() => setSelected(key)}
                onStart={remember}
                onText={(text) => patchText(key, { text })}
                onWeight={(weight: EyesWeight) => patchText(key, { weight })}
                onTune={(patch) => tuneText(key, patch)}
                onAuto={() => {
                  remember();
                  patchText(key, { auto: true });
                }}
              />
            ))}

            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 p-3">
              <span className="text-sm text-gray-600">Футболка:</span>
              {(
                [
                  ['white', 'Чёрная'],
                  ['black', 'Белая'],
                ] as const
              ).map(([ink, label]) => (
                <button
                  key={ink}
                  aria-pressed={state.ink === ink}
                  onClick={() => {
                    remember();
                    change({ ...state, ink });
                  }}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
                    state.ink === ink
                      ? 'bg-amber-500 text-white'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  {label}
                </button>
              ))}
              {!state.heart.auto && (
                <button
                  onClick={() => {
                    remember();
                    change({ ...state, heart: { ...state.heart, auto: true } });
                  }}
                  className="ml-auto text-xs font-medium text-amber-700 hover:underline"
                >
                  Вернуть сердечко к имени
                </button>
              )}
            </div>
          </div>

          <div className="space-y-2 lg:sticky lg:top-4 lg:self-start">
            {fontError ? (
              <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
                Шрифт не загрузился: {getErrorMessage(fontError, 'нет ответа сервера')}.
                Обновите страницу.
              </p>
            ) : scene ? (
              <EyesCanvas
                state={state}
                scene={scene}
                photoUrl={photoUrl}
                selected={selected}
                onSelect={setSelected}
                onBeforeChange={remember}
                onChange={change}
              />
            ) : (
              <p role="status" className="p-10 text-center text-sm text-gray-500">
                Загружаем шрифт…
              </p>
            )}
            {scene?.warnings.map((warning) => (
              <p
                key={warning}
                className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
              >
                {warning}
              </p>
            ))}
            <p className="text-xs text-gray-500">
              Надпись тяните мышью, угол меняет размер, кружок сбоку — ширину
              букв. Фото: тянуть и крутить колесо. Стрелки двигают точно,
              Ctrl+Z отменяет.
            </p>
          </div>
        </div>

        {marking && photo && photoUrl && (
          <EyesMarker
            photo={photo}
            photoUrl={photoUrl}
            onCancel={() => setMarking(false)}
            onDone={(a, b) => {
              remember();
              setPhoto(alignByEyes(photo, a, b));
              setMarking(false);
            }}
          />
        )}
      </div>
    </div>
  );
}
