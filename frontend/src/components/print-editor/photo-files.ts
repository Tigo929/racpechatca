/** Что умеет показать браузер: макет собирается в нём. */
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Почему файл не подходит; null — подходит. */
export function photoProblem(
  file: File,
  need = 'Нужно фото в JPG, PNG или WEBP',
): string | null {
  if (/\.hei[cf]$/i.test(file.name))
    return 'Это снимок с айфона в HEIC — сохраните его в JPG';
  return PHOTO_TYPES.includes(file.type) ? null : need;
}
