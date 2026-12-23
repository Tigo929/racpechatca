import { useCallback, useMemo, useState } from 'react';
import { useMutation, useQueries } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Eye, Upload } from 'lucide-react';
import { eyesLayoutsApi } from '../../api/eyesLayouts';
import { useBlobUrl } from '../../hooks/useBlobUrl';
import { positionLabel } from '../../utils/approval-coverage';
import { getErrorMessage } from '../../utils/get-error-message';
import { EditorShell } from '../print-editor/EditorShell';
import { GrayButton } from '../print-editor/GrayButton';
import { PhotoTools } from '../print-editor/PhotoTools';
import { Card, btn } from '../print-editor/controls';
import { PHOTO_TYPES, photoProblem } from '../print-editor/photo-files';
import type { LayoutEditorProps } from '../print-editor/layout-design';
import { loadImage } from '../print-editor/render';
import { useEditorKeys } from '../print-editor/useEditorKeys';
import { useFileDrop } from '../print-editor/useFileDrop';
import { useLayoutEditor } from '../print-editor/useLayoutEditor';
import { TextCard } from './EyesControls';
import { EyesCanvas, type EyesTarget } from './EyesCanvas';
import { EyesMarker } from './EyesMarker';
import { renderPdf, renderPng } from './eyes-export';
import { createShaper, loadEyesFont } from './eyes-fonts';
import { buildScene, manualText } from './eyes-layout';
import { PHOTO_WINDOW, alignByEyes, placePhoto } from './eyes-photo';
import {
  TEXT_KEYS,
  inkForShirt,
  parseEyesState,
  type EyesState,
  type EyesText,
  type EyesWeight,
  type TextKey,
} from './eyes-state';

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
  output,
  item,
  ask,
  onClose,
  onToApproval,
}: LayoutEditorProps) {
  const editor = useLayoutEditor<EyesState>(layout, () =>
    parseEyesState(layout.state, inkForShirt(item?.color)),
  );
  const { state, change, remember, forget, patchCached, flush } = editor;
  const [selected, setSelected] = useState<EyesTarget | null>(null);
  const [marking, setMarking] = useState(false);

  const close = useCallback(() => {
    // Ошибку сохранения покажет сам редактор раскладки.
    void flush().catch(() => undefined);
    onClose();
  }, [flush, onClose]);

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

  useEditorKeys({
    onEscape: marking ? () => setMarking(false) : close,
    undo: editor.undo,
    redo: editor.redo,
    remember,
    onArrow: selected ? nudge : null,
  });

  /* ── Фото ───────────────────────────────────────────────── */

  const photoUrl = useBlobUrl(
    layout.photoFile ? `${layout.id}:${layout.photoFile}` : null,
    () => eyesLayoutsApi.fetchPhoto(layout.id),
  );
  const { photo } = state;

  const uploadMutation = useMutation({
    mutationFn: (file: File) => eyesLayoutsApi.uploadPhoto(layout.id, file),
    onSuccess: (updated) => {
      patchCached(() => updated);
      if (!updated.photoWidth || !updated.photoHeight) return;
      /*
       * Прежние шаги держат размеры старого снимка: «Отменить» наложило бы
       * их на новый. Поэтому история начинается заново.
       */
      forget();
      change((prev) => ({
        ...prev,
        photo: placePhoto(
          updated.photoWidth!,
          updated.photoHeight!,
          prev.photo?.gray,
        ),
      }));
      setSelected('photo');
      setMarking(true);
    },
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Фото не загрузилось')),
  });

  /** Фото принимаем одинаково — выбранное кнопкой и брошенное мышью. */
  const takePhoto = (file: File) => {
    if (uploadMutation.isPending) return;
    const problem = photoProblem(file);
    if (problem) {
      toast.error(problem);
      return;
    }
    uploadMutation.mutate(file);
  };
  const drop = useFileDrop(([file]) => takePhoto(file));

  const setPhoto = (next: EyesState['photo']) =>
    change({ ...state, photo: next });

  /* ── Готовые файлы ──────────────────────────────────────── */

  const ready = scene !== null && allFonts && (!photo || photoUrl !== null);

  const artwork = async () => {
    if (!scene) throw new Error('Шрифт ещё не загружен');
    return {
      scene,
      ink: state.ink,
      photo,
      image: photo && photoUrl ? await loadImage(photoUrl) : null,
    };
  };

  return (
    <EditorShell
      design="Глаза"
      orderNumber={orderNumber}
      itemLabel={item ? positionLabel(item) : null}
      size="28,8 × 24,8 см"
      ask={ask}
      history={editor}
      drop={drop}
      dropText={photo ? 'Отпустите — фото заменится' : 'Отпустите фото здесь'}
      output={output}
      ready={ready}
      missing={photo ? null : 'Фото ещё нет — окно будет пустым'}
      renderPng={async (dpi) => renderPng(await artwork(), dpi)}
      renderPdf={async () => renderPdf(await artwork())}
      onToApproval={async (png) => {
        await flush();
        await onToApproval(png);
      }}
      onClose={close}
    >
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
                <PhotoTools
                  photo={photo}
                  window={PHOTO_WINDOW}
                  onStart={remember}
                  onChange={setPhoto}
                />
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
          <GrayButton
            photos={[photo]}
            onStart={remember}
            onChange={(gray) => photo && setPhoto({ ...photo, gray })}
          />
          {fontError ? (
            <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
              Шрифт не загрузился:{' '}
              {getErrorMessage(fontError, 'нет ответа сервера')}. Обновите
              страницу.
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
            букв. Фото: тянуть и крутить колесо. Стрелки двигают точно, Ctrl+Z
            отменяет.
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
    </EditorShell>
  );
}
