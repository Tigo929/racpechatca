/* eslint-disable @typescript-eslint/require-await -- подставные fetch и prisma отвечают сразу */
import {
  canCleanUp,
  cleanupRoots,
  isOrderDone,
  orderNumberOfFolder,
} from './disk-cleanup';
import { DiskCleanupService } from './disk-cleanup.service';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const now = new Date('2026-12-04T15:00:00.000Z');

describe('уборка папок заказов на Диске — правила', () => {
  it('номер заказа из имени папки', () => {
    expect(orderNumberOfFolder('20261203-026')).toBe('20261203-026');
    expect(orderNumberOfFolder('20261203-026-3 копии каждой фотки')).toBe(
      '20261203-026',
    );
    expect(orderNumberOfFolder('20261117-129-паларойд')).toBe('20261117-129');
    expect(orderNumberOfFolder('Новая папка')).toBeNull();
    expect(orderNumberOfFolder('desktop.ini')).toBeNull();
    expect(orderNumberOfFolder('2026120-026')).toBeNull();
  });

  it('фото: «Готов» и всё, что дальше, — файлы больше не нужны', () => {
    for (const s of [
      'READY',
      'SHIPMENT_CREATED',
      'SENT',
      'PAID',
      'DONE',
      'READY_FOR_REVIEW',
      'COMPLETED',
    ]) {
      expect(isOrderDone('PHOTO', s)).toBe(true);
    }
    for (const s of [
      'LEAD',
      'NEW',
      'FOLDER_STRUCTURE_CREATED',
      'IN_PROGRESS',
      'PRINTED',
      'CANCELLED',
      'PROBLEM',
    ]) {
      expect(isOrderDone('PHOTO', s)).toBe(false);
    }
  });

  it('футболки и холсты: «передан в производство» — файлы ещё нужны', () => {
    expect(isOrderDone('TSHIRT', 'SENT')).toBe(false);
    expect(isOrderDone('CANVAS', 'SENT')).toBe(false);
    expect(isOrderDone('TSHIRT', 'PAID')).toBe(false);
    expect(isOrderDone('TSHIRT', 'READY')).toBe(true);
    expect(isOrderDone('CANVAS', 'READY')).toBe(true);
    expect(isOrderDone('CANVAS', 'PAID')).toBe(true);
    expect(isOrderDone('TSHIRT', 'COMPLETED')).toBe(true);
  });

  const ready = (minutesAgo: number) => ({
    numberOrder: '20261203-026',
    productCategory: 'PHOTO',
    status: 'READY',
    updatedAt: now,
    statusChangedAt: new Date(now.getTime() - minutesAgo * MINUTE),
  });

  it('пять минут на передумать после смены статуса', () => {
    const before = new Date(now.getTime() - 30 * HOUR);
    expect(canCleanUp(ready(4), before, now)).toBe(false);
    expect(canCleanUp(ready(5), before, now)).toBe(true);
    expect(canCleanUp(ready(5), null, now)).toBe(true);
  });

  it('перепечатка: папка появилась после «Готов» — сутки не трогаем', () => {
    const order = ready(48 * 60);
    const hoursAgo = (h: number) => new Date(now.getTime() - h * HOUR);
    expect(canCleanUp(order, hoursAgo(1), now)).toBe(false);
    expect(canCleanUp(order, hoursAgo(23), now)).toBe(false);
    expect(canCleanUp(order, hoursAgo(24), now)).toBe(true);
    expect(canCleanUp(order, hoursAgo(49), now)).toBe(true);
  });

  it('папки из настройки — через запятую, без хвостового слэша', () => {
    expect(
      cleanupRoots(
        '/1Распечатка/2Ресеил/1Входные фотки/, /1Распечатка/2Ресеил/2Выходные фотки',
      ),
    ).toEqual([
      '/1Распечатка/2Ресеил/1Входные фотки',
      '/1Распечатка/2Ресеил/2Выходные фотки',
    ]);
    expect(cleanupRoots(undefined)).toEqual([]);
  });
});

