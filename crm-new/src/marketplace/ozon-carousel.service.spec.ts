import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from 'src/prisma/prisma.service';
import type { TelegramService } from 'src/telegram/telegram.service';
import type { MarketplaceAccountService } from './marketplace-account.service';
import type { OzonApiClient } from './ozon/ozon-api.client';
import type { OzonProductCatalogService } from './ozon/ozon-product-catalog.service';
import type { CarouselItem } from './ozon/ozon-carousel';
import { OzonCarouselService, moscowDay } from './ozon-carousel.service';

/**
 * Сервис «Карусели»: что уходит в Ozon и что остаётся в базе. Правила
 * решения проверены в ozon/ozon-carousel.spec.ts — здесь только провода.
 */

const settings = {
  id: 'set-1',
  marketplaceAccountId: 'acc-1',
  enabled: true,
  autoApply: false,
  floorPrice: 2490,
  restPrice: 4290,
  targetNet: 400,
  groupCount: 3,
  minEntryBoost: 30,
  variableBasisPoints: 6400,
  fixedCost: 623,
  excludedPrefixes: 'papa,eyes',
  activeGroup: 1,
  activeSince: null as Date | null,
};

const item = (over: Partial<CarouselItem>): CarouselItem => ({
  kind: 'ENTER',
  productId: 101,
  offerId: 'cat-black-M',
  modelKey: 'ozon-1',
  groupNo: 2,
  actionId: 1977747,
  actionTitle: 'Эластичный бустинг',
  price: 3390,
  oldPrice: null,
  minPrice: null,
  boost: 55,
  net: 597,
  reason: '',
  ...over,
});

function make(plan: Record<string, unknown> | null) {
  const prisma = {
    ozonCarouselSettings: {
      findUnique: jest.fn().mockResolvedValue(settings),
      create: jest.fn(),
      update: jest.fn().mockResolvedValue(settings),
    },
    ozonCarouselPlan: {
      findFirst: jest.fn().mockResolvedValue(plan),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn((args: { data: Record<string, unknown> }) =>
        Promise.resolve({ ...plan, ...args.data }),
      ),
    },
  };
  const api = {
    post: jest.fn(
      (_c: unknown, path: string, body: Record<string, unknown>) => {
        if (path === '/v1/product/import/prices') {
          const prices = body.prices as {
            product_id: number;
            offer_id: string;
          }[];
          return Promise.resolve({
            result: prices.map((p) => ({
              product_id: p.product_id,
              offer_id: p.offer_id,
              updated: true,
              errors: [],
            })),
          });
        }
        if (path === '/v1/actions/products/update') {
          return Promise.resolve({
            active_product_ids: [],
            rejected:
              body.action_id === 4550621
                ? [{ product_id: 202, reason: 'цена выше допустимой' }]
                : [],
          });
        }
        return Promise.resolve({});
      },
    ),
    get: jest.fn(),
  };
  const accounts = {
    credentials: jest.fn().mockResolvedValue({ clientId: 'c', apiKey: 'k' }),
  };
  const telegram = { sendToOwner: jest.fn().mockResolvedValue(true) };
  const service = new OzonCarouselService(
    prisma as unknown as PrismaService,
    accounts as unknown as MarketplaceAccountService,
    api as unknown as OzonApiClient,
    {} as unknown as OzonProductCatalogService,
    telegram as unknown as TelegramService,
  );
  return { service, prisma, api, accounts };
}

const freshPlan = (
  items: CarouselItem[],
  over: Record<string, unknown> = {},
) => ({
  id: '11111111-1111-1111-1111-111111111111',
  settingsId: 'set-1',
  createdAt: new Date(),
  day: moscowDay(),
  status: 'PROPOSED',
  activeGroup: 2,
  summary: {},
  items,
  snapshot: [],
  appliedAt: null,
  appliedBy: null,
  result: null,
  ...over,
});

it('московский день: 22:30 UTC — уже завтра', () => {
  expect(moscowDay(new Date('2026-12-07T22:30:00Z'))).toBe('2026-12-08');
  expect(moscowDay(new Date('2026-12-07T20:30:00Z'))).toBe('2026-12-07');
});

