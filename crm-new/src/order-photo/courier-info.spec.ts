import { missingCourierInfo } from './courier-info';
import { renderGreeting } from './greeting-message';

describe('missingCourierInfo — адрес и телефон для доставки холста', () => {
  const deliveryMethod = 'PRODUCTION_MSK';

  it('ничего нет — спрашиваем и адрес, и телефон', () => {
    const text = missingCourierInfo({ deliveryMethod, note: null });
    expect(text).toContain('адрес доставки');
    expect(text).toContain('номер телефона');
  });

  it('телефон есть в заявке — спрашиваем только адрес', () => {
    const text = missingCourierInfo({
      deliveryMethod,
      note: 'Имя: Анна\nТелефон: +7 900 000-00-00',
    });
    expect(text).toContain('адрес доставки');
    expect(text).not.toContain('номер телефона');
  });

  it('адрес указан на сайте — спрашиваем только телефон', () => {
    const text = missingCourierInfo({
      deliveryMethod,
      note: '💬 Клиент просит: Адрес доставки: Ленина, 1\nTelegram: @anna',
    });
    expect(text).toBe('номер телефона для курьера');
  });

  it('всё известно или не доставка до двери — не спрашиваем', () => {
    expect(
      missingCourierInfo({
        deliveryMethod,
        note: 'Адрес доставки: Ленина, 1',
        recipientPhone: '+79000000000',
      }),
    ).toBeNull();
    expect(missingCourierInfo({ deliveryMethod: 'PICKUP' })).toBeNull();
  });

  it('приветствие по холсту: с доставкой спрашивает, при самовывозе нет', () => {
    const base = {
      name: 'Анна',
      numberOrder: '20261215-001',
      category: 'CANVAS',
      items: [{ title: 'Холст 30×40', quantity: 1 }],
      total: 1920,
      deliveryCost: 700,
    };
    const courier = renderGreeting({ ...base, deliveryMethod });
    expect(courier).toContain('📍 И сразу напишите, пожалуйста, адрес');
    const pickup = renderGreeting({ ...base, deliveryMethod: 'PICKUP' });
    expect(pickup).not.toContain('📍');
    expect(pickup).not.toContain('{{');
  });
});
