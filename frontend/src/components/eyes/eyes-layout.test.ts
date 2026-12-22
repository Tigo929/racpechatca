import { describe, expect, it } from 'vitest';
import {
  buildScene,
  manualText,
  transformPath,
  type TextShaper,
} from './eyes-layout';
import { emptyEyesState, parseEyesState, SHEET, type EyesState } from './eyes-state';

/**
 * Ненастоящий шрифт с известными размерами: каждая буква шириной в
 * половину размера, у «р» и «g» — хвостик. Настоящий в тесты не кладём:
 * он платный и живёт на сервере.
 */
const shaper: TextShaper = {
  measure: (line) => ({
    x1: 0,
    x2: line.length * 0.5,
    y1: -0.72,
    y2: /[рg]/.test(line) ? 0.2 : 0.01,
  }),
  outline: (line, text, x, y) =>
    `M${x} ${y}L${x + line.length * 0.5 * text.size * text.stretch} ${y}Z`,
  missing: (text) => [...text].filter((char) => char === '❤'),
};

const state = (texts: Partial<Record<'phrase' | 'name' | 'date', string>>) => {
  const base = emptyEyesState('white');
  for (const [key, text] of Object.entries(texts))
    base[key as 'name'] = { ...base[key as 'name'], text };
  return base;
};
const build = (s: EyesState) => buildScene(s, shaper);

describe('автоподгонка текста', () => {
  it('короткую фразу не растягивает и ставит по середине', () => {
    const { phrase } = build(state({ phrase: 'LUCK' })).texts;
    expect(phrase!.stretch).toBe(1);
    expect(phrase!.box.x + phrase!.box.w / 2).toBeCloseTo(407.6, 1);
  });

  it('длинную сначала сжимает до 64 %, и только потом уменьшает', () => {
    const medium = build(state({ phrase: 'x'.repeat(35) })).texts.phrase!;
    expect(medium.size).toBe(61.5);
    expect(medium.stretch).toBeGreaterThan(0.64);
    expect(medium.stretch).toBeLessThan(1);

    const long = build(state({ phrase: 'x'.repeat(80) })).texts.phrase!;
    expect(long.stretch).toBe(0.64);
    expect(long.size).toBeLessThan(61.5);
    expect(long.box.w).toBeLessThanOrEqual(812);
  });

  it('любые длины остаются на листе и ни на что не наезжают', () => {
    for (const phrase of ['Да', 'x'.repeat(40), 'x'.repeat(150), 'раз\nдваg'])
      for (const name of ['Ян', 'Olga', 'Александра', 'x'.repeat(40)])
        for (const date of ['', '08/05/25', '14 февраля 2024']) {
          const scene = build(state({ phrase, name, date }));
          expect(scene.warnings, `${phrase} / ${name} / ${date}`).toEqual([]);
        }
  });

  it('имя и дата стоят по правому краю, сердечко — слева от имени', () => {
    const { texts, heart } = build(state({ name: 'SOFA', date: '08/05/25' }));
    expect(texts.name!.box.x + texts.name!.box.w).toBeCloseTo(813.5, 1);
    expect(texts.date!.box.x + texts.date!.box.w).toBeCloseTo(813.5, 1);
    expect(heart.x + heart.w).toBeCloseTo(texts.name!.box.x - 20.5, 1);
  });

  it('дата тянется до ширины имени, когда они близки', () => {
    const { texts } = build(state({ name: 'xxxxx', date: 'xxxxxxxx' }));
    expect(texts.date!.box.w).toBeCloseTo(texts.name!.box.w, 1);
  });
});

describe('ручная правка', () => {
  it('начинается с того, что подобралось само, — надпись не прыгает', () => {
    const auto = state({ name: 'Olga', date: '08/05/25' });
    const before = build(auto).texts.name!;
    const after = build({ ...auto, name: manualText(auto.name, before) });
    expect(after.texts.name!.box).toEqual(before.box);
    expect(after.texts.name!.d).toBe(before.d);
  });

  it('предупреждает о выходе за край, наложении и чужих символах', () => {
    const s = state({ name: 'Maria ❤', date: '08/05/25' });
    s.name = { ...s.name, auto: false, x: 1200, y: 690 };
    const { warnings } = build(s);
    expect(warnings).toContain('Имя выходит за край макета.');
    expect(warnings.some((w) => w.includes('«❤»'))).toBe(true);
    s.name = { ...s.name, x: 813, y: 690 };
    expect(build(s).warnings).toContain('Накладываются: имя и дата.');
  });
});

describe('раскладка из базы', () => {
  it('переживает сохранение без изменений', () => {
    const s = state({ phrase: 'LUCK', name: 'SOFA' });
    s.photo = { width: 10, height: 8, x: 1, y: 2, scale: 90, rotation: 3, gray: true };
    s.heart = { auto: false, x: 100, y: 200, scale: 1.5 };
    expect(parseEyesState(JSON.parse(JSON.stringify(s)), 'black')).toEqual(s);
  });

  it('пустое и мусор открываются чистым макетом', () => {
    const clean = emptyEyesState('black');
    expect(parseEyesState({}, 'black')).toEqual(clean);
    expect(parseEyesState(null, 'black')).toEqual(clean);
    expect(
      parseEyesState({ name: { weight: 'Comic', size: 'x' }, photo: { width: 0 } }, 'black'),
    ).toEqual(clean);
  });
});

it('кривые двигаются по своим осям', () => {
  expect(transformPath('M1 2L-3 .5C1 1 2 2 3 3Z', 2, 10, 100)).toBe(
    'M12 104L4 101C12 102 14 104 16 106Z',
  );
  expect(SHEET.width).toBeGreaterThan(SHEET.height);
});