it('применение: сначала цены, потом снятие и постановка; минимальная цена и автодобавление уходят', async () => {
  const items = [
    item({
      kind: 'PRICE_RULES',
      productId: 101,
      actionId: 0,
      actionTitle: null,
      price: 4290,
      oldPrice: 5150,
      minPrice: 2490,
    }),
    item({ kind: 'EXIT', productId: 303, offerId: 'dog-M', price: 4290 }),
    item({ kind: 'ENTER', productId: 101, price: 3390 }),
  ];
  const { service, api } = make(freshPlan(items));

  const view = await service.apply('acc-1', freshPlan(items).id, 'tigran');

  const paths = api.post.mock.calls.map((c) => c[1]);
  expect(paths).toEqual([
    '/v1/product/import/prices',
    '/v1/actions/products/update',
  ]);
  const prices = (api.post.mock.calls[0][2] as { prices: unknown[] }).prices;
  expect(prices).toEqual([
    {
      product_id: 101,
      offer_id: 'cat-black-M',
      price: '4290',
      old_price: '5150',
      min_price: '2490',
      currency_code: 'RUB',
      auto_add_to_ozon_actions_list_enabled: 'DISABLED',
      min_price_for_auto_actions_enabled: true,
    },
  ]);
  // Снятие и постановка — одним вызовом на акцию, снятие первым.
  const update = api.post.mock.calls[1][2] as {
    action_id: number;
    products: { product_id: number; action_price: { amount: string } }[];
  };
  expect(update.action_id).toBe(1977747);
  expect(
    update.products.map((p) => [p.product_id, p.action_price.amount]),
  ).toEqual([
    [303, '4290'],
    [101, '3390'],
  ]);
  expect(view.status).toBe('APPLIED');
  expect(view.result).toEqual({ accepted: 3, rejected: [], errors: [] });
});

it('Ozon отказал по одному товару — PARTIAL с причиной и артикулом', async () => {
  const items = [
    item({
      kind: 'PROMO',
      productId: 202,
      offerId: 'mem-1-L',
      actionId: 4550621,
      price: 4076,
    }),
    item({
      kind: 'PROMO',
      productId: 204,
      offerId: 'mem-1-M',
      actionId: 4550621,
      price: 4076,
    }),
  ];
  const { service } = make(freshPlan(items));

  const view = await service.apply('acc-1', freshPlan(items).id, 'tigran');

  expect(view.status).toBe('PARTIAL');
  expect(view.result).toEqual({
    accepted: 1,
    rejected: [
      { offerId: 'mem-1-L', kind: 'PROMO', reason: 'цена выше допустимой' },
    ],
    errors: [],
  });
});

it('смена группы запоминается только после применения', async () => {
  const items = [item({ kind: 'ENTER' })];
  const { service, prisma } = make(freshPlan(items, { activeGroup: 2 }));

  await service.apply('acc-1', freshPlan(items).id, 'tigran');

  expect(prisma.ozonCarouselSettings.update).toHaveBeenCalledWith({
    where: { id: 'set-1' },
    data: { activeGroup: 2, activeSince: expect.any(Date) as Date },
  });
});

it('Ozon упал целиком — FAILED, группа не меняется', async () => {
  const items = [item({ kind: 'ENTER' })];
  const { service, prisma, api } = make(freshPlan(items, { activeGroup: 2 }));
  api.post.mockRejectedValue(new Error('Ozon 500'));

  const view = await service.apply('acc-1', freshPlan(items).id, 'tigran');

  expect(view.status).toBe('FAILED');
  expect(prisma.ozonCarouselSettings.update).not.toHaveBeenCalled();
});

it('вчерашний план не применяется: пороги Ozon уже другие', async () => {
  const old = freshPlan([item({})], {
    createdAt: new Date(Date.now() - 21 * 60 * 60 * 1000),
  });
  const { service, api } = make(old);

  await expect(service.apply('acc-1', old.id, 'tigran')).rejects.toBeInstanceOf(
    BadRequestException,
  );
  expect(api.post).not.toHaveBeenCalled();
});

it('второй клик по «Применить» ничего не отправляет', async () => {
  const plan = freshPlan([item({})]);
  const { service, prisma, api } = make(plan);
  prisma.ozonCarouselPlan.updateMany.mockResolvedValue({ count: 0 });

  await expect(
    service.apply('acc-1', plan.id, 'tigran'),
  ).rejects.toBeInstanceOf(BadRequestException);
  expect(api.post).not.toHaveBeenCalled();
});

it('применённый план повторно не применяется', async () => {
  const plan = freshPlan([item({})], { status: 'APPLIED' });
  const { service, api } = make(plan);

  await expect(
    service.apply('acc-1', plan.id, 'tigran'),
  ).rejects.toBeInstanceOf(BadRequestException);
  expect(api.post).not.toHaveBeenCalled();
});

it('пол выше цены отдыха — отказ словами', async () => {
  const { service } = make(null);

  await expect(
    service.updateSettings('acc-1', { floorPrice: 5000 }),
  ).rejects.toBeInstanceOf(BadRequestException);
});
