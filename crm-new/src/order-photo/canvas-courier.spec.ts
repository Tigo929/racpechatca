import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { deliveryPaidFor } from 'src/reports/order-delivery-cost';
import { costSettingsFrom } from 'src/reports/order-cogs';
import { missingCourierInfo } from './courier-info';
import { DtoCreateLead } from './dto/create-lead.dto';
import { canvasCourierPrice, courierReceiveText } from './free-delivery';
import { deliveryLine } from './greeting-message';

describe('доставка холста за МКАД', () => {
  it('700 ₽ внутри, +50 ₽ за каждый километр снаружи', () => {
    expect(canvasCourierPrice(0)).toBe(700);
    expect(canvasCourierPrice(7)).toBe(1050);
    expect(canvasCourierPrice(null)).toBe(700);
    expect(canvasCourierPrice(-3)).toBe(700);
  });

  it('километры отдаём подрядчику, а не записываем в прибыль', () => {
    const s = costSettingsFrom(null);
    expect(deliveryPaidFor('PRODUCTION_MSK', s, 7)).toBe(1050);
    expect(deliveryPaidFor('PRODUCTION_MSK', s)).toBe(700);
    expect(deliveryPaidFor('PICKUP', s, 7)).toBe(0);
  });

  it('клиенту и менеджеру видно, сколько километров и почему такая цена', () => {
    expect(deliveryLine('PRODUCTION_MSK', 1050, 7)).toBe(
      '🚚 Доставка до двери, 7 км за МКАД — 1 050 ₽',
    );
    expect(courierReceiveText(7)).toContain('1050 ₽ (700 + 7 × 50)');
    expect(courierReceiveText(null)).toContain('Точку на карте клиент не');
  });

  it('адрес из заявки больше не просим в переписке', () => {
    expect(
      missingCourierInfo({
        deliveryMethod: 'PRODUCTION_MSK',
        note: 'Телефон: +79990000000\nАдрес доставки: Балашиха, Поповка, 7',
      }),
    ).toBeNull();
  });

  const check = (extra: object) =>
    validate(
      plainToInstance(DtoCreateLead, {
        name: 'Тест',
        phone: '+79990000000',
        delivery: 'courier_msk',
        ...extra,
      }),
      { whitelist: true, forbidNonWhitelisted: true },
    );

  it('новые поля заявки принимаются, дробные километры — нет', async () => {
    const good = await check({
      deliveryAddress: 'Балашиха, Поповка, 7',
      deliveryLat: 55.79,
      deliveryLng: 37.93,
      deliveryMkadKm: 7,
    });
    expect(good).toEqual([]);
    const bad = await check({ deliveryMkadKm: 7.5 });
    expect(bad.map((e) => e.property)).toEqual(['deliveryMkadKm']);
  });
});
