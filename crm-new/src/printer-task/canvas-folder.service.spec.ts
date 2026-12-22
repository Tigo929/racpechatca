import type { ConfigService } from '@nestjs/config';
import type { DiskItem } from 'src/yandex-disk/yandex-disk';
import { DEFAULT_CANVAS_ROOT as ROOT } from './canvas-folder';
import { CanvasFolderService } from './canvas-folder.service';

const NUMBER = '20261222-253';
const dir = (name: string): DiskItem => ({ name, type: 'dir' });
const file = (name: string, size = 100): DiskItem => ({
  name,
  type: 'file',
  size,
});

describe('папка заказа холста на Яндекс.Диске', () => {
  const env = { ...process.env };
  const realFetch = global.fetch;
  let tree: Record<string, DiskItem[]>;
  let published: string[];
  let down: boolean;

  beforeEach(() => {
    process.env.YANDEX_DISK_TOKEN = 'test-token';
    published = [];
    down = false;
    tree = {
      [ROOT]: [dir(NUMBER)],
      [`${ROOT}/${NUMBER}`]: [file('Холст 10.tif'), file('Холст 2.tif')],
    };
    global.fetch = jest.fn((url: string | URL, init?: RequestInit) => {
      const u = new URL(String(url));
      const path = u.searchParams.get('path') ?? '';
      if (down) return Promise.resolve(new Response(null, { status: 503 }));
      if (init?.method === 'PUT') {
        published.push(path);
        return Promise.resolve(new Response('{}', { status: 200 }));
      }
      const body =
        u.searchParams.get('fields') === 'public_url'
          ? { public_url: 'https://disk.yandex.ru/d/abc' }
          : { _embedded: { items: tree[path] ?? [] } };
      return Promise.resolve(new Response(JSON.stringify(body)));
    }) as typeof fetch;
  });
  afterEach(() => {
    process.env = { ...env };
    global.fetch = realFetch;
  });

  const service = () =>
    new CanvasFolderService({
      get: () => undefined,
    } as unknown as ConfigService);

  it('номер совпал — папка готова, ссылка именно на неё', async () => {
    await expect(service().find(NUMBER)).resolves.toMatchObject({
      state: 'ready',
      name: NUMBER,
      files: ['Холст 2.tif', 'Холст 10.tif'],
      bytes: 200,
      url: null,
    });
    await expect(service().link(NUMBER)).resolves.toBe(
      'https://disk.yandex.ru/d/abc',
    );
    expect(published).toEqual([`${ROOT}/${NUMBER}`]);
  });

  it('приписка после номера допустима, файлы во вложенных папках видны', async () => {
    const name = `${NUMBER} картина`;
    tree = {
      [ROOT]: [dir(name)],
      [`${ROOT}/${name}`]: [dir('Печать'), file('Thumbs.db')],
      [`${ROOT}/${name}/Печать`]: [file('1.tif')],
    };
    await expect(service().find(NUMBER)).resolves.toMatchObject({
      state: 'ready',
      name,
      files: ['Печать/1.tif'],
    });
  });

  it.each(['253', '20261223-253', '20261222-2531', '20261222-25', 'разное'])(
    'папка «%s» — чужая: не открываем и не отправляем',
    async (name) => {
      tree = { [ROOT]: [dir(name)], [`${ROOT}/${name}`]: [file('1.tif')] };
      await expect(service().find(NUMBER)).resolves.toMatchObject({
        state: 'missing',
      });
      await expect(service().link(NUMBER)).rejects.toThrow('нет');
      expect(published).toEqual([]);
    },
  );

  it('похожую папку подсказываем', async () => {
    tree = { [ROOT]: [dir('20261111-001'), dir('253')] };
    const { problem } = await service().find(NUMBER);
    expect(problem).toContain('Есть «253»');
  });

  it('две папки с одним номером — выбирает человек', async () => {
    tree[ROOT] = [dir(NUMBER), dir(`${NUMBER} новая`)];
    await expect(service().find(NUMBER)).resolves.toMatchObject({
      state: 'duplicate',
    });
    await expect(service().link(NUMBER)).rejects.toThrow('несколько');
  });

  it('пустая папка и файлы в 0 байт — отправлять нечего', async () => {
    tree[`${ROOT}/${NUMBER}`] = [file('desktop.ini'), file('1.tif', 0)];
    await expect(service().find(NUMBER)).resolves.toMatchObject({
      state: 'empty',
      name: NUMBER,
    });
    await expect(service().link(NUMBER)).rejects.toThrow('пустая');
    expect(published).toEqual([]);
  });

  it('Диск не ответил или не подключён — говорим об этом', async () => {
    down = true;
    await expect(service().find(NUMBER)).resolves.toMatchObject({
      state: 'error',
    });
    process.env.YANDEX_DISK_TOKEN = '';
    await expect(service().link(NUMBER)).rejects.toThrow('не подключён');
  });
});
