import { approvalRecipient } from 'src/approval/approval-delivery-state';
import {
  marketplaceLine,
  type MarketplaceLine,
} from 'src/marketplace/ozon/article-lineup';

/**
 * Кто перед нами — один и тот же человек в разных заказах.
 *
 * Карточки клиента в CRM нет: каждый заказ живёт сам по себе. Пока речь шла
 * о производстве, этого хватало. С отзывами перестало: постоянный заказчик
 * получал просьбу «оставьте отзыв» после каждой покупки, хотя отзыв он уже
 * оставил — первый раз это вежливость, третий выглядит как рассылка.
 *
 * Опознаём по способу связи: другого следа клиента у нас нет. Ключ строится
 * из того адреса, по которому мы с человеком и разговариваем, — ник в
 * Telegram, номер в MAX, диалог на Авито. Совпал ключ — тот же человек.
 *
 * Чего ключ не умеет и не притворяется, что умеет:
 *
 * • Покупателя Ozon без Telegram опознать нечем. Ссылка на чат кабинета
 *   своя у каждого отправления, идентификатор покупателя площадка нам не
 *   отдаёт. Такой заказ остаётся сам по себе — как было до этого правила.
 * • Один человек с двумя разными каналами (писал в Telegram, потом с Авито)
 *   посчитается двумя. Угадывать «наверное, это он же» мы не будем: цена
 *   ошибки — промолчать там, где стоило спросить.
 *
 * Возвращается именно строка-ключ, а не признак «это такой-то клиент»:
 * сравнивать ключи можно, а показывать их человеку незачем — в них лежат
 * его контактные данные.
 */

/** Нормализованный телефон: 8… и 7… — один и тот же номер. */
function phoneKey(value: string): string | null {
  const digits = value.replace(/\D/g, '');
  if (digits.length < 10) return null;
  const tail = digits.slice(-10);
  return `7${tail}`;
}

/**
 * Идентификатор диалога Авито из ссылки на переписку.
 *
 * Ссылка выглядит как …/profile/messenger/channel/u2i-VzQm…~2~L5Ba…
 * Раньше отсюда бралось слово «channel» — одно на всех, и все клиенты
 * с Авито считались одним человеком (30.11.2026, заказ 20261121-159).
 * Берём именно номер диалога: последний кусок пути до «?».
 */
function avitoChatKey(value: string): string | null {
  const match =
    /avito\.ru\/[^\s?#]*?(?:messenger|chat)\/(?:channel\/)?([\w~-]{6,})/i.exec(
      value,
    );
  const id = match?.[1];
  if (!id || /^(?:channel|messenger|chat)$/i.test(id)) return null;
  return id.toLowerCase();
}

export interface ClientIdentitySource {
  communicationPlatform?: string | null;
  urlCommunication?: string | null;
  clientTelegram?: string | null;
  /** Примечание заявки: «Телефон: …», «Telegram: …», «Email: …». */
  note?: string | null;
  /** Телефон получателя посылки (Ozon Доставка). */
  recipientPhone?: string | null;
  /** Заказ с площадки: отзыв там оставляют на товар, а не на нас. */
  isMarketplacePrint?: boolean | null;
  tshirtItems?: { marketplaceArticle?: string | null }[];
}

export function clientIdentity(order: ClientIdentitySource): string | null {
  /*
   * Ник в Telegram сильнее способа связи заказа. Покупатель с площадки
   * часто пишет нам в Telegram, и тогда это он же — тот самый человек,
   * которому мы писали в прошлый раз, даже если прошлый заказ был с сайта.
   */
  const nick =
    approvalRecipient(order.clientTelegram ?? null) ??
    (order.communicationPlatform === 'TELEGRAM'
      ? approvalRecipient(order.urlCommunication ?? null)
      : null);
  if (nick) return `tg:${nick.toLowerCase()}`;

  const url = (order.urlCommunication ?? '').trim();
  if (!url) return null;

  if (order.communicationPlatform === 'MAX') {
    const phone = phoneKey(url);
    return phone ? `max:${phone}` : null;
  }

  if (order.communicationPlatform === 'AVITO') {
    const chat = avitoChatKey(url);
    return chat ? `avito:${chat}` : null;
  }

  // Ozon и всё остальное: опознавать нечем — см. комментарий выше.
  return null;
}

