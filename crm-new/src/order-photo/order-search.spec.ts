import { OrderPhotoService } from './order-photo.service';
import { compareFound, orderNumberTail } from './order-search';
import { EnumRole, EnumStatus } from 'src/generated/prisma/enums';
import type DtoAllOrdersforQuery from './dto/all-oreders-for-query.dto';

/**
 * Поиск по последним трём цифрам номера (22.12.2026).
 *
 * Случай владельца: ввёл «222», чтобы открыть 20261221-222. Список показал
 * все заказы за 22.12.2026 (в дате тоже «222»), оплаченные стояли выше, а
 * нужный — последним.
 */

interface Row {
  id: string;
  numberOrder: string;
  status: EnumStatus;
  createdAt: Date;
  productCategory: string;
  marketplaceOrderNumber?: string;
  note?: string;
}

const row = (
  numberOrder: string,
  status: EnumStatus,
  extra: Partial<Row> = {},
): Row => ({
  id: numberOrder,
  numberOrder,
  status,
  productCategory: 'PHOTO',
  createdAt: new Date(
    `${numberOrder.slice(0, 4)}-${numberOrder.slice(4, 6)}-${numberOrder.slice(6, 8)}T10:00:00Z`,
  ),
  ...extra,
});

type Condition = Record<string, unknown>;

/** Маленькая «база»: понимает ровно те условия, что собирает список. */
function matches(order: Row, where: Condition): boolean {
  return Object.entries(where).every(([field, rule]) => {
    if (rule === undefined) return true;
    if (field === 'OR') {
      return (rule as Condition[]).some((part) => matches(order, part));
    }
    const value = (order as unknown as Condition)[field];
    if (rule === null || typeof rule !== 'object') return value === rule;
    const r = rule as {
      in?: unknown[];
      notIn?: unknown[];
      not?: unknown;
      endsWith?: string;
      contains?: string;
    };
    const text = typeof value === 'string' ? value : null;
    if (r.in && !r.in.includes(value)) return false;
    if (r.notIn && r.notIn.includes(value)) return false;
    if (r.not !== undefined && value === r.not) return false;
    if (r.endsWith && !text?.endsWith(r.endsWith)) return false;
    if (r.contains && !text?.toLowerCase().includes(r.contains.toLowerCase())) {
      return false;
    }
    return true;
  });
}

function search(rows: Row[], query: Partial<DtoAllOrdersforQuery>) {
  const prisma = {
    orderPhoto: {
      findMany: (args: { where: Condition; take?: number; skip?: number }) => {
        const found = rows.filter((order) => matches(order, args.where));
        const from = args.skip ?? 0;
        return Promise.resolve(
          found.slice(from, args.take ? from + args.take : undefined),
        );
      },
      count: (args: { where: Condition }) =>
        Promise.resolve(rows.filter((o) => matches(o, args.where)).length),
    },
    $transaction: (calls: Promise<unknown>[]) => Promise.all(calls),
  };
  const service = new OrderPhotoService(
    prisma as never,
    null as never,
    null as never,
    null as never,
    null as never,
    null as never,
    null as never,
    null as never,
  );
  return service.getAllOrders(
    { page: 1, limit: 10, ...query },
    'admin',
    EnumRole.ADMIN,
  );
}

const numbers = (result: { data: { numberOrder: string }[] }) =>
  result.data.map((order) => order.numberOrder);

const SCREEN: Row[] = [
  row('20261001-001', EnumStatus.PAID, { note: 'телефон 8 222 00' }),
  row('20261222-250', EnumStatus.NEW),
  row('20261222-252', EnumStatus.NEW),
  row('20261222-265', EnumStatus.FOLDER_STRUCTURE_CREATED),
  row('20260929-222', EnumStatus.PAID),
  row('20261013-222', EnumStatus.PAID),
  row('20261221-222', EnumStatus.IN_PROGRESS),
];

