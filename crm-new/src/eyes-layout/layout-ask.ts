import { marketplaceLine } from 'src/marketplace/ozon/article-lineup';
import type { LayoutKind } from './dto/eyes-layout.dto';

/**
 * «Пришлите данные для макета» — сообщение клиенту (23.12.2026, просьба
 * владельца). Пункты идут в том же порядке, что поля редактора: ответ
 * клиента переносится сверху вниз, ничего не ища.
 */

export interface AskItem {
  marketplaceArticle?: string | null;
  color: string;
  size: string;
  quantity: number;
}

export interface AskOrder {
  /** Номер, который знает клиент: у заказа с площадки — её номер. */
  number: string;
  items: AskItem[];
}

/** Футболки под этот макет. По артикулу не узнали — берём все неизвестные. */
function itemsFor(items: AskItem[], kind: LayoutKind): AskItem[] {
  const own = items.filter(
    (item) => marketplaceLine(item.marketplaceArticle) === kind,
  );
  return own.length > 0
    ? own
    : items.filter((item) =>
        ['other', 'custom'].includes(marketplaceLine(item.marketplaceArticle)),
      );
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

export function buildLayoutAsk(
  order: AskOrder,
  kind: LayoutKind,
  /** Telegram набирает номер моноширинным: он копируется одним нажатием. */
  channel: 'telegram' | 'other' = 'telegram',
): string {
  const items = itemsFor(order.items, kind);
  const number = channel === 'telegram' ? `\`${order.number}\`` : order.number;
  const word = kind === 'papa' ? papaWord(items) : null;
  const what =
    kind === 'eyes' ? 'футболка с глазами' : `футболка «${word ?? 'Папа'}»`;
  const lines = [
    'Здравствуйте! 👋',
    `Готовим ваш заказ ${number}: ${what}.`,
    '',
  ];

  if (kind === 'eyes') {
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

  const total = items.reduce((sum, item) => sum + item.quantity, 0);
  if (total > 1) {
    lines.push(
      '',
      `Футболок в заказе ${total}, пришлите данные для каждой:`,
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