/** «Телефон: …» → значение. Первая такая строка примечания. */
function noteValue(
  note: string | null | undefined,
  label: string,
): string | null {
  const re = new RegExp(`^\\s*${label}\\s*:\\s*(.+?)\\s*$`, 'im');
  return re.exec(note ?? '')?.[1]?.trim() || null;
}

/** Пользователь MAX по ссылке web.max.ru/311297094 — это не телефон. */
function maxUserId(url: string): string | null {
  const m = /max\.ru\/(?:u\/)?(\d{5,})\/?$/i.exec(url.trim());
  return m && !/^(?:\+?7|8)\d{10}$/.test(m[1]) ? m[1] : null;
}

/**
 * Все приметы человека в заказе (29.11.2026, просьба владельца).
 *
 * Одного ключа мало: человек писал в Telegram, а в следующий раз оставил
 * заявку с сайта с телефоном; или номер у него в ссылке MAX, а в другой
 * раз — в примечании. Здесь собирается всё, что есть: ник, телефон (из
 * примечания, получателя посылки, ссылки MAX), пользователь MAX, диалог
 * Авито, почта. Совпала хоть одна примета — это тот же человек.
 */
export function clientKeys(order: ClientIdentitySource): string[] {
  const keys = new Set<string>();
  const legacy = clientIdentity(order);
  if (legacy) keys.add(legacy);

  const url = (order.urlCommunication ?? '').trim();
  const nicks = [
    approvalRecipient(order.clientTelegram ?? null),
    order.communicationPlatform === 'TELEGRAM' ? approvalRecipient(url) : null,
    approvalRecipient(noteValue(order.note, 'Telegram')),
  ];
  for (const n of nicks) if (n) keys.add(`tg:${n.toLowerCase()}`);

  const phones = [
    noteValue(order.note, 'Телефон'),
    order.recipientPhone ?? null,
    noteValue(order.note, 'MAX'),
  ];
  if (order.communicationPlatform === 'MAX' && url && !maxUserId(url)) {
    phones.push(url);
  }
  for (const p of phones) {
    const k = p ? phoneKey(p) : null;
    if (k) {
      keys.add(`phone:${k}`);
      // Тот же номер, записанный как MAX, — тот же человек.
      keys.add(`max:${k}`);
    }
  }

  if (order.communicationPlatform === 'MAX' && url) {
    const id = maxUserId(url);
    if (id) keys.add(`maxid:${id}`);
  }

  const email = noteValue(order.note, 'Email')?.toLowerCase();
  if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    keys.add(`email:${email}`);
  }
  return [...keys];
}

/**
 * Все приметы людей, у которых хоть один заказ отвечает условию.
 *
 * Заказы сводятся в людей по общим приметам, и цепочкой тоже: заказ A
 * (ник + телефон) и заказ B (только телефон) — один человек; заказ C с
 * тем же ником — он же. Возвращаются приметы всех заказов такого человека,
 * так что новый заказ узнаётся по любой из них.
 */
export function personKeysWhere<T extends ClientIdentitySource>(
  orders: readonly T[],
  seed: (order: T) => boolean,
): Set<string> {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let c = k;
    while (c !== r) {
      const next = parent.get(c)!;
      parent.set(c, r);
      c = next;
    }
    return r;
  };
  const add = (k: string) => {
    if (!parent.has(k)) parent.set(k, k);
  };
  const perOrder = orders.map((o) => clientKeys(o));
  for (const keys of perOrder) {
    keys.forEach(add);
    for (let i = 1; i < keys.length; i++) {
      const a = find(keys[0]);
      const b = find(keys[i]);
      if (a !== b) parent.set(a, b);
    }
  }
  const seededRoots = new Set<string>();
  orders.forEach((o, i) => {
    if (seed(o) && perOrder[i].length) seededRoots.add(find(perOrder[i][0]));
  });
  const out = new Set<string>();
  for (const k of parent.keys()) if (seededRoots.has(find(k))) out.add(k);
  return out;
}