describe('поиск заказа по последним трём цифрам', () => {
  it('«222»: рабочий заказ первым, оплаченные под ним, остального нет', async () => {
    const result = await search(SCREEN, {
      search: '222',
      productCategory: 'PHOTO',
    });
    expect(numbers(result)).toEqual([
      '20261221-222',
      '20261013-222',
      '20260929-222',
    ]);
    expect(result.meta.quantityElements).toBe(3);
  });

  it.each(['PHOTO', 'TSHIRT', 'CANVAS'] as const)(
    'правило одно и то же: %s',
    async (productCategory) => {
      const rows = SCREEN.map((order) => ({ ...order, productCategory }));
      const result = await search(rows, { search: '222', productCategory });
      expect(numbers(result)[0]).toBe('20261221-222');
      expect(numbers(result)).toHaveLength(3);
    },
  );

  it('футболка и холст в производстве — рабочий заказ, стоит сверху', async () => {
    for (const productCategory of ['TSHIRT', 'CANVAS'] as const) {
      const result = await search(
        [
          row('20261219-222', EnumStatus.PAID, { productCategory }),
          row('20261130-222', EnumStatus.SENT, { productCategory }),
        ],
        { search: '222', productCategory },
      );
      expect(numbers(result)).toEqual(['20261130-222', '20261219-222']);
    }
  });

  it('заказ с Ozon находится по последним цифрам номера площадки', async () => {
    const result = await search(
      [
        row('20261221-240', EnumStatus.NEW, {
          productCategory: 'TSHIRT',
          marketplaceOrderNumber: '55123456-0222',
        }),
        row('20261222-241', EnumStatus.NEW, { productCategory: 'TSHIRT' }),
      ],
      { search: '222', productCategory: 'TSHIRT' },
    );
    expect(numbers(result)).toEqual(['20261221-240']);
  });

  it('номера с таким хвостом нет — ищет в контакте и заметке, но не в дате', async () => {
    const result = await search(
      SCREEN.filter((order) => !order.numberOrder.endsWith('-222')),
      { search: '222', productCategory: 'PHOTO' },
    );
    expect(numbers(result)).toEqual(['20261001-001']);
  });

  it('полный номер и дата ищутся как раньше', async () => {
    expect(numbers(await search(SCREEN, { search: '20261221-222' }))).toEqual([
      '20261221-222',
    ]);
    expect(numbers(await search(SCREEN, { search: '20261222' }))).toHaveLength(
      3,
    );
  });

  it('рабочие заказы сверху и тогда, когда найденное не влезло на страницу', async () => {
    const paid = Array.from({ length: 12 }, (_, i) =>
      row(`202610${String(i + 10)}-1${String(i + 10)}`, EnumStatus.PAID, {
        note: 'Анна',
      }),
    );
    const rows = [
      ...paid,
      row('20260901-300', EnumStatus.READY, { note: 'Анна' }),
    ];
    const first = await search(rows, { search: 'анна' });
    const second = await search(rows, { search: 'анна', page: 2 });
    expect(numbers(first)[0]).toBe('20260901-300');
    const all = [...numbers(first), ...numbers(second)];
    expect(all).toHaveLength(13);
    expect(new Set(all).size).toBe(13);
  });
});

describe('хвост номера', () => {
  it.each([
    ['222', '222'],
    [' 008 ', '008'],
    ['-222', '222'],
  ])('«%s» — это хвост', (input, tail) => {
    expect(orderNumberTail(input)).toBe(tail);
  });

  it.each(['22', '2222', '20261221-222', 'анна', '@222', '', undefined])(
    '«%s» — обычный поиск',
    (input) => {
      expect(orderNumberTail(input)).toBeUndefined();
    },
  );
});

describe('порядок найденного', () => {
  it('закрытые внизу, внутри — сначала новые', () => {
    const at = (day: number) => new Date(Date.UTC(2026, 11, day));
    const list = [
      { status: EnumStatus.PAID, createdAt: at(20) },
      { status: EnumStatus.NEW, createdAt: at(1) },
      { status: EnumStatus.COMPLETED, createdAt: at(21) },
      { status: EnumStatus.READY, createdAt: at(5) },
    ].sort(compareFound);
    expect(list.map((o) => o.status)).toEqual([
      EnumStatus.READY,
      EnumStatus.NEW,
      EnumStatus.COMPLETED,
      EnumStatus.PAID,
    ]);
  });
});
