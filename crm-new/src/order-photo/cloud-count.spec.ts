import { countCloudPhotos, fileKind, type HttpAnswer } from './cloud-count';
import { findCloudLink } from './cloud-link';

type Answers = Record<string, HttpAnswer | HttpAnswer[] | Error>;

/** Облако из заготовленных ответов: ключ — кусок адреса запроса. */
function cloud(answers: Answers) {
  const asked: string[] = [];
  const get = (url: string): Promise<HttpAnswer> => {
    asked.push(decodeURIComponent(url));
    const key = Object.keys(answers).find((k) =>
      decodeURIComponent(url).includes(k),
    );
    const found = key ? answers[key] : { status: 404, body: '' };
    const answer = Array.isArray(found) ? found.shift()! : found;
    return answer instanceof Error
      ? Promise.reject(answer)
      : Promise.resolve(answer);
  };
  return { get, asked };
}

const json = (body: unknown): HttpAnswer => ({
  status: 200,
  body: JSON.stringify(body),
});
const file = (name: string, mime = 'image/jpeg') => ({
  type: 'file',
  name,
  path: `/${name}`,
  mime_type: mime,
});
const count = (url: string, answers: Answers) => {
  const { get, asked } = cloud(answers);
  return countCloudPhotos(findCloudLink(url)!, get, 5000).then((result) => ({
    result,
    asked,
  }));
};

const YANDEX = 'https://disk.yandex.ru/d/abc';

describe('пересчёт папки: Яндекс.Диск', () => {
  it('считает фото, а видео и архивы — отдельно', async () => {
    const { result, asked } = await count(`${YANDEX}?pane=file-info`, {
      'public/resources': json({
        type: 'dir',
        _embedded: {
          total: 5,
          items: [
            file('1.jpg'),
            file('2.HEIC', 'application/octet-stream'),
            file('3.mov', 'video/quicktime'),
            file('4.zip', 'application/zip'),
            file('список.txt', 'text/plain'),
          ],
        },
      }),
    });
    expect(result).toEqual({
      status: 'ok',
      photos: 2,
      videos: 1,
      archives: 1,
      folders: [],
    });
    // Хвост «?pane=…» к номеру папки не относится.
    expect(asked[0]).toContain('public_key=https://disk.yandex.ru/d/abc&');
  });

  it('заходит во вложенные папки и называет их', async () => {
    const { result } = await count(YANDEX, {
      'path=/Полароид': json({
        type: 'dir',
        _embedded: { total: 2, items: [file('a.jpg'), file('b.jpg')] },
      }),
      'public/resources': json({
        type: 'dir',
        _embedded: {
          total: 2,
          items: [
            file('1.jpg'),
            { type: 'dir', name: 'Полароид', path: '/Полароид' },
          ],
        },
      }),
    });
    expect(result).toMatchObject({
      status: 'ok',
      photos: 3,
      folders: [{ name: 'Полароид', photos: 2 }],
    });
  });

  it('большую папку читает по страницам', async () => {
    const page = (n: number) =>
      json({
        type: 'dir',
        _embedded: {
          total: 1003,
          items: Array.from({ length: n }, (_, i) => file(`${i}.jpg`)),
        },
      });
    const { result, asked } = await count(YANDEX, {
      'offset=0': page(1000),
      'offset=1000': page(3),
    });
    expect(result).toMatchObject({ status: 'ok', photos: 1003 });
    expect(asked).toHaveLength(2);
  });

  it('закрытая папка — это не сбой', async () => {
    const { result } = await count(YANDEX, {
      'public/resources': { status: 404, body: '' },
    });
    expect(result).toEqual({ status: 'closed' });
    const own = await count('https://disk.yandex.ru/client/disk/Фото', {});
    expect(own.result).toEqual({ status: 'closed' });
    expect(own.asked).toHaveLength(0);
  });

  it('одну осечку повторяет, после второй говорит «не ответило»', async () => {
    const good = json({
      type: 'dir',
      _embedded: { total: 1, items: [file('1.jpg')] },
    });
    const fail = { status: 500, body: '' };
    const once = await count(YANDEX, { 'public/resources': [fail, good] });
    expect(once.result).toMatchObject({ status: 'ok', photos: 1 });
    const twice = await count(YANDEX, { 'public/resources': [fail, fail] });
    expect(twice.result).toEqual({ status: 'failed' });
    const dead = await count(YANDEX, {
      'public/resources': new Error('ETIMEDOUT'),
    });
    expect(dead.result).toEqual({ status: 'failed' });
  });

  it('архив вместо папки и пустая папка — разные ответы', async () => {
    const zip = await count(YANDEX, {
      'public/resources': json({
        type: 'file',
        name: 'фото.zip',
        mime_type: 'application/zip',
      }),
    });
    expect(zip.result).toEqual({ status: 'archive' });
    const empty = await count(YANDEX, {
      'public/resources': json({
        type: 'dir',
        _embedded: { total: 0, items: [] },
      }),
    });
    expect(empty.result).toEqual({ status: 'empty' });
  });
});

