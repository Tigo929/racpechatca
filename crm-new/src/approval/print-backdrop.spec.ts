import sharp from 'sharp';
import {
  BACKDROP_LIGHT,
  BACKDROP_MID,
  BACKDROP_DARK,
  pickBackdrop,
} from './print-backdrop';

/** Полоса заданного цвета на прозрачном фоне — как буква принта. */
const print = (...colors: string[]) =>
  sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400">` +
        colors
          .map(
            (color, i) =>
              `<rect x="40" y="${30 + i * 90}" width="520" height="50" fill="${color}"/>`,
          )
          .join('') +
        `</svg>`,
    ),
  )
    .png()
    .toBuffer();

describe('фон под принтом', () => {
  it.each([
    ['белый принт', ['#ffffff']],
    ['чёрный принт', ['#000000']],
    ['белый и чёрный вместе', ['#ffffff', '#111111']],
    ['цветной', ['#fde047', '#7f1d1d', '#ffffff']],
  ])('%s виден на обычном фоне', async (_name, colors) => {
    expect(await pickBackdrop(await print(...colors))).toBe(BACKDROP_MID);
  });

  it('принт в тон обычному фону уходит на светлый', async () => {
    expect(await pickBackdrop(await print('#64748b', '#5b6b80'))).toBe(
      BACKDROP_LIGHT,
    );
  });

  it('серый с белым — на тёмный: на светлом пропало бы белое', async () => {
    expect(await pickBackdrop(await print('#7c8aa0', '#ffffff'))).toBe(
      BACKDROP_DARK,
    );
  });

  it('пустой прозрачный файл не роняет лист', async () => {
    expect(await pickBackdrop(await print())).toBe(BACKDROP_MID);
  });
});
