import { tshirtColorKey, tshirtColorLabel, tshirtName } from './tshirt-color';

describe('цвет футболки', () => {
  it('сайт, CRM и площадки называют один цвет по-разному', () => {
    for (const color of ['Чёрная', 'Черная', 'Чёрный', ' черный ', 'black']) {
      expect(tshirtColorKey(color)).toBe('black');
      expect(tshirtColorLabel(color)).toBe('Чёрный');
    }
    for (const color of ['Белая', 'белый', 'white']) {
      expect(tshirtColorKey(color)).toBe('white');
      expect(tshirtColorLabel(color)).toBe('Белый');
    }
  });

  it('незнакомый цвет не подменяется', () => {
    expect(tshirtColorLabel(' Бежевый ')).toBe('Бежевый');
    expect(tshirtColorKey('Бежевый')).not.toBe(tshirtColorKey('Белый'));
    expect(tshirtName('Бежевый')).toBe('Футболка Бежевый');
  });

  it('клиенту — по-русски', () => {
    expect(tshirtName('Чёрный')).toBe('Футболка чёрная');
    expect(tshirtName('Белая')).toBe('Футболка белая');
  });
});
