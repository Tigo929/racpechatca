import {
  cloudCountLine,
  cloudPendingLine,
  cloudStateFromNote,
  findCloudLink,
  leadProductFromNote,
  photoOrderShortfall,
  withCloudLine,
} from './cloud-link';

const YANDEX = 'https://disk.yandex.ru/d/abc123';

describe('ссылка на облако в тексте заявки', () => {
  it('узнаёт облака, которыми пользуются клиенты', () => {
    const cases: [string, string][] = [
      [YANDEX, 'yandex'],
      ['https://yadi.sk/d/abc', 'yandex'],
      ['https://disk.360.yandex.ru/d/abc', 'yandex'],
      ['https://drive.google.com/drive/folders/1KGi?usp=sharing', 'google'],
      ['https://cloud.mail.ru/public/4dPR/ciFi', 'mailru'],
      ['https://photos.app.goo.gl/THC', 'other'],
      ['https://photos.icloud.com/shared/album/001', 'other'],
    ];
    for (const [url, provider] of cases) {
      expect(findCloudLink(`Фото в облаке: ${url}`)?.provider).toBe(provider);
    }
  });

  it('берёт ссылку из середины комментария, без знаков предложения', () => {
    expect(findCloudLink(`Вот папка (${YANDEX}), спасибо`)?.url).toBe(YANDEX);
  });

  it('чужие и свои адреса облаком не считает', () => {
    expect(
      findCloudLink('Страница: https://raspechatkaa.ru/7-5x10'),
    ).toBeNull();
    // Облако должно быть хостом, а не куском чужого адреса.
    expect(findCloudLink('https://evil.ru/disk.yandex.ru/d/abc')).toBeNull();
    expect(findCloudLink('https://disk.yandex.ru.evil.ru/d/abc')).toBeNull();
    expect(findCloudLink(null)).toBeNull();
  });
});

describe('строка о пересчёте в примечании', () => {
  const link = findCloudLink(YANDEX)!;
  const ok = {
    status: 'ok' as const,
    photos: 107,
    folders: [],
    videos: 0,
    archives: 0,
  };

  it('число читается обратно', () => {
    const line = cloudCountLine(link, ok);
    expect(line).toBe('📂 Фото по ссылке: 107 шт (Яндекс.Диск)');
    expect(cloudStateFromNote(`Имя: А\n${line}`)).toEqual({
      photos: 107,
      pending: false,
      closed: false,
    });
  });

  it('папки и пропущенные файлы названы', () => {
    const line = cloudCountLine(link, {
      ...ok,
      folders: [
        { name: 'с полями\n', photos: 40 },
        { name: 'без', photos: 67 },
      ],
      videos: 2,
      archives: 1,
    });
    expect(line).toContain('«с полями » 40, «без» 67');
    expect(line).toContain('не считали: видео — 2, архивы — 1');
    expect(line).not.toContain('\n');
  });

  it('закрытая папка и «считаем» различаются', () => {
    expect(
      cloudStateFromNote(cloudCountLine(link, { status: 'closed' })),
    ).toEqual({ photos: null, pending: false, closed: true });
    expect(cloudStateFromNote(cloudPendingLine(link))).toEqual({
      photos: null,
      pending: true,
      closed: false,
    });
    expect(cloudStateFromNote('Имя: А')).toBeNull();
  });

  it('повторный пересчёт заменяет строку, а не дописывает вторую', () => {
    const first = withCloudLine('Имя: А', cloudPendingLine(link));
    const second = withCloudLine(`${first}\nХвост`, cloudCountLine(link, ok));
    expect(second).toBe(`Имя: А\n${cloudCountLine(link, ok)}\nХвост`);
  });
});

describe('товар и минимум', () => {
  it('товар заявки читается из примечания', () => {
    expect(
      leadProductFromNote(
        'Товар: Фото 7,5×10 без полей\nSlug: foto-7-5x10-bez-polej\nБумага: матовая',
      ),
    ).toEqual({
      name: 'Фото 7,5×10 без полей',
      slug: 'foto-7-5x10-bez-polej',
      matte: true,
    });
    expect(leadProductFromNote('Товар: Фото')).toBeNull();
  });

  it('до 500 ₽ не хватает разницы, пустой сумме — ничего', () => {
    expect(photoOrderShortfall(300)).toBe(200);
    expect(photoOrderShortfall(500)).toBe(0);
    expect(photoOrderShortfall(0)).toBe(0);
  });
});