describe('уборка папок заказов на Диске — проход', () => {
  const IN = '/1Распечатка/2Ресеил/1Входные фотки';
  const OUT = '/1Распечатка/2Ресеил/2Выходные фотки';
  const old = new Date(now.getTime() - 2 * HOUR);
  const env = { ...process.env };
  const realFetch = global.fetch;
  let calls: { method: string; url: string }[];
  let notes: Record<string, string | null>;

  const listing: Record<
    string,
    { name: string; type: string; created?: string }[]
  > = {
    [IN]: [
      { name: '20261203-020', type: 'dir' }, // готов 2 часа назад — убрать
      { name: '20261203-026', type: 'dir' }, // выдан, + вторая папка заказа
      { name: '20261203-026-3 копии каждой фотки', type: 'dir' },
      { name: '20261204-029', type: 'dir' }, // ещё печатается
      { name: '20261204-030', type: 'dir' }, // готов 2 минуты назад
      { name: 'Новая папка', type: 'dir' }, // не заказ
      { name: '20261203-024', type: 'file' }, // файл, не папка
    ],
    [OUT]: [
      {
        name: '20261203-020',
        type: 'dir',
        created: '2026-12-03T10:00:00+00:00',
      },
      {
        // сделана через час после «Готов» — её ещё печатать
        name: '20261203-020 (перепечатка)',
        type: 'dir',
        created: '2026-12-04T14:00:00+00:00',
      },
    ],
  };

  const orders = [
    {
      id: 'o20',
      numberOrder: '20261203-020',
      productCategory: 'PHOTO',
      status: 'READY',
      statusChangedAt: old,
      updatedAt: old,
    },
    {
      id: 'o26',
      numberOrder: '20261203-026',
      productCategory: 'PHOTO',
      status: 'PAID',
      statusChangedAt: old,
      updatedAt: old,
    },
    {
      id: 'o29',
      numberOrder: '20261204-029',
      productCategory: 'PHOTO',
      status: 'PRINTED',
      statusChangedAt: old,
      updatedAt: old,
    },
    {
      id: 'o30',
      numberOrder: '20261204-030',
      productCategory: 'PHOTO',
      status: 'READY',
      statusChangedAt: new Date(now.getTime() - 2 * MINUTE),
      updatedAt: now,
    },
  ];

  beforeEach(() => {
    process.env.YANDEX_DISK_TOKEN = 'test-token';
    process.env.YANDEX_DISK_CLEANUP_FOLDERS = `${IN},${OUT}`;
    calls = [];
    notes = { o20: '📁 Фотографии на Яндекс.Диске: 20261203-020', o26: null };
    global.fetch = jest.fn(async (url: string | URL, init?: RequestInit) => {
      const u = new URL(String(url));
      const method = init?.method ?? 'GET';
      calls.push({ method, url: String(url) });
      expect((init?.headers as Record<string, string>).Authorization).toBe(
        'OAuth test-token',
      );
      if (method === 'GET') {
        const items = listing[u.searchParams.get('path') ?? ''] ?? [];
        return new Response(
          JSON.stringify({ _embedded: { items, total: items.length } }),
          { status: 200 },
        );
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;
  });

  afterEach(() => {
    process.env = { ...env };
    global.fetch = realFetch;
  });

  function service() {
    const prisma = {
      orderPhoto: {
        findMany: jest.fn(
          async ({ where }: { where: { numberOrder: { in: string[] } } }) =>
            orders.filter((o) => where.numberOrder.in.includes(o.numberOrder)),
        ),
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({
          note: notes[where.id] ?? null,
        })),
        update: jest.fn(
          async ({
            where,
            data,
          }: {
            where: { id: string };
            data: { note: string };
          }) => {
            notes[where.id] = data.note;
            return {};
          },
        ),
      },
    };
    return { svc: new DiskCleanupService(prisma as never), prisma };
  }

  it('убирает в Корзину папки готовых заказов и только их', async () => {
    const { svc } = service();
    const res = await svc.run(now);
    expect(res.deleted).toEqual([
      `${IN}/20261203-020`,
      `${IN}/20261203-026`,
      `${IN}/20261203-026-3 копии каждой фотки`,
      `${OUT}/20261203-020`,
    ]);
    // 029 печатается, 030 только что готов, перепечатка 020 свежая
    expect(res.skipped).toBe(3);
    const deletes = calls.filter((c) => c.method === 'DELETE');
    expect(deletes).toHaveLength(4);
    expect(deletes.every((c) => c.url.includes('permanently=false'))).toBe(
      true,
    );
    expect(notes.o20).toContain('📁 Фотографии на Яндекс.Диске: 20261203-020');
    expect(notes.o20).toContain(
      '🗑 Папка «1Входные фотки/20261203-020» убрана с Диска',
    );
    expect(notes.o20).toContain(
      '🗑 Папка «2Выходные фотки/20261203-020» убрана с Диска',
    );
    expect(notes.o26).toContain('20261203-026-3 копии каждой фотки');
  });

  it('без токена ничего не делает', async () => {
    delete process.env.YANDEX_DISK_TOKEN;
    const { svc } = service();
    expect((await svc.run(now)).deleted).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it('ошибка удаления одной папки не останавливает остальные', async () => {
    const base = global.fetch;
    global.fetch = jest.fn(async (url: string | URL, init?: RequestInit) => {
      if (
        init?.method === 'DELETE' &&
        String(url).includes(encodeURIComponent('20261203-026-3'))
      ) {
        return new Response(null, { status: 500 });
      }
      return base(url, init);
    }) as typeof fetch;
    const { svc } = service();
    const res = await svc.run(now);
    expect(res.deleted).toHaveLength(3);
    expect(res.deleted).not.toContain(
      `${IN}/20261203-026-3 копии каждой фотки`,
    );
  });
});
