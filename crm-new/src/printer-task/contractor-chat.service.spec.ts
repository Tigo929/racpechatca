import type { ConfigService } from '@nestjs/config';
import type { ContractorChat } from 'src/generated/prisma/client';
import { fulfillmentError } from 'src/order-photo/fulfillment';
import type { OrderPhotoService } from 'src/order-photo/order-photo.service';
import type { PrismaService } from 'src/prisma/prisma.service';
import type {
  TelegramUpdateService,
  TgUpdate,
} from 'src/telegram/telegram-update.service';
import type { TelegramService } from 'src/telegram/telegram.service';
import { ContractorChatService } from './contractor-chat.service';

type Row = Record<string, unknown>;

/** Таблица в памяти: ровно те запросы, которыми пользуется служба. */
function table(
  rows: Row[],
  extend: (row: Row) => Row = (r) => r,
  defaults: Row = {},
) {
  const fits = (row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([key, want]) => {
      if (key === 'OR') return (want as Row[]).some((w) => fits(row, w));
      if (key === 'order') return true;
      if (want !== null && typeof want === 'object') {
        const rule = want as { in?: unknown[]; not?: unknown; gt?: Date };
        if (rule.in) return rule.in.includes(row[key]);
        if (rule.gt) return true;
        return row[key] !== rule.not;
      }
      return (row[key] ?? null) === want;
    });
  const apply = (row: Row, data: Row) => {
    for (const [key, value] of Object.entries(data)) {
      const inc = (value as { increment?: number } | null)?.increment;
      row[key] = inc ? Number(row[key] ?? 0) + inc : value;
    }
    return row;
  };
  let seq = 0;
  const find = (where: Row) => rows.find((r) => fits(r, where));
  const create = (data: Row) => {
    const row = { id: `id${++seq}`, ...defaults, ...data };
    rows.push(row);
    return row;
  };
  return {
    findUnique: ({ where }: { where: Row }) => {
      const row = find(where);
      return Promise.resolve(row ? extend({ ...row }) : null);
    },
    findFirst: ({ where }: { where: Row }) => {
      const row = find(where);
      return Promise.resolve(row ? extend({ ...row }) : null);
    },
    findMany: ({ where }: { where: Row }) =>
      Promise.resolve(
        rows.filter((r) => fits(r, where)).map((r) => extend({ ...r })),
      ),
    create: ({ data }: { data: Row }) => Promise.resolve(create(data)),
    update: ({ where, data }: { where: Row; data: Row }) =>
      Promise.resolve(apply(find(where)!, data)),
    updateMany: ({ where, data }: { where: Row; data: Row }) => {
      rows.filter((r) => fits(r, where)).forEach((r) => apply(r, data));
      return Promise.resolve({});
    },
    deleteMany: ({ where }: { where: Row }) => {
      const kept = rows.filter((r) => !fits(r, where));
      rows.splice(0, rows.length, ...kept);
      return Promise.resolve({});
    },
    upsert: (args: { where: Row; create: Row; update: Row }) => {
      const row = find(args.where);
      return Promise.resolve(
        row ? apply(row, args.update) : create(args.create),
      );
    },
  };
}

const OWNER = 1;
const CONTRACTOR = 2;
const CHAT = -100500;

