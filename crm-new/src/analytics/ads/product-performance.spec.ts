import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from 'src/prisma/prisma.service';
import { customPeriod } from '../metrics/analytics-period';
import {
  compareWindows,
  computeProductPerformance,
  productOfSpend,
  type ProductLeadInput,
  type ProductSpendInput,
} from './product-performance';
import { ProductPerformanceService } from './product-performance.service';

const spend = (p: Partial<ProductSpendInput>): ProductSpendInput => ({
  date: '2026-12-16',
  campaignName: 'ЕПК - Поиск - Печать фото',
  adGroupName: 'Фотки',
  spend: 100,
  clicks: 5,
  ...p,
});
const lead = (p: Partial<ProductLeadInput>): ProductLeadInput => ({
  date: '2026-12-16',
  status: 'NEW',
  productCategory: 'PHOTO',
  clientPaidAt: null,
  margin: 500,
  ...p,
});

describe('productOfSpend', () => {
  it('reads the product from the group first, then from the campaign', () => {
    expect(productOfSpend('ЕПК - Поиск - Печать фото', 'Фото 10×15')).toBe(
      'PHOTO',
    );
    // До 30.11 все товары были группами одной фотокампании.
    expect(productOfSpend('ЕПК - Поиск - Печать фото', 'Холсты')).toBe(
      'CANVAS',
    );
    expect(productOfSpend('ЕПК - Поиск - Печать фото', 'футболки')).toBe(
      'TSHIRT',
    );
    expect(productOfSpend('ЕПК - Поиск - Холсты', 'Портрет')).toBe('CANVAS');
    expect(productOfSpend('', '')).toBe('PHOTO');
  });
});

describe('compareWindows', () => {
  it('takes a week before and up to a week of full days after, without the change day', () => {
    expect(compareWindows('2026-12-17', '2026-12-21')).toEqual({
      changeDate: '2026-12-17',
      before: { from: '2026-12-10', to: '2026-12-16' },
      after: { from: '2026-12-18', to: '2026-12-20' },
      afterIsToday: false,
    });
    expect(compareWindows('2026-12-01', '2026-12-21').after).toEqual({
      from: '2026-12-02',
      to: '2026-12-08',
    });
  });

  it('falls back to the unfinished today only when there is no full day yet', () => {
    expect(compareWindows('2026-12-17', '2026-12-18')).toMatchObject({
      after: { from: '2026-12-18', to: '2026-12-18' },
      afterIsToday: true,
    });
    expect(compareWindows('2026-12-18', '2026-12-18')).toMatchObject({
      after: null,
      afterIsToday: false,
    });
  });
});

describe('computeProductPerformance', () => {
  const period = { from: '2026-12-15', to: '2026-12-18' };
  const compare = compareWindows('2026-12-17', '2026-12-18');

  it('splits money by product, adds VAT and separates paid from expected', () => {
    const r = computeProductPerformance({
      period,
      compare,
      spend: [
        spend({ spend: 1000, clicks: 20 }),
        spend({ adGroupName: 'Холсты', spend: 500, clicks: 10 }),
        // вне периода: видно только в окне «до»
        spend({ date: '2026-12-10', spend: 700, clicks: 14 }),
      ],
      leads: [
        lead({ status: 'SENT', margin: 900 }),
        lead({ margin: 600 }),
        lead({ status: 'CANCELLED', margin: 400 }),
        // холст «Отправлен» — передан производителю, денег ещё нет
        lead({ productCategory: 'CANVAS', status: 'SENT', margin: 300 }),
        lead({ productCategory: 'CANVAS', margin: null }),
        lead({ date: '2026-12-10', margin: 9999 }),
      ],
      deleted: [
        { date: '2026-12-16', productCategory: 'PHOTO' },
        { date: '2026-12-01', productCategory: 'PHOTO' },
      ],
    });
    expect(r.products.map((p) => p.key)).toEqual(['PHOTO', 'CANVAS', 'TSHIRT']);
    const [photo, canvas, tshirt] = r.products;
    expect(photo.totals).toEqual({
      spend: 1220,
      clicks: 20,
      costPerClick: 61,
      leads: 3,
      deletedLeads: 1,
      costPerLead: 407,
      paidOrders: 1,
      waitingOrders: 1,
      profitPaid: 900,
      profitWaiting: 600,
      resultNow: -320,
      resultIfAllPaid: 280,
      withoutCogs: 0,
    });
    expect(canvas.totals).toMatchObject({
      spend: 610,
      paidOrders: 0,
      waitingOrders: 2,
      profitPaid: 0,
      profitWaiting: 300,
      resultNow: -610,
      resultIfAllPaid: -310,
      withoutCogs: 1,
    });
    expect(tshirt.totals).toMatchObject({
      spend: 0,
      leads: 0,
      costPerClick: null,
      costPerLead: null,
      resultNow: 0,
    });
    expect(r.totals).toMatchObject({
      spend: 1830,
      clicks: 30,
      leads: 5,
      deletedLeads: 1,
      resultNow: -930,
      resultIfAllPaid: -30,
    });
  });

  it('gives a row for every day, empty ones included', () => {
    const r = computeProductPerformance({
      period,
      compare,
      spend: [spend({}), spend({ adGroupName: 'Фото А4', clicks: 2 })],
      leads: [lead({})],
      deleted: [],
    });
    expect(r.products[0].days).toEqual([
      { date: '2026-12-15', clicks: 0, leads: 0, spend: 0 },
      { date: '2026-12-16', clicks: 7, leads: 1, spend: 244 },
      { date: '2026-12-17', clicks: 0, leads: 0, spend: 0 },
      { date: '2026-12-18', clicks: 0, leads: 0, spend: 0 },
    ]);
  });

  it('does not call clicks free while their spend is zero', () => {
    const r = computeProductPerformance({
      period,
      compare,
      spend: [
        spend({ date: '2026-12-16', spend: 0, clicks: 12 }),
        spend({ date: '2026-12-18', spend: 0, clicks: 19 }),
      ],
      leads: [lead({})],
      deleted: [],
    });
    expect(r.products[0].totals.costPerClick).toBeNull();
    expect(r.products[0].totals.costPerLead).toBeNull();
    expect(r.products[0].after?.costPerClick).toBeNull();
  });

  it('compares pace per day and never counts the change day', () => {
    const r = computeProductPerformance({
      period,
      compare,
      spend: [
        spend({ date: '2026-12-10', spend: 700, clicks: 14 }),
        spend({ date: '2026-12-17', spend: 9000, clicks: 900 }),
        spend({ date: '2026-12-18', spend: 100, clicks: 10 }),
      ],
      leads: [
        lead({ date: '2026-12-11' }),
        lead({ date: '2026-12-17' }),
        lead({ date: '2026-12-18' }),
        lead({ date: '2026-12-18' }),
      ],
      deleted: [],
    });
    expect(r.products[0].before).toEqual({
      clicksPerDay: 2,
      leadsPerDay: 0.1,
      spendPerDay: 122,
      costPerClick: 61,
      leads: 1,
    });
    expect(r.products[0].after).toEqual({
      clicksPerDay: 10,
      leadsPerDay: 2,
      spendPerDay: 122,
      costPerClick: 12,
      leads: 2,
    });
  });
});

