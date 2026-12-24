import { generalGuide, TOPICS } from './contractor-chat-guide';
import { billRow, rub, shortNumber } from './contractor-chat-text';

const texts = [...TOPICS.map((t) => t.intro), generalGuide(true)];
const flat = (text: string) => text.replace(/\s/g, ' ');

describe('инструкции в темах', () => {
  it.each(texts)('кто за что отвечает и пример есть в каждой', (text) => {
    for (const part of ['Распечатка</b>', 'Подрядчик</b>', 'Бот</b>', 'Пример'])
      expect(text).toContain(part);
    // Предел одного сообщения Telegram.
    expect(text.length).toBeLessThan(4096);
    // Незакрытый тег Telegram не примет, и тема осталась бы пустой.
    for (const tag of ['b', 'i'])
      expect(text.split(`<${tag}>`).length).toBe(
        text.split(`</${tag}>`).length,
      );
  });

  it('пример в «Расчётах» сходится с настоящей формулой', () => {
    const order = (number: string, cost: number) => ({
      id: 'o',
      numberOrder: `2026${number}`,
      status: 'READY',
      deliveryMethod: 'PRODUCTION_MSK',
      deliveryMkadKm: 0,
      totalOrder: 2850,
      prepaidAmount: null,
      prepayAsked: null,
      contractorCollect: 1425,
      canvasItems: [
        {
          formatCanvas: '40 × 50 см',
          sizeKey: '40x50',
          contractorCostPosition: cost,
        },
      ],
    });
    const rows = [
      billRow(
        order('1225-001', 1016),
        { paidTo: 'CONTRACTOR', paidAmount: 1425, deliveryCost: null },
        700,
      ),
      billRow(
        order('1225-002', 1504),
        { paidTo: 'OWNER', paidAmount: 1570, deliveryCost: null },
        700,
      ),
    ];
    const money = flat(TOPICS[3].intro);
    for (const row of rows) {
      expect(money).toContain(shortNumber(row.number));
      expect(money).toContain(flat(rub(row.owed)));
    }
    expect(money).toContain(flat(rub(rows[0].owed + rows[1].owed)));
  });
});
