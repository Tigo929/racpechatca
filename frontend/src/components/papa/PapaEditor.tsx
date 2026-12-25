import { useCallback, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { ArrowLeft, ArrowRight, Upload } from 'lucide-react';
import { eyesLayoutsApi } from '../../api/eyesLayouts';
import { useBlobUrls } from '../../hooks/useBlobUrls';
import { positionLabel } from '../../utils/approval-coverage';
import { getErrorMessage } from '../../utils/get-error-message';
import { EditorShell } from '../print-editor/EditorShell';
import { GrayButton } from '../print-editor/GrayButton';
import { PhotoTools } from '../print-editor/PhotoTools';
import { Card, btn } from '../print-editor/controls';
import { PHOTO_TYPES, photoProblem } from '../print-editor/photo-files';
import type { LayoutEditorProps } from '../print-editor/layout-design';
import {
  keepCovered,
  photoDpi,
  photoQuality,
} from '../print-editor/photo-window';
import { loadImage } from '../print-editor/render';
import { useEditorKeys } from '../print-editor/useEditorKeys';
import { useFileDrop } from '../print-editor/useFileDrop';
import { useLayoutEditor } from '../print-editor/useLayoutEditor';
import { inkForShirt } from '../eyes/eyes-state';
import { PapaCanvas } from './PapaCanvas';
import { renderPapaPdf, renderPapaPng } from './papa-export';
import { LETTERS, WORD_LABEL, type PapaWord } from './papa-letters';
import {
  LETTER_COUNT,
  filled,
  letterAt,
  orderedWord,
  parsePapaState,
  placeInLetter,
  setAllGray,
  setLetter,
  setWord,
  slotsFor,
  swapLetters,
  type PapaState,
} from './papa-state';
import { useLetterDrag } from './useLetterDrag';

const LANGUAGE: Record<PapaWord, string> = {
  ru: 'на русском',
  en: 'на английском',
};

const byName = (a: File, b: File) =>
  a.name.localeCompare(b.name, 'ru', { numeric: true });

/**
 * Редактор макета «Папа»: слово ПАПА или PAPA, в каждой букве своё фото.
 *
 * Четыре снимка можно бросить разом — они встанут по буквам в порядке имён.
 * Дальше каждый двигают и приближают прямо в букве. Сохраняется сам.
 */
export function PapaEditor({
  layout,
  orderNumber,
  output,
  item,
  ask,
  onClose,
  onToApproval,
}: LayoutEditorProps) {
  /** Слово из заказа: шаблон или артикул; null — не сказано. */
  const ordered = orderedWord(item);
  const editor = useLayoutEditor<PapaState>(layout, () =>
    parsePapaState(layout.state, ordered ?? 'ru'),
  );
  const { state, change, remember, flush } = editor;
  const [selected, setSelected] = useState<number | null>(null);
  const [loading, setLoading] = useState<number[]>([]);
  const input = useRef<HTMLInputElement>(null);
  /** Для какой буквы открыли выбор файла; null — для первой свободной. */
  const pickFor = useRef<number | null>(null);

  const letters = LETTERS[state.word];
  const photo = selected === null ? null : state.letters[selected];
  const urls = useBlobUrls(
    state.letters.flatMap((l) => (l ? [l.photoId] : [])),
    (id) => eyesLayoutsApi.fetchLetterPhoto(layout.id, id),
    (error) => toast.error(getErrorMessage(error, 'Фото не открылось')),
  );

  const close = useCallback(() => {
    // Ошибку сохранения покажет сам редактор раскладки.
    void flush().catch(() => undefined);
    onClose();
  }, [flush, onClose]);

  const nudge = useCallback(
    (dx: number, dy: number) => {
      if (selected === null) return;
      const current = state.letters[selected];
      if (!current) return;
      change(
        setLetter(
          state,
          selected,
          keepCovered(
            { ...current, x: current.x + dx, y: current.y + dy },
            LETTERS[state.word][selected].window,
          ),
        ),
      );
    },
    [selected, state, change],
  );

  useEditorKeys({
    onEscape: close,
    undo: editor.undo,
    redo: editor.redo,
    remember,
    onArrow: photo ? nudge : null,
  });

  /* ── Загрузка ───────────────────────────────────────────── */

  const takePhotos = async (files: File[], target: number | null) => {
    if (loading.length > 0) return;
    const good = files.filter((file) => {
      const problem = photoProblem(file);
      if (problem) toast.error(`${file.name}: ${problem}`);
      return !problem;
    });
    if (good.length === 0) return;
    if (good.length > LETTER_COUNT)
      toast(`Букв четыре — взяли первые ${LETTER_COUNT} фото`);
    // Порядок в пачке браузер не обещает — ставим по именам: 1.jpg, 2.jpg…
    const batch = [...good].sort(byName).slice(0, LETTER_COUNT);
    const slots = slotsFor(batch.length, state.letters, target, selected).sort(
      (a, b) => a - b,
    );
    remember();
    setLoading(slots);
    const results = await Promise.allSettled(
      batch.map((file) => eyesLayoutsApi.addLetterPhoto(layout.id, file)),
    );
    results.forEach((result, i) => {
      if (result.status === 'fulfilled')
        change((prev) => placeInLetter(prev, slots[i], result.value));
      else
        toast.error(
          `${batch[i].name}: ${getErrorMessage(result.reason, 'не загрузилось')}`,
        );
    });
    setLoading([]);
    setSelected(slots[0]);
  };

  const drop = useFileDrop((files, over) => {
    void takePhotos(files, letterAt(over));
  });

  /** Меняет фото двух букв местами; выбранным остаётся то, что двигали. */
  const swap = (a: number, b: number) => {
    remember();
    change((prev) => swapLetters(prev, a, b));
    setSelected(b);
  };
  const letterDrag = useLetterDrag(swap);

  const pick = (index: number | null) => {
    pickFor.current = index;
    input.current?.click();
  };

  /* ── Готовые файлы ──────────────────────────────────────── */

  const count = filled(state);
  const ready =
    loading.length === 0 &&
    count > 0 &&
    state.letters.every((l) => !l || urls[l.photoId]);
  const artwork = async () => ({
    state,
    images: await Promise.all(
      state.letters.map((l) => (l ? loadImage(urls[l.photoId]) : null)),
    ),
  });
  const weak = state.letters.flatMap((l, i) =>
    l && photoQuality(photoDpi(l)) === 'poor' ? [i] : [],
  );

  return (
    <EditorShell
      design="Папа"
      orderNumber={orderNumber}
      itemLabel={item ? positionLabel(item) : null}
      size="28,5 × 10,4 см"
      ask={ask}
      history={editor}
      drop={drop}
      dropText="Отпустите: на букву — фото встанет в неё, четыре сразу — по порядку"
      output={output}
      ready={ready}
      missing={
        count === LETTER_COUNT
          ? null
          : `Фото ${count} из ${LETTER_COUNT} — в макете будут не все буквы`
      }
      renderPng={async (dpi) => renderPapaPng(await artwork(), dpi)}
      renderPdf={async () => renderPapaPdf(await artwork())}
      onToApproval={async (png) => {
        await flush();
        await onToApproval(png);
      }}
      onClose={close}
    >
      <input
        ref={input}
        type="file"
        accept={PHOTO_TYPES.join(',')}
        multiple
        aria-label="Файлы фотографий"
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length > 0) void takePhotos(files, pickFor.current);
        }}
      />
      <div
        className="mx-auto grid max-w-7xl gap-5 p-4 lg:grid-cols-[360px_1fr]"
        {...letterDrag.area}
      >
        <div className="space-y-3">
          <div className="space-y-2 rounded-xl border border-gray-200 p-3">
            <p className="text-sm font-semibold text-gray-900">Слово</p>
            <div className="grid grid-cols-2 gap-2">
              {(['ru', 'en'] as const).map((word) => (
                <button
                  key={word}
                  aria-pressed={state.word === word}
                  onClick={() => {
                    if (state.word === word) return;
                    remember();
                    change(setWord(state, word));
                  }}
                  className={`rounded-lg px-3 py-2 text-sm font-medium ${
                    state.word === word
                      ? 'bg-amber-500 text-white'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  <span className="block text-base font-bold">
                    {WORD_LABEL[word]}
                  </span>
                  {LANGUAGE[word]}
                </button>
              ))}
            </div>
            {ordered && ordered !== state.word && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                В заказе {WORD_LABEL[ordered]} {LANGUAGE[ordered]}, а в макете{' '}
                {WORD_LABEL[state.word]} {LANGUAGE[state.word]}.
              </p>
            )}
          </div>

          <div className="space-y-2.5 rounded-xl border border-gray-200 p-3">
            <p className="text-sm font-semibold text-gray-900">
              Фотографии: {count} из {LETTER_COUNT}
            </p>
            <div className="grid grid-cols-4 gap-2">
              {letters.map((letter, i) => {
                const own = state.letters[i];
                return (
                  <button
                    key={i}
                    data-letter={i}
                    {...letterDrag.source(i, Boolean(own) && loading.length === 0)}
                    aria-label={`Буква ${i + 1}, ${letter.char}${own ? '' : ' — выбрать фото'}`}
                    aria-pressed={selected === i}
                    onClick={() => {
                      setSelected(i);
                      if (!own) pick(i);
                    }}
                    className={`relative flex aspect-[2/3] items-center justify-center overflow-hidden rounded-lg border-2 bg-gray-50 text-2xl font-black text-gray-400 ${
                      letterDrag.over === i
                        ? 'border-sky-500 ring-2 ring-sky-300'
                        : selected === i
                          ? 'border-amber-500'
                          : 'border-gray-200 hover:border-amber-300'
                    } ${letterDrag.from === i ? 'opacity-40' : ''} ${own ? 'cursor-grab' : ''}`}
                  >
                    {own && urls[own.photoId] ? (
                      <img
                        src={urls[own.photoId]}
                        alt=""
                        draggable={false}
                        className={`h-full w-full object-cover ${own.gray ? 'grayscale' : ''}`}
                      />
                    ) : (
                      letter.char
                    )}
                    <span className="absolute bottom-0 left-0 rounded-tr-md bg-white/90 px-1.5 text-xs font-semibold text-gray-700">
                      {i + 1}
                    </span>
                  </button>
                );
              })}
            </div>
            {count > 0 && (
              <p className="text-xs text-gray-500">
                Перетащите фото на другое — они поменяются местами.
              </p>
            )}
            <button
              onClick={() => pick(null)}
              disabled={loading.length > 0}
              className="flex w-full flex-col items-center gap-1 rounded-lg border-2 border-dashed border-gray-300 px-3 py-4 text-center text-sm font-medium text-gray-700 transition-colors hover:border-amber-400 hover:bg-amber-50 disabled:opacity-50"
            >
              <Upload size={20} aria-hidden="true" />
              {loading.length > 0
                ? 'Загружаем…'
                : 'Перетащите сразу 4 фото или нажмите'}
            </button>
          </div>

          {photo && selected !== null && (
            <Card
              title={`Буква ${selected + 1} — ${letters[selected].char}`}
              active
              onFocus={() => undefined}
            >
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => pick(selected)}
                  disabled={loading.length > 0}
                  className={btn}
                >
                  <Upload size={14} aria-hidden="true" />
                  Другое фото
                </button>
                {([-1, 1] as const).map((step) => (
                  <button
                    key={step}
                    disabled={!(selected + step in letters)}
                    onClick={() => swap(selected, selected + step)}
                    aria-label={
                      step < 0
                        ? 'Поменять с буквой слева'
                        : 'Поменять с буквой справа'
                    }
                    title={
                      step < 0
                        ? 'Поменять с буквой слева'
                        : 'Поменять с буквой справа'
                    }
                    className={btn}
                  >
                    {step < 0 ? (
                      <ArrowLeft size={14} />
                    ) : (
                      <ArrowRight size={14} />
                    )}
                  </button>
                ))}
              </div>
              <PhotoTools
                photo={photo}
                window={letters[selected].window}
                grayLabel="Чёрно-белая"
                onStart={remember}
                onChange={(next) => change(setLetter(state, selected, next))}
              />
            </Card>
          )}
        </div>

        <div className="space-y-2 lg:sticky lg:top-4 lg:self-start">
          <GrayButton
            photos={state.letters}
            onStart={remember}
            onChange={(gray) => change(setAllGray(state, gray))}
          />
          <PapaCanvas
            state={state}
            urls={urls}
            loading={loading}
            light={inkForShirt(item?.color) === 'black'}
            selected={selected}
            onSelect={setSelected}
            onPick={pick}
            onBeforeChange={remember}
            onChange={change}
          />
          {weak.length > 0 && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              Слабое фото: буква {weak.map((i) => i + 1).join(', ')}. На
              футболке будет мутно — попросите у клиента снимок крупнее.
            </p>
          )}
          <p className="text-xs text-gray-500">
            Щёлкните по букве: фото тяните мышью, колесо приближает, стрелки
            двигают точно. Бледно видно то, что не вошло в букву. Ctrl+Z
            отменяет.
          </p>
        </div>
      </div>
    </EditorShell>
  );
}
