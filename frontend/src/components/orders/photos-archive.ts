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
 * Имя архива: номер заказа и формат, который заказал клиент.
 *
 * Распакованная папка называется так же, и по названию утилита «Печать
 * на 4 принтера» сама выбирает формат и гасит остальные кнопки
 * (20.12.2026, просьба владельца). Раньше в имени было только то, что
 * отличается от стандарта, — «с полями», «матовая», — и формат приходилось
 * смотреть в карточке.
 *
 * Примеры: «20261219-193 полароид», «20261218-180 10х15 без полей матовая»,
 * «20261219-194 10х15 без полей и полароид».
 *
 * «х» — русская буква, а в 7.5 точка: «×», запятую и «+» сайт из имени
 * вырезает (safeArchiveName), и «10×15» превратилось бы в «1015». Менять
 * написание — вместе с разбором в утилите (Print4.cs, класс FolderFormat).
 *
 * Номер остаётся в начале имени: по нему CRM находит папку на Диске
 * и убирает её, когда заказ готов.
 */
const FORMAT_RE =
  /(п[оа]ларо[ий]д|polaroid)|(инстакс|instax)|(\d+(?:[.,]\d+)?)\s*[xх×*]\s*(\d+(?:[.,]\d+)?)|(?:^|[^a-zа-яё\d])[aа]([3-6])(?![a-zа-яё\d])/gi;
const WITH_BORDERS_RE = /[сc]\s*полями/i;
const NO_BORDERS_RE = /без\s*пол/i;
/** Длиннее сайт обрезает, и от последнего формата остался бы огрызок. */
const MAX_TITLE = 80;

/** Форматы из названия позиции: «Фото 7,5×10 с полями» → «7.5х10 с полями». */
function formatsOf(text: string): string[] {
  const found = [...text.matchAll(FORMAT_RE)];
  return found.map((m, i) => {
    if (m[1]) return 'полароид';
    if (m[2]) return 'инстакс';
    const size = m[5] ? `А${m[5]}` : `${m[3]}х${m[4]}`.replace(/,/g, '.');
    // Поля относятся к тому формату, после которого названы. Не названы —
    // так и оставляем: угадывать за клиента нельзя.
    const rest = text.slice(m.index + m[0].length, found[i + 1]?.index);
    if (WITH_BORDERS_RE.test(rest)) return `${size} с полями`;
    return NO_BORDERS_RE.test(rest) ? `${size} без полей` : size;
  });
}

export function archiveTitle(order: {
  numberOrder: string;
  productCategory?: string | null;
  items?: { formatPaper?: string | null; typePaper?: string | null }[] | null;
}): string {
  const items = order.productCategory === 'PHOTO' ? (order.items ?? []) : [];
  const labels = items.flatMap((item) => {
    const formats = formatsOf(item.formatPaper ?? '');
    // Формат вписан от руки и не разобран — честно «другое», чтобы папку
    // не напечатали целиком одним форматом.
    const known = formats.length > 0 ? formats : ['другое'];
    return known.map((f) => (item.typePaper === 'MATTE' ? `${f} матовая` : f));
  });
  const unique = [...new Set(labels)];
  if (unique.length === 0) return order.numberOrder;
  const title = `${order.numberOrder} ${unique.join(' и ')}`;
  return title.length <= MAX_TITLE ? title : `${order.numberOrder} разные форматы`;
}

export function archiveUrlNamedBy(url: string, numberOrder?: string | null): string {
  const name = (numberOrder ?? '').trim();
  if (!name) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}name=${encodeURIComponent(name)}`;
}
