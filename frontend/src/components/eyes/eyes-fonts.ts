import { parse, type Font } from 'opentype.js';
import { eyesLayoutsApi } from '../../api/eyesLayouts';
import type { Ink, TextShaper } from './eyes-layout';
import type { EyesWeight } from './eyes-state';

/**
 * Буквы в кривые.
 *
 * Кернинг выключен намеренно: так же набирает этот шрифт Illustrator
 * владельца, и макеты из редактора совпадают с прежними до десятой пункта.
 */
const OPTIONS = { kerning: false } as const;

export async function loadEyesFont(weight: EyesWeight): Promise<Font> {
  return parse(await eyesLayoutsApi.fetchFont(weight));
}

export function createShaper(
  fonts: Partial<Record<EyesWeight, Font>>,
): TextShaper {
  const fontOf = (weight: EyesWeight) => {
    const font = fonts[weight] ?? Object.values(fonts)[0];
    if (!font) throw new Error('Шрифт ещё не загружен');
    return font;
  };
  const pathOf = (
    line: string,
    weight: EyesWeight,
    tracking: number,
    size: number,
  ) =>
    fontOf(weight).getPath(line, 0, 0, size, {
      ...OPTIONS,
      letterSpacing: tracking / 1000,
    } as Parameters<Font['getPath']>[4]);

  return {
    measure(line, weight, tracking): Ink {
      // Меряем крупно и делим: у мелкого размера съедаются доли пункта.
      const box = pathOf(line, weight, tracking, 1000).getBoundingBox();
      return {
        x1: box.x1 / 1000,
        x2: box.x2 / 1000,
        y1: box.y1 / 1000,
        y2: box.y2 / 1000,
      };
    },

    outline(line, { weight, tracking, size, stretch }, x, y) {
      const X = (v: number) => round(x + v * stretch);
      const Y = (v: number) => round(y + v);
      return pathOf(line, weight, tracking, size)
        .commands.map((c) => {
          switch (c.type) {
            case 'M':
            case 'L':
              return `${c.type}${X(c.x)} ${Y(c.y)}`;
            case 'Q':
              return `Q${X(c.x1)} ${Y(c.y1)} ${X(c.x)} ${Y(c.y)}`;
            case 'C':
              return `C${X(c.x1)} ${Y(c.y1)} ${X(c.x2)} ${Y(c.y2)} ${X(c.x)} ${Y(c.y)}`;
            default:
              return 'Z';
          }
        })
        .join('');
    },

    missing(text, weight) {
      const font = fontOf(weight);
      const lost = [...text].filter(
        (char) => char.trim() !== '' && font.charToGlyphIndex(char) === 0,
      );
      return [...new Set(lost)];
    },
  };
}

const round = (v: number) => Math.round(v * 1000) / 1000;
