/**
 * Ссылка на фотографии клиента.
 *
 * У новых заказов она лежит отдельным полем. У заведённых раньше — только
 * строкой в примечании: колонка появилась позже, и переносить её задним
 * числом по всем заказам незачем. Поэтому смотрим в оба места: иначе
 * печатник у старого заказа остался бы без файлов, а строку из примечания
 * мы спрятали — её заменила кнопка.
 */
const NOTE_LINE_RE = /Архив фото:\s*(\S+)/i;

export function photosArchiveUrl(order: {
  photosArchiveUrl?: string | null;
  note?: string | null;
}): string | null {
  const stored = order.photosArchiveUrl?.trim();
  if (stored) return stored;

  const match = order.note?.match(NOTE_LINE_RE);
  const fromNote = match?.[1]?.trim();
  if (!fromNote) return null;

  // Берём только http(s): в примечании бывает что угодно, а ссылку мы
  // отдаём браузеру как есть.
  return /^https?:\/\//i.test(fromNote) ? fromNote : null;
}

/**
 * Та же ссылка, но архив скачается под номером заказа.
 *
 * Сайт номера не знает: заказ заводит CRM уже после заявки. В папке
 * «Загрузки» у печатника десятки архивов, и photos-49caa9c7.zip среди них
 * не значит ничего — номер единственное, по чему файл узнают.
 */
/**
 * Имя архива: номер заказа и то, в чём легко ошибиться при печати.
 *
 * Владелец путал, когда заказывали с полями и когда на матовой бумаге
 * (05.12.2026). Стандарт — без полей и глянец — не подписываем: подпись
 * нужна там, где печатать надо иначе, и тогда она бросается в глаза,
 * а не теряется среди одинаковых.
 *
 * Пример: «20261203-020 с полями матовая». Если так напечатать надо не
 * всё — «часть с полями», «часть матовая»: человек откроет лист «как
 * печатать» в архиве, а не напечатает весь заказ одинаково.
 *
 * Номер остаётся в начале имени: по нему CRM находит папку на Диске
 * и убирает её, когда заказ отдан.
 */
const WITH_BORDERS_RE = /[сc]\s*полями/i;

export function archiveTitle(order: {
  numberOrder: string;
  productCategory?: string | null;
  items?: { formatPaper?: string | null; typePaper?: string | null }[] | null;
}): string {
  const items = order.productCategory === 'PHOTO' ? (order.items ?? []) : [];
  if (items.length === 0) return order.numberOrder;
  const label = (count: number, word: string) =>
    count === 0 ? null : count === items.length ? word : `часть ${word}`;
  const borders = items.filter((i) => WITH_BORDERS_RE.test(i.formatPaper ?? '')).length;
  const matte = items.filter((i) => i.typePaper === 'MATTE').length;
  return [order.numberOrder, label(borders, 'с полями'), label(matte, 'матовая')]
    .filter(Boolean)
    .join(' ');
}

export function archiveUrlNamedBy(url: string, numberOrder?: string | null): string {
  const name = (numberOrder ?? '').trim();
  if (!name) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}name=${encodeURIComponent(name)}`;
}
