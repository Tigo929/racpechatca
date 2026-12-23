import type { PhotoWindow } from '../print-editor/photo-window';

/**
 * Буквы принтов «ПАПА» и «PAPA» — окна под фотографии.
 *
 * Нарисованы под фото, а не взяты из шрифта: у буквы почти прямоугольник,
 * внутри «А» и «P» нет дырки, а вырез ножек — внизу, где на снимках редко
 * бывают лица. Верх у «А» шире, чем в прежнем шаблоне владельца, поэтому
 * фото видно больше, а слово по-прежнему читается.
 *
 * Размер листа — как у шаблонов papa.pdf и ПАПА.pdf: 28,5 × 10,4 см.
 */

export const SHEET = { width: 807.874, height: 294.307 } as const;

/** Команды контура: из них и рисунок на экране, и вырез в PDF. */
export type PathCommand =
  | ['M' | 'L', number, number]
  | ['C', number, number, number, number, number, number];

export interface Letter {
  char: string;
  window: PhotoWindow;
  path: PathCommand[];
  /** Тот же контур строкой — для SVG и холста. */
  d: string;
}

/** ru — ПАПА кириллицей, en — PAPA латиницей. */
export type PapaWord = 'ru' | 'en';

const H = SHEET.height;

/** Ножки «П»: вырез выше, чем у «А», — так буквы не путаются. */
function pe(x: number, w: number): PathCommand[] {
  const cut = { w: 56, h: 92 };
  const left = x + (w - cut.w) / 2;
  const right = left + cut.w;
  return [
    ['M', x, 0],
    ['L', x + w, 0],
    ['L', x + w, H],
    ['L', right, H],
    ['L', right, H - cut.h],
    ['L', left, H - cut.h],
    ['L', left, H],
    ['L', x, H],
  ];
}

/** «А» — трапеция; стенки выреза наклонены вместе с боками. */
function a(x: number, w: number, top: number): PathCommand[] {
  const cut = { w: 54, h: 58 };
  const slope = (w - top) / 2;
  const left = x + (w - cut.w) / 2;
  const right = left + cut.w;
  const lean = (slope * cut.h) / H;
  return [
    ['M', x + slope, 0],
    ['L', x + w - slope, 0],
    ['L', x + w, H],
    ['L', right, H],
    ['L', right - lean, H - cut.h],
    ['L', left + lean, H - cut.h],
    ['L', left, H],
    ['L', x, H],
  ];
}

/** Латинская «P»: широкая чаша в две трети высоты и толстая ножка. */
function p(x: number, w: number): PathCommand[] {
  const stem = 84;
  const bowl = 206;
  const r = 84;
  const k = r * (1 - 0.5523); // дуга четверти круга кривой Безье
  const right = x + w;
  return [
    ['M', x, 0],
    ['L', right - r, 0],
    ['C', right - k, 0, right, k, right, r],
    ['L', right, bowl - r],
    ['C', right, bowl - k, right - k, bowl, right - r, bowl],
    ['L', x + stem, bowl],
    ['L', x + stem, H],
    ['L', x, H],
  ];
}

const n = (v: number) => String(Math.round(v * 1000) / 1000);

function letter(
  char: string,
  x: number,
  w: number,
  path: PathCommand[],
): Letter {
  return {
    char,
    window: { x, y: 0, w, h: H },
    path,
    d: `${path.map(([type, ...at]) => type + at.map(n).join(' ')).join('')}Z`,
  };
}

/** Четыре буквы в ряд от края до края листа. */
function row(
  first: {
    char: string;
    w: number;
    draw: (x: number, w: number) => PathCommand[];
  },
  topOfA: number,
  /** Просветы: между первой парой букв, между парами. */
  gaps: { inside: number; between: number },
): Letter[] {
  const wide = (SHEET.width - 2 * gaps.inside - gaps.between) / 2 - first.w;
  const pair = first.w + gaps.inside + wide + gaps.between;
  return [0, pair].flatMap((x) => {
    const second = x + first.w + gaps.inside;
    return [
      letter(first.char, x, first.w, first.draw(x, first.w)),
      letter(
        first.char === 'П' ? 'А' : 'A',
        second,
        wide,
        a(second, wide, topOfA),
      ),
    ];
  });
}

export const LETTERS: Record<PapaWord, Letter[]> = {
  ru: row({ char: 'П', w: 184, draw: pe }, 112, { inside: 14, between: 14 }),
  // «A» подходит к чаше «P» ближе: сверху у них и так просвет.
  en: row({ char: 'P', w: 188, draw: p }, 116, { inside: 6, between: 14 }),
};

export const WORD_LABEL: Record<PapaWord, string> = {
  ru: 'ПАПА',
  en: 'PAPA',
};