/** Тот же человек, что у одного из заказов, давших эти приметы. */
export function samePerson(
  order: ClientIdentitySource,
  keys: ReadonlySet<string>,
): boolean {
  return clientKeys(order).some((k) => keys.has(k));
}

/**
 * Писали ли мы этому человеку про отзыв раньше.
 *
 * Считается «писали», если по любому его прошлому заказу отзыв уже оставлен
 * или просьба уже отправлена. Второй случай важен не меньше первого: человек
 * мог просьбу прочитать и ничего не написать — это его право, и напоминать
 * ему о том же при следующей покупке не нужно.
 */
export function alreadyAskedIdentities(
  pastOrders: (ClientIdentitySource & {
    clientReviewLeft?: boolean | null;
    reviewRequestSentAt?: Date | null;
  })[],
): Set<string> {
  const wasAsked = (o: (typeof pastOrders)[number]) =>
    Boolean(o.clientReviewLeft || o.reviewRequestSentAt);
  const asked = personKeysWhere(pastOrders, wasAsked);

  // Отдельно — про какой товар с площадки спрашивали: см. isAlreadyAsked.
  const lines = new Set(
    pastOrders
      .filter((o) => o.isMarketplacePrint && wasAsked(o))
      .flatMap(marketplaceLinesOf),
  );
  for (const line of lines) {
    const keys = personKeysWhere(
      pastOrders,
      (o) =>
        Boolean(o.isMarketplacePrint) &&
        wasAsked(o) &&
        marketplaceLinesOf(o).includes(line),
    );
    for (const key of keys) asked.add(lineKey(key, line));
  }
  return asked;
}

/** Какие товары в заказе с площадки: «Глаза», «Папа», кастом. */
function marketplaceLinesOf(order: ClientIdentitySource): MarketplaceLine[] {
  const lines = (order.tshirtItems ?? []).map((item) =>
    marketplaceLine(item.marketplaceArticle),
  );
  return lines.length ? [...new Set(lines)] : ['other'];
}

const lineKey = (personKey: string, line: MarketplaceLine) =>
  `${personKey}#${line}`;

/**
 * Просили ли уже этого человека.
 *
 * Наш клиент оставляет отзыв о нас — одного раза достаточно, что бы он ни
 * заказал потом. Покупатель площадки оставляет отзыв на товар: просьба про
 * «Глаза» ничего не говорит о «Папе», а отзыв на Яндекс Картах — об Ozon
 * (23.12.2026). Поэтому там считаем по товару: молчим, только если уже
 * спрашивали про каждый товар этого заказа.
 */
function isAlreadyAsked(
  order: ClientIdentitySource,
  asked: ReadonlySet<string>,
): boolean {
  if (!order.isMarketplacePrint) return samePerson(order, asked);
  const keys = clientKeys(order);
  return marketplaceLinesOf(order).every((line) =>
    keys.some((key) => asked.has(lineKey(key, line))),
  );
}

/**
 * Отбор заказов, по которым просьбу об отзыве отправлять не нужно.
 *
 * Отдельной функцией, потому что мест два: напоминание владельцу и
 * автоматическая отправка. Одно и то же правило, написанное в обоих,
 * разошлось бы при первой же правке — и клиент получил бы просьбу из
 * того канала, который забыли поправить.
 */
export function skipAlreadyAsked<T extends ClientIdentitySource>(
  candidates: T[],
  asked: Set<string>,
): T[] {
  return candidates.filter((order) => !isAlreadyAsked(order, asked));
}

/**
 * Все заказы того же человека, что у заказа targetId (сам он не входит).
 * Сводит по той же цепочке примет, что и правило отзывов.
 */
export function samePersonOrders<
  T extends ClientIdentitySource & { id: string },
>(orders: readonly T[], targetId: string): T[] {
  const keys = personKeysWhere(orders, (o) => o.id === targetId);
  if (keys.size === 0) return [];
  return orders.filter((o) => o.id !== targetId && samePerson(o, keys));
}
