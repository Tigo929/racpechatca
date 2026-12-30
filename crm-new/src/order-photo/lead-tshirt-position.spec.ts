import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DtoCreateLead } from './dto/create-lead.dto';
import { leadTshirtPositions, tshirtTitle } from './lead-tshirt-position';

const NO_MONEY = { quantity: 0, unitPrice: 0, pricePosition: 0 };

const cart = {
  name: 'Тест',
  phone: '+79000000000',
  productCategory: 'TSHIRT',
  productName: 'Футболки из корзины',
  quantity: 3,
  items: [
    {
      productSlug: 'futbolka-kot-samuray',
      productName: 'Футболка «Кот-самурай»',
      quantity: 2,
      unitPrice: 1200,
      total: 2400,
      tshirtColor: 'black' as const,
      tshirtSize: 'M' as const,
      tshirtPlacement: 'front' as const,
      tshirtPrintSlug: 'kot-samuray',
      tshirtPrintName: 'Кот-самурай (ai-cat-1)',
    },
    {
      productSlug: 'futbolka-volk',
      productName: 'Футболка «Волк»',
      quantity: 1,
      unitPrice: 1200,
      total: 1200,
      tshirtColor: 'white' as const,
      tshirtSize: 'XL' as const,
      tshirtPlacement: 'back' as const,
      tshirtPrintSlug: 'volk',
      tshirtPrintName: 'Волк (ai-carpet-1)',
    },
  ],
};

describe('футболки из заявки с сайта', () => {
  it('корзина: каждая футболка — своя позиция', () => {
    const [first, second] = leadTshirtPositions(
      { ...cart, utmSource: 'yandex' },
      { ...NO_MONEY, quantity: 3, pricePosition: 3600 },
    );
    expect(first).toMatchObject({
      color: 'Чёрный',
      size: 'M',
      printLocation: 'FRONT',
      quantity: 2,
      price: 1200,
      pricePosition: 2400,
      designNote: 'Готовый принт: Кот-самурай (ai-cat-1). Источник: yandex',
    });
    expect(second).toMatchObject({
      color: 'Белый',
      size: 'XL',
      printLocation: 'BACK',
      quantity: 1,
      pricePosition: 1200,
    });
  });

  it('одна футболка приходит полями заявки, как раньше', () => {
    const positions = leadTshirtPositions(
      { tshirtColor: 'black', tshirtSize: 'S', tshirtPlacement: 'front' },
      { quantity: 1, unitPrice: 1200, pricePosition: 1200 },
    );
    expect(positions).toHaveLength(1);
    expect(positions[0].designNote).toContain('макет клиента');
  });

  it('корпоративная заявка без цены позиций не создаёт', () => {
    expect(leadTshirtPositions({}, { ...NO_MONEY, quantity: 50 })).toEqual([]);
  });

  it('приём заявок пропускает поля футболки внутри строки', async () => {
    const strict = { whitelist: true, forbidNonWhitelisted: true };
    expect(
      await validate(plainToInstance(DtoCreateLead, cart), strict),
    ).toEqual([]);
    const wrong = structuredClone(cart) as { items: { tshirtSize: string }[] };
    wrong.items[0].tshirtSize = '5XL';
    expect(
      await validate(plainToInstance(DtoCreateLead, wrong), strict),
    ).toHaveLength(1);
  });
});

describe('название футболки для клиента', () => {
  it('берёт принт из примечания и прячет артикул', () => {
    const color = 'Чёрный';
    expect(
      tshirtTitle({
        color,
        designNote: 'Готовый принт: Кот-самурай (ai-cat-1)',
      }),
    ).toBe('Футболка чёрная «Кот-самурай»');
    expect(
      tshirtTitle({
        color,
        designNote:
          'Крой: оверсайз. Готовый принт: Не душнила, а аналитик (cat-3-2). Источник: yandex / cpc',
      }),
    ).toBe('Футболка чёрная «Не душнила, а аналитик»');
  });

  it('без готового принта — просто футболка', () => {
    expect(tshirtTitle({ color: 'Белый', designNote: null })).toBe(
      'Футболка белая',
    );
    expect(
      tshirtTitle({ color: 'Белый', designNote: 'Принт: макет клиента' }),
    ).toBe('Футболка белая');
  });
});
