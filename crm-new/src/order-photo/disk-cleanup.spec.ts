/* eslint-disable @typescript-eslint/require-await -- подставные fetch и prisma отвечают сразу */
import {
  canCleanUp,
  cleanupRoots,
  isHandedToClient,
  orderNumberOfFolder,
} from './disk-cleanup';
import { DiskCleanupService } from './disk-cleanup.service';

const HOUR = 60 * 60 * 1000;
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

  it('фото: отправлен / выдан / оплачен и дальше — отдано клиенту', () => {
    for (const s of ['SENT', 'PAID', 'DONE', 'READY_FOR_REVIEW', 'COMPLETED']) {
      expect(isHandedToClient('PHOTO', s)).toBe(true);
    }
    for (const s of [
      'NEW',
      'FOLDER_STRUCTURE_CREATED',
      'PRINTED',
      'READY',
      'CANCELLED',
      'PROBLEM',
    ]) {
      expect(isHandedToClient('PHOTO', s)).toBe(false);
    }
  });

  it('футболки и холсты: «передан в производство» — ещё не отдано', () => {
    expect(isHandedToClient('TSHIRT', 'SENT')).toBe(false);
    expect(isHandedToClient('CANVAS', 'SENT')).toBe(false);
    expect(isHandedToClient('TSHIRT', 'PAID')).toBe(false);
    expect(isHandedToClient('CANVAS', 'SHIPMENT_CREATED')).toBe(true);
    expect(isHandedToClient('CANVAS', 'PAID')).toBe(true);
    expect(isHandedToClient('TSHIRT', 'COMPLETED')).toBe(true);
  });

  it('час на передумать после смены статуса', () => {
    const order = {
      numberOrder: '20261203-026',
      productCategory: 'PHOTO',
      status: 'SENT',
      updatedAt: now,
    };
    expect(
      canCleanUp(
        { ...order, statusChangedAt: new Date(now.getTime() - 59 * 60 * 1000) },
        now,
      ),
    ).toBe(false);
    expect(
      canCleanUp(
        { ...order, statusChangedAt: new Date(now.getTime() - HOUR) },
        now,
      ),
    ).toBe(true);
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

  const listing: Record<string, { name: string; type: string }[]> = {
    [IN]: [
      { name: '20261203-020', type: 'dir' }, // отправлен 2 часа назад — убрать
      { name: '20261203-026', type: 'dir' }, // выдан, + вторая папка заказа
      { name: '20261203-026-3 копии каждой фотки', type: 'dir' },
      { name: '20261204-029', type: 'dir' }, // ещё печатается
      { name: '20261204-030', type: 'dir' }, // отправлен 10 минут назад
      { name: 'Новая папка', type: 'dir' }, // не заказ
      { name: '20261203-024', type: 'file' }, // файл, не папка
    ],
    [OUT]: [{ name: '20261203-020', type: 'dir' }],
  };

  const orders = [
    {
      id: 'o20',
      numberOrder: '20261203-020',
      productCategory: 'PHOTO',
      status: 'SENT',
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
      status: 'SENT',
      statusChangedAt: new Date(now.getTime() - 10 * 60 * 1000),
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

  it('убирает в Корзину папки отданных заказов и только их', async () => {
    const { svc } = service();
    const res = await svc.run(now);
    expect(res.deleted).toEqual([
      `${IN}/20261203-020`,
      `${IN}/20261203-026`,
      `${IN}/20261203-026-3 копии каждой фотки`,
      `${OUT}/20261203-020`,
    ]);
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
