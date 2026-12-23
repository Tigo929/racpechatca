import { useEffect, useRef, useState } from 'react';

/**
 * То же, что useBlobUrl, но для набора картинок.
 *
 * Скачанное держим до закрытия окна: фото меняют местами и возвращают
 * кнопкой «Отменить», и каждый раз качать его заново незачем.
 */
export function useBlobUrls(
  ids: readonly string[],
  fetcher: (id: string) => Promise<Blob>,
  onError?: (error: unknown) => void,
): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const asked = useRef(new Set<string>());
  const made = useRef<string[]>([]);
  const alive = useRef(false);

  useEffect(() => {
    alive.current = true;
    const requested = asked.current;
    return () => {
      alive.current = false;
      requested.clear();
      for (const url of made.current) URL.revokeObjectURL(url);
      made.current = [];
    };
  }, []);

  const key = ids.join(' ');
  useEffect(() => {
    for (const id of key.split(' ').filter(Boolean)) {
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      fetcher(id)
        .then((blob) => {
          if (!alive.current) return;
          const url = URL.createObjectURL(blob);
          made.current.push(url);
          setUrls((prev) => ({ ...prev, [id]: url }));
        })
        .catch((error: unknown) => {
          asked.current.delete(id);
          if (alive.current) onError?.(error);
        });
    }
    // fetcher и onError пересоздаются на каждый рендер, качать заново из-за
    // этого нельзя.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return urls;
}