function build(mode: 'LIVE' | 'TEST' = 'LIVE', orderPatch: Row = {}) {
  const order: Row = {
    id: 'o1',
    numberOrder: '20261220-201',
    status: 'SENT',
    deliveryMethod: 'PRODUCTION_MSK',
    deliveryMkadKm: null,
    totalOrder: 2850,
    prepaidAmount: 1425,
    prepayAsked: null,
    contractorCollect: 1425,
    canvasItems: [
      {
        formatCanvas: '40 × 50 см',
        sizeKey: '40x50',
        quantity: 1,
        contractorCostPosition: 1016,
      },
    ],
    ...orderPatch,
  };
  const chat: Row = {
    chatId: String(CHAT),
    title: 'Холсты',
    mode,
    topicOrders: 10,
    topicPhotos: 20,
    topicDelivery: 30,
    topicMoney: 40,
  };
  const deals: Row[] = [];
  const bills: Row[] = [];
  const events: Row[] = [];
  const prisma = {
    orderPhoto: table([order]),
    contractorChat: table([chat]),
    contractorDeal: table(deals, (d) => ({ ...d, order: { ...order } }), {
      deliveryCost: null,
      testCollect: null,
    }),
    contractorBill: table(bills, undefined, { status: 'OPEN', shownHash: '' }),
    contractorDealEvent: table(events),
    partnerSettings: table([{ id: 'default', canvasDeliveryCost: 700 }]),
    user: table([{ id: 'admin', role: 'ADMIN' }]),
    $transaction: (jobs: Promise<unknown>[]) => Promise.all(jobs),
  } as unknown as PrismaService;

  let message = 100;
  const telegram = {
    postMessage: jest.fn((..._args: unknown[]) =>
      Promise.resolve({ messageId: ++message }),
    ),
    editMessageText: jest.fn((..._args: unknown[]) =>
      Promise.resolve<string | null>(null),
    ),
    editMessageReplyMarkup: jest.fn(() => Promise.resolve()),
    answerCallbackQuery: jest.fn((_id: string, _text: string) =>
      Promise.resolve(),
    ),
    callApi: jest.fn(() => Promise.resolve({ result: {} })),
    sendToOwner: jest.fn(() => Promise.resolve()),
  };
  const updateStatusOrder = jest.fn(
    (_id: string, dto: { status: string }, _user: string) => {
      order.status = dto.status;
      return Promise.resolve({});
    },
  );
  const service = new ContractorChatService(
    prisma,
    telegram as unknown as TelegramService,
    { register: jest.fn() } as unknown as TelegramUpdateService,
    { updateStatusOrder } as unknown as OrderPhotoService,
    {
      get: (key: string) =>
        key === 'TELEGRAM_OWNER_CHAT_ID' ? String(OWNER) : undefined,
    } as unknown as ConfigService,
  );
  const press = async (action: string, from = CONTRACTOR, chatId = CHAT) => {
    await service.handle({
      callback_query: {
        id: 'cb',
        data: action.includes(':') ? action : `holst:o1:${action}`,
        from: { id: from, first_name: from === OWNER ? 'Владелец' : 'Дао' },
        message: {
          message_id: Number(
            action.startsWith('holstbill')
              ? bills[0].messageId
              : deals[0].messageId,
          ),
          chat: { id: chatId },
        },
      },
    });
    return telegram.answerCallbackQuery.mock.calls.at(-1)?.[1] ?? '';
  };
  const say = (patch: Partial<NonNullable<TgUpdate['message']>>) =>
    service.handle({
      message: {
        message_id: ++message,
        chat: { id: CHAT, type: 'supergroup' },
        from: { id: CONTRACTOR, first_name: 'Дао' },
        ...patch,
      },
    });
  const send = (collect: number | null = null) =>
    service.send('o1', 'Заказ 1', chat as unknown as ContractorChat, collect);
  /** Что бот писал владельцу в личку. */
  const toOwner = () =>
    telegram.postMessage.mock.calls
      .filter((c) => c[0] === String(OWNER))
      .map((c) => String(c[1]));
  return {
    service,
    order,
    deals,
    bills,
    events,
    telegram,
    updateStatusOrder,
    press,
    say,
    send,
    toOwner,
  };
}

