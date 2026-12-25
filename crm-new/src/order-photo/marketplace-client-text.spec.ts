import {
  buildMarketplaceArrivalText,
  buildMarketplaceReviewText,
  parseProducts,
  productTitle,
} from './marketplace-client-text';

describe('просьба об отзыве покупателю Ozon', () => {
  it('ссылка ведёт на купленный товар', () => {
    const text = buildMarketplaceReviewText([
      { offerId: 'papa-black-XL', sku: '6388701925' },
    ]);
    expect(text).toContain('Как вам футболка «Papa»');
    expect(text).toContain('https://www.ozon.ru/product/6388701925/');
  });

  it('два размера одной карточки — одна ссылка', () => {
    const text = buildMarketplaceReviewText([
      { offerId: 'eyes-black-M', sku: '1' },
      { offerId: 'eyes-black-L', sku: '2' },
    ]);
    expect(text.match(/ozon\.ru\/product/g)).toHaveLength(1);
  });

  it('номер товара неизвестен — список заказов, а не битая ссылка', () => {
    expect(
      buildMarketplaceReviewText([
        { offerId: 'customer-black-1-M', sku: null },
      ]),
    ).toContain('https://www.ozon.ru/my/orderlist');
  });

  it('подарок не обещан в обмен на отзыв — Ozon это запрещает', () => {
    const text = buildMarketplaceReviewText([
      { offerId: 'eyes-black-M', sku: '1' },
    ]);
    const gift = text.split('\n').find((line) => line.includes('подарок'))!;
    expect(gift).toContain('бесплатно');
    expect(gift).not.toMatch(/отзыв/i);
    expect(text).not.toMatch(/за (хороший|положительный)? ?отзыв/i);
  });

  it('товары узнаются по артикулу', () => {
    expect(productTitle('eyes-white-S')).toBe('футболка с глазами');
    expect(productTitle('ПАПА-black-M')).toBe('футболка «Папа»');
    expect(productTitle('customer-black-1-M')).toBe('футболка с вашим принтом');
    expect(productTitle('JDM-1-1-white-M')).toBe('футболка');
  });

  it('шаблон в заказе сменили — пишем про то, что человек получил', () => {
    const products = parseProducts(
      [{ offerId: 'eyes-black-M', sku: '123' }],
      [{ marketplaceArticle: 'eyes-black-M', template: 'papa-ru' }],
    );
    const arrival = buildMarketplaceArrivalText([
      { orderNumber: '1', products },
    ]);
    expect(arrival).toContain('Футболка «Папа»');
    const review = buildMarketplaceReviewText(products);
    expect(review).toContain('футболка «Папа»');
    expect(review).not.toMatch(/глаз/i);
    // Отзыв оставляют на карточке, которую купили.
    expect(review).toContain('/product/123/');
  });

  it('чужие данные вместо позиций не ломают текст', () => {
    expect(parseProducts(null)).toEqual([]);
    expect(
      parseProducts([{ offerId: 'eyes-black-M', sku: '1/../x' }, 'мусор']),
    ).toEqual([{ offerId: 'eyes-black-M', sku: null }]);
  });
});
