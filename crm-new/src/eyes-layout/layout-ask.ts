import {
  marketplaceLine,
  type MarketplaceLine,
} from 'src/marketplace/ozon/article-lineup';
import type { AskKind } from './dto/eyes-layout.dto';

/**
 * «Пришлите данные для макета» — сообщение клиенту (23.12.2026, просьба
 * владельца). Пункты идут в том же порядке, что поля редактора: ответ
 * клиента переносится сверху вниз, ничего не ища.
 */

export interface AskItem {
  marketplaceArticle?: string | null;
  /** Шаблон обычного заказа: артикула площадки у него нет. */
  template?: string | null;
  color: string;
  size: string;
  quantity: number;
}

export interface AskOrder {
  /** Номер, который знает клиент: у заказа с площадки — её номер. */
  number: string;
  items: AskItem[];
}

/** Дизайн футболки: с площадки — по артикулу, в обычном заказе — по шаблону. */
function designOf(item: AskItem): MarketplaceLine {
  if (!item.marketplaceArticle && item.template === 'eyes') return 'eyes';
  return marketplaceLine(item.marketplaceArticle);
}

/** Футболки под этот макет. По артикулу не узнали — берём все неизвестные. */
function itemsFor(items: AskItem[], kind: AskKind): AskItem[] {
  const own = items.filter((item) => designOf(item) === kind);
  return own.length > 0
    ? own
    : items.filter((item) => ['other', 'custom'].includes(designOf(item)));
}

const EYES = [
  '1️⃣ Фото глаз. Лицо прямо, глаза открыты, хороший свет',
  '2️⃣ Фраза под глазами. Например: THOSE EYES MY LUCK',
  '3️⃣ Имя. Например: SOFA',
  '4️⃣ Дата. Например: 08/05/25',
];

const NUMBERS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣'];

/** Слово на футболке; null — в заказе есть и ПАПА, и PAPA либо не сказано. */
function papaWord(items: AskItem[]): string | null {
  const words = new Set(
    items.map((item) =>
      marketplaceLine(item.marketplaceArticle) !== 'papa'
        ? null
        : /^[а-яё]/i.test(item.marketplaceArticle?.trim() ?? '')
          ? 'ПАПА'
          : 'PAPA',
    ),
  );
  return words.size === 1 ? [...words][0] : null;
}

/** Кастом печатаем как прислали: условия — словами владельца (24.12.2026). */
const CUSTOM = [
  'Печать с одной стороны, размер принта до формата А4.',
  '',
  'Пришлите, пожалуйста, готовую фотографию или макет. В каком виде вы их пришлёте, в таком мы и напечатаем.',
  'Лучше отправить файлом: тогда фото не потеряет качество.',
  '',
  'Если фото нужно дополнительно обработать, мы можем это сделать, но в сумму заказа обработка не входит.',
];

/** Несколько футболок перечислим ниже списком, одну называем сразу. */
function customOrdered(items: AskItem[], total: number): string {
  if (total !== 1) return 'Вы заказали футболки со своим принтом.';
  const [{ color, size }] = items;
  return `Вы заказали футболку со своим принтом: цвет ${color.toLowerCase()}, размер ${size}.`;
}

export function buildLayoutAsk(
  order: AskOrder,
  kind: AskKind,
  /** Telegram набирает номер моноширинным: он копируется одним нажатием. */
  channel: 'telegram' | 'other' = 'telegram',
): string {
  const items = itemsFor(order.items, kind);
  const number = channel === 'telegram' ? `\`${order.number}\`` : order.number;
  const word = kind === 'papa' ? papaWord(items) : null;
  const total = items.reduce((sum, item) => sum + item.quantity, 0);
  const what =
    kind === 'eyes' ? 'футболка с глазами' : `футболка «${word ?? 'Папа'}»`;
  const lines = [
    'Здравствуйте! 👋',
    kind === 'custom'
      ? `${customOrdered(items, total)} Заказ ${number}.`
      : `Готовим ваш заказ ${number}: ${what}.`,
    '',
  ];

  if (kind === 'custom') {
    lines.push(...CUSTOM);
  } else if (kind === 'eyes') {
    lines.push(
      'Чтобы собрать макет, пришлите, пожалуйста, по порядку:',
      '',
      ...EYES,
      '',
      'Если какая-то надпись не нужна, так и напишите.',
      'Фото лучше отправить файлом: тогда оно не потеряет качество.',
    );
  } else {
    lines.push(
      'Для макета нужны 4 фотографии, по одной в каждую букву. Пришлите их, пожалуйста, в том порядке, в каком они должны стоять:',
      '',
      ...NUMBERS.map(
        (n, i) =>
          `${n} Фото для ${['первой', 'второй', 'третьей', 'четвёртой'][i]} буквы${word ? ` «${word[i]}»` : ''}`,
      ),
      '',
      'Лучше подойдут вертикальные снимки, где лица не у самого края.',
      'Отправьте их файлами: тогда они не потеряют качество.',
    );
  }

  if (total > 1) {
    lines.push(
      '',
      `Футболок в заказе ${total}, пришлите ${kind === 'custom' ? 'фото' : 'данные'} для каждой:`,
      ...items.map(
        (item) =>
          `• ${item.color}, размер ${item.size}${item.quantity > 1 ? ` × ${item.quantity} шт` : ''}`,
      ),
    );
  }
  lines.push(
    '',
    'Макет пришлём сюда на согласование. Печатаем только после вашего подтверждения.',
  );
  return lines.join('\n');
}
