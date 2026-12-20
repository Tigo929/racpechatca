import { describe, it, expect } from 'vitest';
import { archiveTitle, archiveUrlNamedBy, photosArchiveUrl } from './photos-archive';

/**
 * Откуда берётся ссылка на фотографии клиента.
 *
 * Пропустить её значит отправить печатника искать файлы в переписке —
 * то есть вернуть ровно ту работу, ради которой заказ и принимается
 * через форму.
 */
describe('ссылка на фотографии заказа', () => {
  it('у нового заказа берётся из поля', () => {
    expect(
      photosArchiveUrl({
        photosArchiveUrl: 'https://raspechatkaa.ru/api/leads/archive/session/x?token=1',
        note: 'что угодно',
      }),
    ).toBe('https://raspechatkaa.ru/api/leads/archive/session/x?token=1');
  });

  it('у старого — из примечания: колонка появилась позже', () => {
    expect(
      photosArchiveUrl({
        note: 'Телефон: +7900\nАрхив фото: https://raspechatkaa.ru/api/leads/archive/lead-1.zip?token=2\nФото: 40 шт',
      }),
    ).toBe('https://raspechatkaa.ru/api/leads/archive/lead-1.zip?token=2');
  });

  it('поле важнее примечания: там ссылка свежее', () => {
    expect(
      photosArchiveUrl({
        photosArchiveUrl: 'https://raspechatkaa.ru/new',
        note: 'Архив фото: https://raspechatkaa.ru/old',
      }),
    ).toBe('https://raspechatkaa.ru/new');
  });

  it('заказ отгружен — поля нет, кнопки тоже', () => {
    // После отгрузки исходники удаляются, и поле обнуляется: показывать
    // кнопку, которая ведёт в пустоту, хуже, чем не показывать ничего.
    expect(photosArchiveUrl({ photosArchiveUrl: null, note: 'Телефон: +7900' })).toBeNull();
  });

  it('в примечании не ссылка — кнопку не рисуем', () => {
    expect(photosArchiveUrl({ note: 'Архив фото: уточнить у клиента' })).toBeNull();
  });
});

describe('имя скачиваемого архива', () => {
  it('к ссылке добавляется номер заказа', () => {
    // Сайт номера не знает — заказ заводит CRM уже после заявки.
    expect(
      archiveUrlNamedBy('https://site/api/leads/archive/session/x?token=1', '20261016-5'),
    ).toBe('https://site/api/leads/archive/session/x?token=1&name=20261016-5');
  });

  it('у ссылки без параметров — первым параметром', () => {
    expect(archiveUrlNamedBy('https://site/archive', '12')).toBe(
      'https://site/archive?name=12',
    );
  });

  it('номера нет — ссылку не трогаем', () => {
    expect(archiveUrlNamedBy('https://site/archive', null)).toBe(
      'https://site/archive',
    );
  });
});

/**
 * Имя скачанного архива становится именем папки, а по нему утилита
 * «Печать на 4 принтера» выбирает формат (20.12.2026).
 */
describe('имя архива: номер и заказанный формат', () => {
  const title = (...items: [string, string?][]) =>
    archiveTitle({
      numberOrder: '20261203-020',
      productCategory: 'PHOTO',
      items: items.map(([formatPaper, typePaper = 'GLOSS']) => ({ formatPaper, typePaper })),
    });

  it.each([
    ['Фото 10×15 без полей', '10х15 без полей'],
    ['Фото 10×15 с полями', '10х15 с полями'],
    ['Фото 7,5×10 без полей', '7.5х10 без полей'],
    ['Фото 7,5×10 с полями', '7.5х10 с полями'],
    ['Печать фото в стиле Polaroid', 'полароид'],
    ['Печать фото в стиле Instax', 'инстакс'],
    ['Печать фото А4', 'А4'],
    // Как пишут от руки в заявках с Авито.
    ['паларойд', 'полароид'],
    ['паларойд(подарок)', 'полароид'],
    ['10x15(c полями)(папка 2 ваша))', '10х15 с полями'],
    ['косяк 7,5х10  с полями', '7.5х10 с полями'],
    ['7.5x10 с полями', '7.5х10 с полями'],
    ['a5', 'А5'],
    ['10х15', '10х15'],
  ])('%s → %s', (formatPaper, expected) => {
    expect(title([formatPaper])).toBe(`20261203-020 ${expected}`);
  });

  it('матовая — словом после формата', () => {
    expect(title(['Фото 10×15 без полей', 'MATTE'])).toBe('20261203-020 10х15 без полей матовая');
  });

  it('несколько форматов — через «и», у каждого свои поля и бумага', () => {
    expect(title(['10×15 без полей', 'MATTE'], ['паларойд'])).toBe(
      '20261203-020 10х15 без полей матовая и полароид',
    );
    expect(title(['10×15 без полей+паларойд'])).toBe('20261203-020 10х15 без полей и полароид');
  });

  it('один формат двумя позициями — один раз', () => {
    expect(title(['паларойд'], ['паларойд подарок'])).toBe('20261203-020 полароид');
  });

  it('формат не разобрать — «другое», а не молчание', () => {
    expect(title(['10×15 без полей'], ['59'])).toBe('20261203-020 10х15 без полей и другое');
  });

  it('сайт не вырежет из имени ни знака и не обрежет его', () => {
    const all = title(
      ['Фото 10×15 без полей', 'MATTE'],
      ['Фото 10×15 с полями', 'MATTE'],
      ['Фото 7,5×10 без полей', 'MATTE'],
    );
    expect(all).toBe('20261203-020 разные форматы');
    for (const t of [all, title(['Фото 7,5×10 с полями', 'MATTE'], ['Печать фото А4'])]) {
      // Тот же набор, что в safeArchiveName сайта (web-photo, leads.controller.ts).
      expect(t).toMatch(/^[0-9A-Za-zА-Яа-яЁё ._-]{1,80}$/);
    }
  });

  it('не фото — только номер', () => {
    expect(
      archiveTitle({
        numberOrder: '20261203-019',
        productCategory: 'TSHIRT',
        items: [{ formatPaper: 'что-то 10×15 с полями', typePaper: 'MATTE' }],
      }),
    ).toBe('20261203-019');
  });

  it('подпись уходит в ссылку целиком', () => {
    expect(archiveUrlNamedBy('https://x/a?token=1', '20261203-020 полароид')).toBe(
      'https://x/a?token=1&name=' + encodeURIComponent('20261203-020 полароид'),
    );
  });
});
