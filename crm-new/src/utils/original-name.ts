/**
 * Имя загруженного файла таким, каким его видел человек.
 *
 * multer отдаёт имя байтами latin1, и русские буквы превращаются
 * в «ÐÐµÐ·-Ð¸Ð¼ÐµÐ½Ð¸». Уже нормальное имя возвращается как есть:
 * его можно пропускать через функцию повторно.
 */
export function decodeOriginalName(name: string): string {
  if (Array.from(name).some((ch) => ch.charCodeAt(0) > 0xff)) return name;
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  return decoded.includes('\uFFFD') ? name : decoded;
}