describe('пересчёт папки: Google Диск и Облако Mail', () => {
  const entry = (href: string, type: string, title: string) =>
    `<div class="flip-entry" id="e"><a href="https://drive.google.com/${href}"><img src="https://x/16/type/${type}"/><div class="flip-entry-title">${title}</div></a></div>`;

  it('Google: фото узнаёт по типу, даже если имя без расширения', async () => {
    const { result } = await count(
      'https://drive.google.com/drive/folders/ROOT-1?usp=sharing',
      {
        'id=ROOT-1': {
          status: 200,
          body:
            entry('file/d/1/view', 'image/jpeg', 'IMG_1') +
            entry('file/d/2/view', 'video/mp4', 'клип') +
            entry(
              'drive/folders/SUB_2',
              'application/vnd.google-apps.folder',
              'A &amp; B',
            ),
        },
        'id=SUB_2': {
          status: 200,
          body: entry('file/d/3/view', 'image/heif', '3.heic'),
        },
      },
    );
    expect(result).toEqual({
      status: 'ok',
      photos: 2,
      videos: 1,
      archives: 0,
      folders: [{ name: 'A & B', photos: 1 }],
    });
  });

  it('Google: закрытую папку уводит на вход — она закрыта', async () => {
    const { result } = await count('https://drive.google.com/open?id=ROOT', {
      'id=ROOT': { status: 302, body: '' },
    });
    expect(result).toEqual({ status: 'closed' });
  });

  it('Mail: файлы и вложенная папка', async () => {
    const { result } = await count('https://cloud.mail.ru/public/4dPR/ciFi', {
      'weblink=4dPR/ciFi/Ещё': json({
        kind: 'folder',
        count: { files: 1, folders: 0 },
        list: [{ name: '2.png', kind: 'file' }],
      }),
      'weblink=4dPR/ciFi': json({
        kind: 'folder',
        count: { files: 1, folders: 1 },
        list: [
          { name: '1.JPG', kind: 'file' },
          { name: 'Ещё', kind: 'folder', weblink: '4dPR/ciFi/Ещё' },
        ],
      }),
    });
    expect(result).toMatchObject({ status: 'ok', photos: 2 });
  });

  it('Google Фото и iCloud не считаем и никуда не ходим', async () => {
    const { result, asked } = await count('https://photos.app.goo.gl/abc', {});
    expect(result).toEqual({ status: 'unsupported' });
    expect(asked).toHaveLength(0);
  });
});

describe('тип файла', () => {
  it('фото, видео, архив и прочее', () => {
    expect(fileKind('IMG.HEIC')).toBe('photo');
    expect(fileKind('без расширения', 'image/jpeg')).toBe('photo');
    expect(fileKind('x.MOV')).toBe('video');
    expect(fileKind('x.rar')).toBe('archive');
    expect(fileKind('readme.txt', 'text/plain')).toBe('other');
  });
});