describe('ProductPerformanceService', () => {
  const now = () => new Date('2026-12-18T12:00:00.000Z');
  const order = (p: Record<string, unknown>) => ({
    status: 'NEW',
    yclid: '1',
    yandexClientId: null,
    utmSource: null,
    utmMedium: null,
    utmCampaign: null,
    utmContent: null,
    utmTerm: null,
    sourceOrder: 'WEBSITE',
    sentAt: null,
    completedAt: null,
    statusChangedAt: null,
    createdAt: new Date('2026-12-16T10:00:00.000Z'),
    clientPaidAt: null,
    totalOrder: 1520,
    deliveryCost: 700,
    deliveryMethod: 'PRODUCTION_MSK',
    ozonShipment: null,
    productCategory: 'CANVAS',
    items: [],
    tshirtItems: [],
    canvasItems: [{ contractorCostPosition: 504 }],
    accruals: [],
    ...p,
  });
  const make = (change: { name: string; startedAt: Date } | null) => {
    const prisma = {
      adSpendDetail: {
        groupBy: jest.fn().mockResolvedValue([
          {
            date: new Date('2026-12-16T00:00:00.000Z'),
            campaignName: 'ЕПК - Поиск - Холсты',
            adGroupName: 'Холст в подарок',
            _sum: { spend: '100.0000', clicks: 3 },
          },
        ]),
        findFirst: jest
          .fn()
          .mockResolvedValue({ date: new Date('2026-12-18T00:00:00.000Z') }),
      },
      orderPhoto: {
        findMany: jest.fn().mockResolvedValue([
          order({}),
          // 00:30 по Москве 17-го: по UTC ещё 16-е
          order({ createdAt: new Date('2026-12-16T21:30:00.000Z') }),
          order({ yclid: null }),
        ]),
      },
      orderDeletion: {
        findMany: jest.fn().mockResolvedValue([
          {
            orderCreatedAt: new Date('2026-12-16T10:00:00.000Z'),
            productCategory: 'CANVAS',
            snapshot: { order: { yclid: '2' } },
          },
          {
            orderCreatedAt: new Date('2026-12-16T10:00:00.000Z'),
            productCategory: 'CANVAS',
            snapshot: { order: { yclid: null, utmSource: 'avito' } },
          },
          {
            orderCreatedAt: new Date('2026-12-16T10:00:00.000Z'),
            productCategory: 'CANVAS',
            snapshot: null,
          },
        ]),
      },
      partnerSettings: { findUnique: jest.fn().mockResolvedValue(null) },
      metrikaSyncRun: {
        findFirst: jest.fn().mockResolvedValue({ finishedAt: now() }),
      },
      analyticsChange: { findFirst: jest.fn().mockResolvedValue(change) },
    };
    return {
      prisma,
      service: new ProductPerformanceService(
        prisma as unknown as PrismaService,
        now,
      ),
    };
  };
  const period = customPeriod('2026-12-15', '2026-12-18');

  it('counts only ad leads, by Moscow day, with P&L profit', async () => {
    const { service } = make(null);
    const r = await service.get(period, '2026-12-17');
    const canvas = r.products[1];
    expect(canvas.totals).toMatchObject({
      spend: 122,
      leads: 2,
      deletedLeads: 1,
      waitingOrders: 2,
      profitWaiting: 632,
      resultIfAllPaid: 510,
    });
    expect(canvas.days.map((d) => d.leads)).toEqual([0, 1, 1, 0]);
    expect(r.today).toBe('2026-12-18');
    expect(r.spendLastDate).toBe('2026-12-18');
  });

  it('takes the change day from the registry, by Moscow date', async () => {
    const { service } = make({
      name: 'Правки рекламы',
      startedAt: new Date('2026-12-16T21:30:00.000Z'),
    });
    const r = await service.get(period);
    expect(r.compare).toMatchObject({
      changeDate: '2026-12-17',
      changeName: 'Правки рекламы',
    });
  });

  it('falls back to a week ago and refuses a future or broken date', async () => {
    const { service } = make(null);
    expect((await service.get(period)).compare.changeDate).toBe('2026-12-11');
    for (const bad of ['2026-12-19', '17.12.2026', '2026-02-31']) {
      await expect(service.get(period, bad)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
  });
});
