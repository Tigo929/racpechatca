import { describe, expect, it } from 'vitest';
import { isPapaArticle } from '../../utils/tshirt-template';
import type { PlacedPhoto, PhotoWindow } from '../print-editor/photo-window';
import { LETTERS, SHEET, type PapaWord } from './papa-letters';
import {
  orderedWord,
  parsePapaState,
  placeInLetter,
  setWord,
  slotsFor,
  swapLetters,
  type PapaState,
} from './papa-state';

/** Все углы окна буквы попадают на снимок — дыр в принте нет. */
function covers(photo: PlacedPhoto, window: PhotoWindow) {
  const a = (-photo.rotation * Math.PI) / 180;
  return [-1, 1].every((i) =>
    [-1, 1].every((j) => {
      const x = (i * window.w) / 2 - photo.x;
      const y = (j * window.h) / 2 - photo.y;
      const px = (x * Math.cos(a) - y * Math.sin(a)) / photo.scale;
      const py = (x * Math.sin(a) + y * Math.cos(a)) / photo.scale;
      return (
        Math.abs(px) <= photo.width / 2 + 0.01 &&
        Math.abs(py) <= photo.height / 2 + 0.01
      );
    }),
  );
}

const files = [
  { id: 'a', width: 3000, height: 4000 },
  { id: 'b', width: 4000, height: 3000 },
  { id: 'c', width: 1000, height: 1000 },
  { id: 'd', width: 900, height: 2000 },
];
const full = (word: PapaWord) =>
  files.reduce<PapaState>(
    (state, file, i) => placeInLetter(state, i, file),
    parsePapaState({}, word),
  );
const allCovered = (state: PapaState) =>
  state.letters.every((l, i) => l && covers(l, LETTERS[state.word][i].window));

describe.each(['ru', 'en'] as const)('буквы %s', (word) => {
  const letters = LETTERS[word];

  it('четыре буквы занимают лист от края до края и не налезают', () => {
    expect(letters).toHaveLength(4);
    expect(letters[0].window.x).toBeCloseTo(0);
    const last = letters[3].window;
    expect(last.x + last.w).toBeCloseTo(SHEET.width);
    letters.slice(1).forEach(({ window }, i) => {
      const before = letters[i].window;
      expect(window.x).toBeGreaterThan(before.x + before.w);
    });
  });

  it('контур не выходит за окно под фото', () => {
    for (const { path, window } of letters)
      for (const [, ...at] of path)
        for (let i = 0; i < at.length; i += 2) {
          expect(at[i]).toBeGreaterThanOrEqual(window.x - 0.01);
          expect(at[i]).toBeLessThanOrEqual(window.x + window.w + 0.01);
          expect(at[i + 1]).toBeGreaterThanOrEqual(0);
          expect(at[i + 1]).toBeLessThanOrEqual(SHEET.height + 0.01);
        }
  });

  it('любое фото закрывает букву целиком', () => {
    expect(allCovered(full(word))).toBe(true);
  });
});

it('смена слова и обмен букв не оставляют дыр и не теряют фото', () => {
  const state = full('ru');
  const english = setWord(state, 'en');
  expect(english.letters.map((l) => l?.photoId)).toEqual(['a', 'b', 'c', 'd']);
  expect(allCovered(english)).toBe(true);

  const swapped = swapLetters(state, 0, 1);
  expect(swapped.letters.map((l) => l?.photoId)).toEqual(['b', 'a', 'c', 'd']);
  expect(allCovered(swapped)).toBe(true);
});

it('раскладка переживает сохранение, мусор в ней не ломает редактор', () => {
  const state = full('en');
  expect(parsePapaState(JSON.parse(JSON.stringify(state)), 'ru')).toEqual(
    state,
  );
  expect(parsePapaState(null, 'en')).toEqual({
    version: 1,
    word: 'en',
    letters: [null, null, null, null],
  });
  // Без номера снимка показывать нечего — буква считается пустой.
  expect(
    parsePapaState({ letters: [{ width: 1, height: 1, scale: 1 }] }, 'ru')
      .letters[0],
  ).toBeNull();
});

describe('куда встанут загруженные фото', () => {
  const { letters } = full('ru');
  const [one, , , four] = letters;

  it('пачка — по пустым буквам, поставленное не затирает', () => {
    expect(slotsFor(4, [null, null, null, null], null)).toEqual([0, 1, 2, 3]);
    expect(slotsFor(2, [one, null, null, four], null)).toEqual([1, 2]);
  });

  it('брошенное на букву — в неё, даже если она занята', () => {
    expect(slotsFor(1, [one, null, null, four], 3)).toEqual([3]);
  });

  it('все заняты — меняем выбранную', () => {
    expect(slotsFor(1, letters, null, 2)).toEqual([2]);
    expect(slotsFor(1, [one, null, null, four], null, 3)).toEqual([1]);
  });
});

it('слово заказа — по артикулу, а выбранный шаблон важнее', () => {
  const word = (
    marketplaceArticle: string | null,
    template?: 'papa-ru' | 'eyes',
  ) => orderedWord({ marketplaceArticle, template });
  expect(word('papa-black-L')).toBe('en');
  expect(word('ПАПА-black-XL')).toBe('ru');
  expect(word('eyes-black-M')).toBeNull();
  expect(word('eyes-black-M', 'papa-ru')).toBe('ru');
  expect(word('papa-black-L', 'papa-ru')).toBe('ru');
  expect(word('papa-black-L', 'eyes')).toBeNull();
  expect(orderedWord(undefined)).toBeNull();
  // Буквы вперемешку: «Папа» это точно, а на каком языке — не видно.
  expect(isPapaArticle('pаpa-black-M')).toBe(true);
  expect(word('pаpa-black-M')).toBeNull();
});
