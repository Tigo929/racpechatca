/** Что умеет показать браузер: макет собирается в нём. */
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Почему файл не подходит; null — подходит. */
export function photoProblem(file: File): string | null {
  if (/\.hei[cf]$/i.test(file.name))
    return 'Это снимок с айфона в HEIC — сохраните его в JPG';
  return PHOTO_TYPES.includes(file.type)
    ? null
    : 'Нужно фото в JPG, PNG или WEBP';
}
