import { marketplacePrint, printKey } from '../../utils/marketplace-print';
import {
  isRaw,
  keepCovered,
  parsePhoto,
  placePhoto,
  type PlacedPhoto,
} from '../print-editor/photo-window';
import { LETTERS, type PapaWord } from './papa-letters';

/** Что хранит макет «Папа»: слово и по фото на каждую из четырёх букв. */

export interface LetterPhoto extends PlacedPhoto {
  /** Номер снимка на сервере: при обмене букв он переезжает вместе с фото. */
  photoId: string;
}

export interface PapaState {
  version: 1;
  word: PapaWord;
  letters: (LetterPhoto | null)[];
}

export const LETTER_COUNT = 4;

export function parsePapaState(value: unknown, word: PapaWord): PapaState {
  const raw = isRaw(value) ? value : {};
  const letters = Array.isArray(raw.letters) ? (raw.letters as unknown[]) : [];
  return {
    version: 1,
    word: raw.word === 'ru' || raw.word === 'en' ? raw.word : word,
    letters: Array.from({ length: LETTER_COUNT }, (_, i) => {
      const saved = letters[i];
      const photo = parsePhoto(saved);
      return photo && isRaw(saved) && typeof saved.photoId === 'string'
        ? { ...photo, photoId: saved.photoId }
        : null;
    }),
  };
}

/** Сколько букв уже с фотографией. */
export const filled = (state: PapaState) =>
  state.letters.filter(Boolean).length;

export function setLetter(
  state: PapaState,
  index: number,
  photo: LetterPhoto | null,
): PapaState {
  return {
    ...state,
    letters: state.letters.map((old, i) => (i === index ? photo : old)),
  };
}

/** Все фото слова сразу — чёрно-белые или снова цветные. */
export const setAllGray = (state: PapaState, gray: boolean): PapaState => ({
  ...state,
  letters: state.letters.map((photo) => photo && { ...photo, gray }),
});

/**
 * Ставит новый снимок в букву целиком.
 *
 * Высокий снимок сдвигаем вниз: лица обычно в верхней части кадра, а внизу
 * буквы вырез.
 */
export function placeInLetter(
  state: PapaState,
  index: number,
  file: { id: string; width: number; height: number },
): PapaState {
  const { window } = LETTERS[state.word][index];
  const photo = placePhoto(
    file.width,
    file.height,
    window,
    state.letters[index]?.gray ?? state.letters.some((l) => l?.gray),
  );
  const spare = photo.height * photo.scale - window.h;
  return setLetter(state, index, {
    ...keepCovered({ ...photo, y: spare * 0.2 }, window),
    photoId: file.id,
  });
}

/** Буквы разной ширины: после смены слова или места фото подгоняем заново. */
function refit(state: PapaState): PapaState {
  return {
    ...state,
    letters: state.letters.map(
      (photo, i) => photo && keepCovered(photo, LETTERS[state.word][i].window),
    ),
  };
}

export const setWord = (state: PapaState, word: PapaWord) =>
  refit({ ...state, word });

export function swapLetters(state: PapaState, a: number, b: number): PapaState {
  const letters = [...state.letters];
  [letters[a], letters[b]] = [letters[b], letters[a]];
  return refit({ ...state, letters });
}

/**
 * В какие буквы встанут загружаемые фото.
 *
 * Сначала та, над которой отпустили файл, потом пустые по порядку, и только
 * затем занятые — чтобы не затереть уже поставленное.
 */
export function slotsFor(
  count: number,
  letters: readonly (LetterPhoto | null)[],
  target: number | null,
  selected: number | null = null,
): number[] {
  const all = letters.map((_, i) => i);
  const empty = all.filter((i) => !letters[i]);
  const first = target ?? (empty.length === 0 ? selected : null);
  const order = [
    ...(first === null ? [] : [first]),
    ...empty,
    ...all.filter((i) => letters[i]),
  ];
  return [...new Set(order)].slice(0, count);
}

/** Футболка «Папа» с площадки: papa-black-M и ПАПА-black-M. */
export function isPapaArticle(article: string | null | undefined): boolean {
  const print = marketplacePrint(article);
  return print !== null && printKey(print.slug) === 'papa';
}

/**
 * На каком языке заказано слово. null — в артикуле этого не видно: нет
 * артикула или буквы в нём вперемешку.
 */
export function orderedWord(
  article: string | null | undefined,
): PapaWord | null {
  if (!isPapaArticle(article)) return null;
  const script = marketplacePrint(article)?.script;
  return script === 'cyrillic' ? 'ru' : script === 'latin' ? 'en' : null;
}

/** Над какой буквой событие; null — мимо букв. */
export function letterAt(target: EventTarget | null): number | null {
  const node =
    target instanceof Element ? target.closest('[data-letter]') : null;
  return node ? Number(node.getAttribute('data-letter')) : null;
}
