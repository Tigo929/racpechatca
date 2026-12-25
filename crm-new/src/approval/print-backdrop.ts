import sharp from 'sharp';

/**
 * Фон, на котором принт видно целиком.
 *
 * Раньше поле под принтом было почти белым, и белые буквы «ONLY YOU» на нём
 * пропадали: исполнитель видел только фотографию глаз. На чёрном поле так же
 * пропал бы чёрный принт, поэтому обычный фон — средний серо-синий: с белым
 * и с чёрным он спорит одинаково.
 *
 * Если принт сам такого же тона, берём тот из запасных, на котором он виднее.
 */
export const BACKDROP_MID = '#6b7a90';
export const BACKDROP_LIGHT = '#f8fafc';
export const BACKDROP_DARK = '#111827';

/** Контраст, ниже которого край принта сливается с фоном. */
const MERGES_BELOW = 1.7;
/** Доля края, которую ещё не жалко потерять на обычном фоне. */
const TOLERATED = 0.2;
const SAMPLE = 420;

export async function pickBackdrop(print: Buffer): Promise<string> {
  const { data, info } = await sharp(print)
    .resize(SAMPLE, SAMPLE, { fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const solid = (x: number, y: number) =>
    x >= 0 &&
    y >= 0 &&
    x < width &&
    y < height &&
    data[(y * width + x) * channels + 3] > 96;

  // Сливаться с фоном может только край: середину фотографии видно всегда.
  const edge: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (
        solid(x, y) &&
        !(
          solid(x - 1, y) &&
          solid(x + 1, y) &&
          solid(x, y - 1) &&
          solid(x, y + 1)
        )
      ) {
        const i = (y * width + x) * channels;
        edge.push(luminance(data[i], data[i + 1], data[i + 2]));
      }
    }
  }
  if (edge.length === 0) return BACKDROP_MID;

  const lost = (color: string) => {
    const back = luminance(
      ...([1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)) as [
        number,
        number,
        number,
      ]),
    );
    return (
      edge.filter(
        (value) =>
          (Math.max(value, back) + 0.05) / (Math.min(value, back) + 0.05) <
          MERGES_BELOW,
      ).length / edge.length
    );
  };

  const usual = lost(BACKDROP_MID);
  if (usual <= TOLERATED) return BACKDROP_MID;
  const [best] = [BACKDROP_LIGHT, BACKDROP_DARK]
    .map((color) => ({ color, lost: lost(color) }))
    .sort((a, b) => a.lost - b.lost);
  return best.lost < usual / 2 ? best.color : BACKDROP_MID;
}

/** Относительная яркость по WCAG: 0 — чёрный, 1 — белый. */
function luminance(r: number, g: number, b: number): number {
  const [lr, lg, lb] = [r, g, b].map((value) => {
    const v = value / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}
