import {
  deliveryLine,
  greetingFor,
  itemsList,
  money,
  renderGreeting,
} from './greeting-message';

/**
 * Текст, который клиент видит дословно.
 *
 * Ошибка здесь не ломает систему — она приходит человеку в мессенджер и
 * остаётся там навсегда. Один такой случай уже был: в сообщение уходила
 * сама метка «{{ДОСТАВКА}}», потому что воркер собирали со старым кодом,
 * а шаблон был новый.
 */
describe('первое сообщение клиенту', () => {
  const base = {
    name: 'Полина',
    numberOrder: '1043',
    category: 'PHOTO',
    items: [{ title: 'Фото 10×15 с полями', quantity: 10 }],
    total: 2790,
    deliveryMethod: 'YANDEX_PVZ',
    deliveryCost: 300,
  };

  it('в тексте не остаётся ни одной метки', () => {
    const text = renderGreeting(base);
    expect(text).not.toMatch(/\{\{|\}\}/u);
    expect(text).not.toContain('{greeting}');
  });

  it('доставка названа способом и суммой', () => {
    expect(renderGreeting(base)).toContain('Доставка Яндекс ПВЗ — 300 ₽');
  });

  it('в тексте есть номер заказа', () => {
    // Номер нужен клиенту, чтобы сослаться на заказ в переписке.
    expect(renderGreeting(base)).toContain('№1043');
  });

  it('самовывоз назван бесплатным, а не пропущен', () => {
    // Пустая строка оставила бы дыру между списком и суммой.
    const text = renderGreeting({
      ...base,
      deliveryMethod: 'PICKUP',
      deliveryCost: 0,
    });
    expect(text).toContain('Самовывоз — бесплатно');
  });

  it('нулевая доставка у ПВЗ — это подарок, а не неизвестность', () => {
    // CRM обнуляет доставку сама, когда сумма достаёт до порога.
    expect(deliveryLine('YANDEX_PVZ', 0)).toContain('бесплатно');
    expect(deliveryLine('YANDEX_PVZ', 0)).toContain('Яндекс ПВЗ');
  });

  it('пункт Ozon назван Ozon, а не Яндекс (04.12.2026)', () => {
    // Клиент выбрал на сайте Ozon, а в приветствии прочёл «Яндекс ПВЗ».
    expect(deliveryLine('OZON_PVZ', 300)).toBe('🚚 Доставка Ozon ПВЗ — 300 ₽');
    expect(deliveryLine('OZON_PVZ', 0)).toBe(
      '🚚 Доставка Ozon ПВЗ — бесплатно',
    );
    expect(deliveryLine('YANDEX_PVZ', 300)).toBe(
      '🚚 Доставка Яндекс ПВЗ — 300 ₽',
    );
  });

  it('неизвестный способ с ценой — просто «Доставка», без выдуманного пункта', () => {
    expect(deliveryLine(null, 300)).toBe('🚚 Доставка — 300 ₽');
    expect(deliveryLine('WB_SELLER', 300)).not.toContain('Яндекс');
  });

  it('своя доставка холста названа доставкой до двери, а не Яндекс ПВЗ', () => {
    expect(deliveryLine('PRODUCTION_MSK', 700)).toBe(
      '🚚 Доставка до двери в пределах МКАД — 700 ₽',
    );
  });

  it('сумма с пробелами между разрядами', () => {
    expect(money(2790)).toBe('2 790');
    expect(money(1234567)).toBe('1 234 567');
    expect(money(0)).toBe('—');
  });

  it('обращение без имени не превращается в «Здравствуйте, !»', () => {
    expect(greetingFor(null)).toBe('Здравствуйте!');
    expect(greetingFor('  ')).toBe('Здравствуйте!');
    expect(greetingFor('Пётр')).toBe('Здравствуйте, Пётр!');
  });

  it('список позиций — по строке на позицию', () => {
    const out = itemsList([
      { title: 'Polaroid', quantity: 20 },
      { title: 'Фото 10×15', quantity: 50 },
    ]);
    expect(out.split('\n')).toHaveLength(2);
    expect(out).toContain('• Polaroid — 20 шт.');
  });

  it('заказ без позиций не оставляет пустую строку', () => {
    expect(itemsList([])).toContain('уточним состав');
  });

  it('у каждого направления свой следующий шаг', () => {
    expect(renderGreeting({ ...base, category: 'PHOTO' })).toContain(
      'фотографии',
    );
    expect(renderGreeting({ ...base, category: 'CANVAS' })).toContain('холсте');
    expect(renderGreeting({ ...base, category: 'TSHIRT' })).toContain(
      'футболке',
    );
  });

  it('незнакомое направление получает общий текст, а не пустоту', () => {
    const text = renderGreeting({ ...base, category: 'ЧТО-ТО' });
    expect(text).toContain('Получили вашу заявку');
    expect(text).not.toMatch(/\{\{/u);
  });
});

/**
 * Разметка для Telegram.
 *
 * Сообщение бота разбирает Telethon, и это единственное место, где разметка
 * вообще работает. Ошибка в ней видна не нам, а клиенту: он получит текст
 * с голыми значками или с проглоченным куском. Поэтому проверяется и то,
 * что разметка появляется где нужно, и то, что её нет там, где текст
 * копируют руками.
 */
describe('первое сообщение: разметка', () => {
  const base = {
    name: 'Эрик',
    numberOrder: '20261002-027',
    category: 'PHOTO',
    items: [{ title: 'Печать фото в стиле Polaroid', quantity: 25 }],
    total: 700,
    deliveryMethod: 'YANDEX_PVZ',
    deliveryCost: 300,
  };

  it('для бота номер заказа моноширинный: в Telegram он копируется нажатием', () => {
    const text = renderGreeting(base, 'telegram');
    expect(text).toContain('№`20261002-027`');
  });

  it('для копирования руками разметки нет: значки видел бы клиент', () => {
    const text = renderGreeting(base, 'plain');
    expect(text).toContain('№20261002-027');
    expect(text).not.toContain('`');
  });

  it('по умолчанию разметки нет', () => {
    expect(renderGreeting(base)).not.toContain('`');
  });

  /*
   * Telethon обратный слеш не разбирает: 17.12.2026 клиенту пришло
   * «размер XXL\\(54\\)». Слешей в тексте не должно быть никогда.
   */
  it('размер футболки со скобками доходит без слешей', () => {
    const text = renderGreeting(
      {
        ...base,
        category: 'TSHIRT',
        items: [{ title: 'Футболка Чёрная, размер XXL(54)', quantity: 1 }],
      },
      'telegram',
    );
    expect(text).toContain('• Футболка Чёрная, размер XXL(54) — 1 шт.');
    expect(text).not.toContain('\\');
  });

  it('одиночные звёздочка и подчёркивание остаются как есть', () => {
    const text = renderGreeting(
      {
        ...base,
        name: '*Эрик*',
        items: [{ title: 'фото_10х15', quantity: 2 }],
      },
      'telegram',
    );
    expect(text).toContain('*Эрик*');
    expect(text).toContain('фото_10х15');
  });

  it('парные знаки и ссылка в значениях не превращаются в разметку', () => {
    const text = renderGreeting(
      { ...base, name: '**Эрик** `x` __y__ ~~z~~ [тык](http://a.b)' },
      'telegram',
    );
    expect(text).not.toMatch(/\*\*|__|~~|\]\(/u);
    // Обратные кавычки — только у номера заказа.
    expect(text.match(/`/g)).toHaveLength(2);
  });

  it('в самих шаблонах специальных знаков нет — иначе экранировать пришлось бы и их', () => {
    for (const category of ['PHOTO', 'CANVAS', 'TSHIRT', 'ЧТО-ТО']) {
      const plain = renderGreeting({ ...base, category }, 'plain');
      expect(plain).not.toMatch(/[*_`~[\]]/u);
    }
  });
});

/**
 * Фотографии уже у нас.
 *
 * Клиент отдал файлы на сайте и ждёт подтверждения, что они дошли.
 * Просьба «отправьте фотографии сюда» в этот момент означает для него,
 * что загрузка не сработала: он либо шлёт всё заново, либо решает, что
 * заказ не принят. Поэтому текст должен подтверждать, а не просить.
 */
describe('приветствие, когда фотографии загружены', () => {
  const base = {
    name: 'Иван',
    numberOrder: '20261016-5',
    category: 'PHOTO',
    items: [{ title: 'Фото 10×15', quantity: 40 }],
    total: 480,
    deliveryMethod: 'YANDEX_PVZ',
    deliveryCost: 0,
  };

  it('не просит прислать файлы и не зовёт в облако', () => {
    const text = renderGreeting({ ...base, photosUploaded: true });
    expect(text).not.toContain('отправьте фотографии');
    expect(text).not.toContain('Яндекс Диск');
    expect(text).not.toContain('облачном сервисе');
  });

  it('подтверждает получение и просит одно «да»', () => {
    const text = renderGreeting({ ...base, photosUploaded: true });
    expect(text).toContain('Фотографии мы получили');
    expect(text).toContain('Всё верно?');
    expect(text).toContain('«да»');
  });

  it('состав и сумма остаются: по ним человек узнаёт свой заказ', () => {
    const text = renderGreeting({ ...base, photosUploaded: true });
    expect(text).toContain('Фото 10×15 — 40 шт.');
    expect(text).toContain('480');
    expect(text).toContain('20261016-5');
  });

  it('заказ оформлен руками — просьба прислать файлы остаётся', () => {
    // Авито или звонок: файлов у нас нет, и молчать об этом нельзя.
    const text = renderGreeting({ ...base, photosUploaded: false });
    expect(text).toContain('отправьте фотографии для печати прямо сюда');
  });

  it('холст и футболка не затронуты: там нужен макет', () => {
    const canvas = renderGreeting({
      ...base,
      category: 'CANVAS',
      photosUploaded: true,
    });
    expect(canvas).toContain('отправьте фотографию для печати прямо сюда');
  });
});