describe('ContractorChatService', () => {
  it('готов → доставлен → взяли деньги: заказ закрыт, расчёт готов', async () => {
    const t = build();
    await t.send();
    await t.press('ready');
    expect(t.order.status).toBe('READY');
    await t.press('delivered');
    expect(t.order.status).toBe('READY');
    expect(await t.press('took-1425')).toContain('вы взяли');
    expect(t.order.status).toBe('PAID');
    // Расход подрядчику записывается на настоящего администратора.
    expect(t.updateStatusOrder.mock.calls.at(-1)?.[2]).toBe('admin');
    expect(t.deals[0]).toMatchObject({
      paidTo: 'CONTRACTOR',
      paidAmount: 1425,
      active: false,
    });
    expect(t.toOwner()).toEqual([]);
    const bill = await t.service.dealView('o1');
    expect(bill?.bill.owed).toBe(291);
    expect(t.bills).toHaveLength(1);
  });

  it('«Доставлен» без «Готов» — статус не перескакивает через «Готов»', async () => {
    const t = build('LIVE', { contractorCollect: 0, prepaidAmount: 2850 });
    await t.send();
    await t.press('delivered');
    expect(t.updateStatusOrder.mock.calls.map((c) => c[1].status)).toEqual([
      'READY',
      'PAID',
    ]);
  });

  it('проверка: кнопки работают, статус и сумма заказа прежние', async () => {
    const t = build('TEST', { contractorCollect: null, prepaidAmount: null });
    await t.send(1425);
    await t.press('ready');
    await t.press('delivered');
    await t.press('took-1425');
    expect(t.deals[0]).toMatchObject({ test: true, paidAmount: 1425 });
    expect(t.updateStatusOrder).not.toHaveBeenCalled();
    expect(t.order).toMatchObject({ status: 'SENT', contractorCollect: null });
  });

  it('другая сумма: ждём ответ числом, меньше нужного — зовём владельца', async () => {
    const t = build();
    await t.send();
    await t.press('delivered');
    await t.press('other');
    const ask = () => ({ message_id: Number(t.deals[0].askMessageId) });
    const first = ask();
    await t.say({ text: 'не помню', reply_to_message: first });
    expect(t.deals[0].paidTo).toBeNull();
    // Переспросил новым сообщением: прежнее Telegram править не даёт.
    expect(ask()).not.toEqual(first);
    await t.say({ text: '1 000 ₽', reply_to_message: ask() });
    expect(t.deals[0]).toMatchObject({
      paidTo: 'CONTRACTOR',
      paidAmount: 1000,
    });
    expect(t.order.status).toBe('READY');
    expect(t.toOwner().join()).toMatch(/Не хватает 425/);
  });

  it('число без «ответить» понимаем, но только в теме заказов', async () => {
    const t = build();
    await t.send();
    await t.press('delivered');
    await expect(t.say({ text: '1425' })).resolves.toBe(false); // не спрашивали
    await t.press('other');
    await expect(t.say({ text: '1425' })).resolves.toBe(false); // «Общение»
    await t.say({ text: 'завтра 5 мест', message_thread_id: 10 });
    expect(t.deals[0].paidTo).toBeNull();
    await t.say({ text: '1425', message_thread_id: 10 });
    expect(t.deals[0]).toMatchObject({
      paidTo: 'CONTRACTOR',
      paidAmount: 1425,
    });
    expect(t.order.status).toBe('PAID');
  });

  it('перевели Распечатке: закрывает только владелец', async () => {
    const t = build();
    await t.send();
    await t.press('delivered');
    await t.press('owner');
    expect(t.order.status).toBe('READY');
    expect(await t.press('close')).toContain('только Распечатка');
    expect(t.order.status).toBe('READY');
    await t.press('close', OWNER, OWNER);
    expect(t.order.status).toBe('PAID');
  });

  it('сумму поменяли в CRM — старая кнопка чужое число не запишет', async () => {
    const t = build();
    await t.send();
    await t.press('delivered');
    t.order.contractorCollect = 500;
    expect(await t.press('took-1425')).toContain('Сумма изменилась');
    expect(t.deals[0].paidTo).toBeNull();
  });

  it('клиент заплатил нам после отправки — беседа узнаёт сама, один раз', async () => {
    const t = build();
    await t.send();
    await t.service.patchDeal('o1', { paidInFull: true });
    await t.service.tick();
    const notices = t.telegram.postMessage.mock.calls.filter((c) =>
      String(c[1]).includes('ничего не берите'),
    );
    expect(notices).toHaveLength(1);
    expect(t.order).toMatchObject({
      prepaidAmount: 2850,
      contractorCollect: 0,
    });
  });

  it('старое сообщение после повторной отправки не действует', async () => {
    const t = build();
    await t.send();
    const old = t.deals[0].messageId;
    await t.send();
    expect(t.deals[0].messageId).not.toBe(old);
    await t.service.handle({
      callback_query: {
        id: 'cb',
        data: 'holst:o1:ready',
        message: { message_id: Number(old), chat: { id: CHAT } },
      },
    });
    expect(t.deals[0].readyAt).toBeNull();
  });

  it('фото в теме: один готовый заказ — его и фото, альбом считается целиком', async () => {
    const t = build();
    await t.send();
    await t.press('ready');
    const photo = {
      photo: [{}],
      message_thread_id: 20,
      media_group_id: 'album',
    };
    await t.say(photo);
    await t.say(photo);
    await t.say(photo);
    expect(t.deals[0].photoCount).toBe(3);
  });

  it('фото, пока заказ не отмечен готовым: спрашиваем чьё, и он готов', async () => {
    const t = build();
    await t.send();
    await t.say({ message_id: 777, photo: [{}], message_thread_id: 20 });
    expect(t.deals[0].photoCount).toBe(0);
    await t.press('ph-777');
    expect(t.deals[0]).toMatchObject({ photoCount: 1, photoMessageId: 777 });
    expect(t.order.status).toBe('READY');
  });

  it('фото из «Общения» не трогаем', async () => {
    const t = build();
    await t.send();
    await expect(t.say({ photo: [{}] })).resolves.toBe(false);
  });

  it('расчёт: оплату отмечает только владелец, заказ уходит из долга', async () => {
    const t = build();
    await t.send();
    await t.press('delivered');
    await t.press('took-1425');
    const id = String(t.bills[0].id);
    expect(await t.press(`holstbill:${id}:pay_291`)).toContain('только');
    await t.press(`holstbill:${id}:pay_291`, OWNER);
    expect(t.bills[0].status).toBe('OPEN'); // пока только переспросили
    await t.press(`holstbill:${id}:yes_291`, OWNER);
    expect(t.bills[0]).toMatchObject({ status: 'PAID', total: 291 });
    expect(t.deals[0]).toMatchObject({ billId: id, billAmount: 291 });
  });

  it('сообщение с расчётом удалили — бот выкладывает новое', async () => {
    const t = build();
    await t.send();
    await t.press('delivered');
    const old = t.bills[0].messageId;
    t.telegram.editMessageText.mockImplementation((_chat, id) =>
      Promise.resolve(
        id === old ? 'Bad Request: message to edit not found' : null,
      ),
    );
    await t.press('took-1425');
    await t.service.tick();
    expect(t.bills).toHaveLength(1);
    expect(t.bills[0].messageId).not.toBe(old);
  });

  it('проба не затирает заказ из рабочей беседы', async () => {
    const t = build();
    await t.send();
    await expect(
      t.service.send(
        'o1',
        'Заказ 1',
        { chatId: '-1', title: 'Проба', mode: 'TEST' } as ContractorChat,
        0,
      ),
    ).rejects.toThrow('уже в рабочей беседе');
    expect(t.deals[0].test).toBe(false);
  });

  it('подключить беседу может только Распечатка', async () => {
    const t = build();
    const choose = (from: number) =>
      t.service.handle({
        callback_query: {
          id: 'cb',
          data: 'holstchat:live',
          from: { id: from },
          message: { message_id: 5, chat: { id: -777, title: 'Новая' } },
        },
      });
    await choose(CONTRACTOR);
    expect(await t.service.chats()).toEqual([
      { mode: 'LIVE', title: 'Холсты' },
    ]);
    await choose(OWNER);
    // Рабочая беседа всегда одна.
    expect(await t.service.chats()).toEqual([{ mode: 'LIVE', title: 'Новая' }]);
  });

  it.each([
    ['SENT', 'READY'],
    ['READY', 'SENT'],
    ['READY', 'PAID'],
    ['APPROVAL_SENT', 'READY'],
  ])('настоящие правила заказа пускают холст %s → %s', (status, next) => {
    for (const deliveryMethod of ['PRODUCTION_MSK', 'PICKUP']) {
      const order = { status, deliveryMethod, productCategory: 'CANVAS' };
      expect(
        fulfillmentError(
          order as unknown as Parameters<typeof fulfillmentError>[0],
          next,
        ),
      ).toBeNull();
    }
  });
});
