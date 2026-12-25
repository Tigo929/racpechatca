import { decodeOriginalName } from './original-name';

describe('имя загруженного файла', () => {
  const broken = (name: string) => Buffer.from(name, 'utf8').toString('latin1');

  it.each([
    ['русское из multer', broken('Без-имени-1.png'), 'Без-имени-1.png'],
    ['уже нормальное', 'Без-имени-1.png', 'Без-имени-1.png'],
    ['латиница', 'IMG_1623.JPG', 'IMG_1623.JPG'],
    ['не UTF-8', 'caf\u00e9.png', 'caf\u00e9.png'],
  ])('%s', (_name, value, expected) => {
    expect(decodeOriginalName(value)).toBe(expected);
  });
});
