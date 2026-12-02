import type { Prisma } from 'src/generated/prisma/client';

/**
 * Фильтры своего направления в списке заказов (02.12.2026, решение владельца).
 *
 * У фото, футболок и холстов разные процессы, а фильтры были одним шаблоном
 * на всех. Теперь у каждого направления свои: у фото — срочность и формат,
 * у футболок — макет и чьё изделие, у холстов — размер и опции.
 *
 * Формат фото и размер холста в позициях записаны свободным текстом
 * («10х15», «Фото 10×15 без полей», «паларойд», «Polaroid», «50×70 см»),
 * поэтому группа — это набор написаний, а не одно значение.
 */

export const PHOTO_FORMAT_GROUPS = [
  '10x15',
  '7.5x10',
  'polaroid',
  'instax',
  'a4',
] as const;
export type PhotoFormatGroup = (typeof PHOTO_FORMAT_GROUPS)[number];

/** Как группа формата пишется в позициях: кириллица и латиница, «х», «x» и «×». */
const PHOTO_FORMAT_SPELLINGS: Record<PhotoFormatGroup, string[]> = {
  '10x15': ['10х15', '10x15', '10×15'],
  '7.5x10': ['7,5х10', '7,5x10', '7,5×10', '7.5х10', '7.5x10', '7.5×10'],
  polaroid: ['палар', 'паларо', 'polaroid'],
  instax: ['инстак', 'иснтакс', 'instax'],
  a4: ['а4', 'a4'],
};

/** Все написания размера холста: «60x90», «60х90», «60×90». */
export function canvasSizeSpellings(size: string): string[] {
  const [w, h] = size.split('x');
  return ['x', 'х', '×'].map((sep) => `${w}${sep}${h}`);
}

const anyContains = (field: string, words: string[]) =>
  words.map((w) => ({ [field]: { contains: w, mode: 'insensitive' as const } }));

export interface CategoryFilterQuery {
  urgent?: 'true' | 'false';
  photoFormat?: PhotoFormatGroup;
  mockup?: 'none' | 'waiting' | 'approved';
  clientItem?: 'true' | 'false';
  canvasSize?: string;
  canvasVarnish?: 'true';
  canvasFrame?: 'true';
}

/**
 * Условия для фильтров направления. Каждое — отдельный элемент AND, чтобы
 * не перезаписать соседние условия того же поля в общем where.
 */
export function categoryFilterWhere(
  q: CategoryFilterQuery,
): Prisma.OrderPhotoWhereInput[] {
  const and: Prisma.OrderPhotoWhereInput[] = [];

  if (q.urgent) and.push({ isUrgent: q.urgent === 'true' });

  if (q.photoFormat) {
    and.push({
      items: {
        some: {
          OR: anyContains('formatPaper', PHOTO_FORMAT_SPELLINGS[q.photoFormat]),
        },
      },
    });
  }

  if (q.mockup === 'none') and.push({ approvals: { none: {} } });
  if (q.mockup === 'approved') and.push({ approvals: { some: { status: 'APPROVED' } } });
  if (q.mockup === 'waiting') {
    // Макет есть, но клиент ещё не подтвердил ни одну версию.
    and.push({ approvals: { some: {} } });
    and.push({ approvals: { none: { status: 'APPROVED' } } });
  }

  if (q.clientItem === 'true') and.push({ tshirtItems: { some: { clientItem: true } } });
  if (q.clientItem === 'false') {
    and.push({ tshirtItems: { some: {} } });
    and.push({ tshirtItems: { none: { clientItem: true } } });
  }

  if (q.canvasSize) {
    const spellings = canvasSizeSpellings(q.canvasSize);
    and.push({
      canvasItems: {
        some: {
          OR: [
            ...anyContains('sizeKey', spellings),
            ...anyContains('formatCanvas', spellings),
          ],
        },
      },
    });
  }
  if (q.canvasVarnish) and.push({ canvasItems: { some: { varnish: true } } });
  if (q.canvasFrame) and.push({ canvasItems: { some: { frame: true } } });

  return and;
}
