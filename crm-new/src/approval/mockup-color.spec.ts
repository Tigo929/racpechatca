import { MockupService } from './mockup.service';

/** Заказ с сайта: в позиции «Чёрная», а заготовка называется «Чёрный». */
describe('заготовка под цвет позиции', () => {
  const templates = [
    { id: 'w', color: 'Белый' },
    { id: 'b', color: 'Чёрный' },
  ];
  const service = new MockupService(
    { mockupTemplate: { findMany: () => Promise.resolve(templates) } } as never,
    {} as never,
  );

  it.each([
    ['Чёрная', 'b'],
    ['Чёрный', 'b'],
    ['Белая', 'w'],
    ['Белый', 'w'],
  ])('%s → заготовка %s', async (color, id) => {
    expect((await service.findByColorAndSide(color, 'FRONT'))?.id).toBe(id);
  });

  it('незнакомый цвет заготовку не получает', async () => {
    expect(await service.findByColorAndSide('Бежевый', 'FRONT')).toBeNull();
  });
});
