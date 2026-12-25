import {
  lineOf,
  printInsteadOfArticle,
  templateByArticle,
  templateOf,
} from './tshirt-template';

describe('шаблон футболки', () => {
  it('по умолчанию — из артикула', () => {
    expect(templateByArticle('eyes-black-M')).toBe('eyes');
    expect(templateByArticle('ПАПА-black-XL')).toBe('papa-ru');
    expect(templateByArticle('papa-black-L')).toBe('papa-en');
    expect(templateByArticle('customer-black-1-M')).toBe('custom');
    expect(templateByArticle('JDM-1-1-black-S')).toBeNull();
    expect(templateByArticle(null)).toBeNull();
  });

  it('выбранный руками главнее артикула', () => {
    const item = { marketplaceArticle: 'eyes-black-M', template: 'papa-ru' };
    expect(templateOf(item)).toBe('papa-ru');
    expect(lineOf(item)).toBe('papa');
  });

  it('незнакомое значение из базы не мешает артикулу', () => {
    expect(
      lineOf({ marketplaceArticle: 'eyes-black-M', template: 'old' }),
    ).toBe('eyes');
  });

  it('принт подписываем, только когда он расходится с артикулом', () => {
    const name = (marketplaceArticle: string | null, template: string | null) =>
      printInsteadOfArticle({ marketplaceArticle, template });
    expect(name('eyes-black-M', 'papa-en')).toBe('PAPA (английскими буквами)');
    expect(name('eyes-black-M', 'eyes')).toBeNull();
    expect(name('eyes-black-M', null)).toBeNull();
    // Обычный заказ: артикула нет, расходиться не с чем.
    expect(name(null, 'eyes')).toBeNull();
  });
});
