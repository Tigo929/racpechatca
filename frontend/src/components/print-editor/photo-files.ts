/** Что умеет показать браузер: макет собирается в нём. */
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Больше не примет сервер. */
const MAX_BYTES = 30 * 1024 * 1024;

/** Почему файл не подходит; null — подходит. */
export function photoProblem(
  file: File,
  need = 'Нужно фото в JPG, PNG или WEBP',
): string | null {
  if (/\.hei[cf]$/i.test(file.name))
    return 'Это снимок с айфона в HEIC — сохраните его в JPG';
  if (!PHOTO_TYPES.includes(file.type)) return need;
  return file.size > MAX_BYTES ? 'Файл больше 30 МБ, загрузите полегче' : null;
}
