import type { PartnerPayout } from 'src/partner/settlement-positions';
import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { EnumProductCategory, EnumStatus } from 'src/generated/prisma/enums';
import {
  costSettingsFrom,
  orderCostOfGoods,
  type CostSettings,
} from './order-cogs';
import { originOf, type OrderOrigin } from '../order-photo/order-origin';
import {
  EXCLUDE_MARKETPLACE_TSHIRT,
  ONLY_MARKETPLACE_TSHIRT,
} from '../order-photo/marketplace-tshirt';
import {
  DIRECT_AD_SOURCE,
  DIRECT_ADS_BONUS_CATEGORY,
  DIRECT_ADS_CATEGORY,
  directAdDays,
  directAdHistoryStart,
  directAdMoment,
} from './direct-ad-cost';

export type { CostSettings } from './order-cogs';

const MONTH_LABELS = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

/**
 * Единый принцип учёта (согласован с владельцем 15.08.2026).
 *
 * Отчёт отвечает на один вопрос: сколько владелец заработал. Раньше он
 * отвечал на другой — какой был оборот, и цифры расходились в разы: холсты
 * на 6 828 ₽ оборота приносили 1 276 ₽, а в таблице стояли первые.
 *
 *  - Выручка признаётся ПО ОПЛАТЕ КЛИЕНТОМ: деньги пришли — заказ в отчёте.
 *    Совпадает с выпиской по счёту и с чеками «Моего налога». Для старых
 *    заказов без даты оплаты — откат на дату отправки, затем на создание.
 *  - Зарплата берётся НАЧИСЛЕННАЯ и ложится в месяц заказа, а не в месяц
 *    выплаты. Иначе месяц без выплат выглядит сверхприбыльным: так август
 *    показывал маржу 77% при непогашенном долге сотрудникам 12 555 ₽.
 *  - Себестоимость считается по заказу, а не по закупкам: бумага по формату
 *    (photo-material.ts), футболки — вознаграждение партнёру, холсты — цена
 *    подрядчика. Поэтому закупки материалов больше НЕ вычитаются повторно:
 *    коробка бумаги — это запас, расходом она становится при печати.
 *  - Доставка НЕ транзит. Клиенту называют 300 ₽, перевозчику платят 99 ₽
 *    (Озон 140 ₽) — разница тоже заработок.
 *
 * Чистая прибыль = выручка за товар − себестоимость − зарплата начисленная
 *                  − операционные расходы + заработок на доставке.
 * Эта же методика применяется и к месячному, и к недельному отчёту.
 */

/** Сырые накопленные суммы за период (до вычисления производных метрик). */
export interface PnlRaw {
  orderCount: number;
  photoCount: number;
  tshirtCount: number;
  canvasCount: number;
  totalRevenue: number; // оборот (сумма заказов, брутто)
  photoRevenue: number;
  tshirtRevenue: number;
  canvasRevenue: number;
  deliveryCost: number; // транзитная доставка
  materialsPhoto: number; // себестоимость — фотоматериалы
  materialsTshirt: number; // себестоимость — футболки/печать
  canvasContractorCost: number; // себестоимость — подрядчик по холстам
  deliverySupplies: number; // операц. — упаковка/доставка
  equipment: number; // операц. — оборудование
  marketing: number; // операц. — реклама, внесённая руками (Авито и прочее)
  directAds: number; // операц. — Яндекс Директ с НДС, сам из AdSpend, за вычетом бонуса
  directAdsBonus: number; // справочно — реклама Директа, оплаченная бонусом Яндекса (в прибыль НЕ идёт)
  partnerShare: number; // операц. — доля Гриши (партнёр)
  partnerReward: number; // операц. — вознаграждение партнёру за футболки
  canvasContractorPaid: number; // справочно — выплачено подрядчику по холстам (в прибыль НЕ идёт: себестоимость уже из заказов)
  other: number; // операц. — прочее
  salaryPaid: number; // зарплата выплаченная (справочно, в прибыль не идёт)

  // --- Себестоимость, посчитанная по самим заказам ---
  photoMaterialKopecks: number; // бумага, в копейках: лист стоит 1,6 ₽
  photoMaterialRounded: number; // сумма себестоимости заказов, округлённых по единому правилу orderCostOfGoods
  tshirtContractorCost: number; // вознаграждение партнёру по футболкам
  salaryAccrued: number; // зарплата начисленная — она и вычитается
  deliveryPaid: number; // сколько отдали перевозчику

  // --- Заработок по категориям ---
  photoProfit: number;
  tshirtProfit: number;
  canvasProfit: number;
}

export type OrderRow = {
  /** Происхождение заказа (этап 17). Нужен только раскладке по каналам. */
  sourceOrder?: string | null;
  sentAt: Date | null;
  createdAt: Date;
  clientPaidAt: Date | null;
  completedAt: Date | null;
  statusChangedAt: Date | null;
  totalOrder: number | null;
  deliveryCost: number | null;
  deliveryMethod: string;
  /** Отправление Ozon: фактическая или оценочная стоимость. */
  ozonShipment?: {
    actualCost: number | null;
    estimatedCost: number | null;
    estimatedInsurance: number | null;
    status?: string;
  } | null;
  productCategory: string;
  items: {
    formatPaper: string;
    quantity: number;
    pricePosition: number;
    printOnClientItem: boolean;
    thermalCost: number;
    partnerPayout?: PartnerPayout | null;
    partnerRateBasisPoints?: number | null;
  }[];
  tshirtItems: {
    pricePosition: number;
    quantity: number;
    designCost: number;
    thermalCost: number;
    blankCost: number;
    clientItem: boolean;
  }[];
  canvasItems: { contractorCostPosition: number }[];
  accruals: { salaryAmount: number }[];
};

/**
 * Сколько платим перевозчику. Самовывоз и отгрузки маркетплейсам сюда не
 * попадают: там доставка либо не наша, либо её нет.
 */
function deliveryPaidFor(method: string, s: CostSettings): number {
  if (method === 'YANDEX_PVZ') return s.deliveryCostYandexPvz;
  if (method === 'OZON_PVZ') return s.deliveryCostOzonPvz;
  // Своя доставка производства холстов по Москве: платим 700, клиенту
  // называем 800 — разница остаётся у нас и должна попасть в отчёт.
  if (method === 'PRODUCTION_MSK') return s.canvasDeliveryCost;
  return 0;
}
/** Стоимость отправления Ozon: факт, иначе оценка (доставка + страховка). */
export function ozonShipmentCost(
  sh:
    | {
        actualCost: number | null;
        estimatedCost: number | null;
        estimatedInsurance: number | null;
        status?: string;
      }
    | null
    | undefined,
): number | null {
  if (!sh) return null;
  // Отменённое до сдачи отправление денег не стоило.
  if (sh.status === 'CANCELLED') return null;
  if (sh.actualCost !== null) return sh.actualCost;
  if (sh.estimatedCost === null && sh.estimatedInsurance === null) return null;
  return (sh.estimatedCost ?? 0) + (sh.estimatedInsurance ?? 0);
}

export type ExpenseRow = { createdAt: Date; amount: number; category: string };
type SalaryRow = { createdAt: Date; amount: number };

/**
 * Признан ли заказ выручкой: он ОТДАН КЛИЕНТУ или ОПЛАЧЕН.
 *
 * Раньше отчёт считал заказ, только пока он прямо сейчас в SENT или PAID. Но
 * SENT у футболок и холстов — это «передали производителю» (партнёру/подрядчику),
 * а не отгрузка клиенту. После этого заказ уходит в «В работе»/«Готов»/«Отгрузка
 * создана» — уже не SENT и ещё не PAID — и ПРОПАДАЛ из отчёта до отметки
 * «Оплачен». У фото SENT, наоборот, означает отгрузку клиенту, поэтому там
 * SENT выручкой является.
 *
 * Момент признания — по решению владельца: заказ отдан клиенту (отгрузка
 * создана / выполнен / завершён / у фото — отправлен) ИЛИ оплачен.
 */
export function isRevenueRealized(status: string, category: string): boolean {
  if (
    status === EnumStatus.PAID ||
    status === EnumStatus.COMPLETED ||
    status === EnumStatus.DONE ||
    status === EnumStatus.SHIPMENT_CREATED
  ) {
    return true;
  }
  return status === EnumStatus.SENT && category === EnumProductCategory.PHOTO;
}

/**
 * Дата, по которой заказ попадает в отчёт: оплата клиента, иначе момент, когда
 * заказ отдали клиенту (завершён/отгружен), иначе отправка, иначе создание.
 * Порядок ДОЛЖЕН совпадать с periodWhere в fetchPeriod, иначе SQL-фильтр
 * периода и раскладка по месяцам разъедутся.
 */
export type RecognitionDateSource = Pick<
  OrderRow,
  'clientPaidAt' | 'completedAt' | 'statusChangedAt' | 'sentAt' | 'createdAt'
>;

export function recognitionDate(o: RecognitionDateSource): Date {
  return (
    o.clientPaidAt ??
    o.completedAt ??
    o.statusChangedAt ??
    o.sentAt ??
    o.createdAt
  );
}

export function emptyBucket(): PnlRaw {
  return {
    orderCount: 0,
    photoCount: 0,
    tshirtCount: 0,
    canvasCount: 0,
    totalRevenue: 0,
    photoRevenue: 0,
    tshirtRevenue: 0,
    canvasRevenue: 0,
    deliveryCost: 0,
    materialsPhoto: 0,
    materialsTshirt: 0,
    canvasContractorCost: 0,
    deliverySupplies: 0,
    equipment: 0,
    marketing: 0,
    directAds: 0,
    directAdsBonus: 0,
    partnerShare: 0,
    partnerReward: 0,
    canvasContractorPaid: 0,
    other: 0,
    salaryPaid: 0,
    photoMaterialKopecks: 0,
    photoMaterialRounded: 0,
    tshirtContractorCost: 0,
    salaryAccrued: 0,
    deliveryPaid: 0,
    photoProfit: 0,
    tshirtProfit: 0,
    canvasProfit: 0,
  };
}

export function addOrder(b: PnlRaw, order: OrderRow, s: CostSettings): void {
  const total = order.totalOrder ?? 0;
  const deliveryCharged = order.deliveryCost ?? 0;
  // Платим перевозчику только если доставка была: у самовывоза списывать не с чего.
  // Отправление Ozon знает свою настоящую цену — она важнее усреднённой
  // из настроек: по ней видно, сколько заработали на доставке.
  const deliveryPaid =
    ozonShipmentCost(order.ozonShipment) ??
    deliveryPaidFor(order.deliveryMethod, s);
  const salary = order.accruals.reduce((sum, a) => sum + a.salaryAmount, 0);
  // Выручка за товар — без доставки: на ней зарабатывают отдельной строкой.
  const goodsRevenue = total - deliveryCharged;

  b.orderCount += 1;
  b.totalRevenue += total;
  b.deliveryCost += deliveryCharged;
  b.deliveryPaid += deliveryPaid;
  b.salaryAccrued += salary;

  const deliveryProfit = deliveryCharged - deliveryPaid;

  // Себестоимость по заказу — одна функция на отчёт и на Метрику (order-cogs.ts).
  const cogs = orderCostOfGoods(order, s);

  if (order.productCategory === 'PHOTO') {
    b.photoCount += 1;
    b.photoRevenue += total;
    b.photoMaterialKopecks += cogs.photoMaterialKopecks;
    b.photoMaterialRounded += cogs.rub;
    b.photoProfit += goodsRevenue - cogs.rub - salary + deliveryProfit;
  } else if (order.productCategory === 'TSHIRT') {
    b.tshirtCount += 1;
    b.tshirtRevenue += total;
    b.tshirtContractorCost += cogs.tshirtContractorCost;
    b.tshirtProfit += goodsRevenue - cogs.rub - salary + deliveryProfit;
  } else if (order.productCategory === 'CANVAS') {
    b.canvasCount += 1;
    b.canvasRevenue += total;
    b.canvasContractorCost += cogs.canvasContractorCost;
    b.canvasProfit += goodsRevenue - cogs.rub - salary + deliveryProfit;
  }
}

/*
 * Закупки материалов и авто-расходы подрядчиков копятся отдельно и в прибыль
 * НЕ идут: себестоимость уже посчитана по самим заказам. Иначе одна коробка
 * бумаги вычлась бы дважды — при покупке и при печати, — а вознаграждение
 * партнёру и подрядчик по холстам вообще трижды. Суммы сохраняются, чтобы
 * было видно движение денег и можно было сверить формулу с фактом закупок.
 */
export function addExpense(b: PnlRaw, e: ExpenseRow): void {
  switch (e.category) {
    case 'MATERIALS_PHOTO':
      b.materialsPhoto += e.amount;
      break;
    case 'MATERIALS_TSHIRT':
      b.materialsTshirt += e.amount;
      break;
    case 'DELIVERY_SUPPLIES':
      b.deliverySupplies += e.amount;
      break;
    case 'EQUIPMENT':
      b.equipment += e.amount;
      break;
    case 'MARKETING':
      b.marketing += e.amount;
      break;
    case DIRECT_ADS_CATEGORY:
      b.directAds += e.amount;
      break;
    case DIRECT_ADS_BONUS_CATEGORY:
      b.directAdsBonus += e.amount;
      break;
    case 'PARTNER_SHARE':
      b.partnerShare += e.amount;
      break;
    case 'PARTNER_REWARD':
      b.partnerReward += e.amount;
      break;
    case 'CANVAS_CONTRACTOR':
      // Себестоимость холстов уже посчитана из самих заказов
      // (canvasContractorCost в addOrder). Этот авто-расход — та же сумма,
      // и прибавлять её к себестоимости значит вычесть подрядчика дважды:
      // из-за этого прибыль по холстам занижалась. Держим отдельно как
      // «сколько выплачено», в прибыль не пускаем — ровно как partnerReward
      // для футболок.
      b.canvasContractorPaid += e.amount;
      break;
    default:
      b.other += e.amount;
      break;
  }
}

function sumBuckets(buckets: PnlRaw[]): PnlRaw {
  return buckets.reduce((acc, b) => {
    (Object.keys(acc) as (keyof PnlRaw)[]).forEach((k) => {
      acc[k] += b[k];
    });
    return acc;
  }, emptyBucket());
}

/**
 * Весь P&L периода одним числом каждого показателя — без раскладки по месяцам
 * и неделям. Те же addOrder/addExpense/finalize, что у отчётов; отсюда же
 * берёт финансы аналитика (этап 08): второй формулы прибыли не существует.
 */
export function buildPnl(
  orders: OrderRow[],
  expenses: ExpenseRow[],
  salaryPayments: { amount: number }[],
  settings: CostSettings,
): PnlReport {
  const b = emptyBucket();
  for (const o of orders) addOrder(b, o, settings);
  for (const e of expenses) addExpense(b, e);
  for (const p of salaryPayments) b.salaryPaid += p.amount;
  return finalize(b);
}

export type PnlReport = ReturnType<typeof finalize>;

/** Добавляет производные метрики (чистая выручка, прибыль, маржа, средний чек). */
export function finalize(b: PnlRaw) {
  // Выручка за товар: доставка вынесена, на ней зарабатываем отдельно.
  const netRevenue = b.totalRevenue - b.deliveryCost;
  // Себестоимость — по заказам, а не по закупкам (см. addExpense).
  // The same per-order amount is used in category profit, daily charts,
  // channel totals and Metrica. Rounding each arbitrary bucket separately
  // made those totals disagree.
  const photoMaterialCost = b.photoMaterialRounded;
  const cogs =
    photoMaterialCost + b.tshirtContractorCost + b.canvasContractorCost;
  const grossProfit = netRevenue - cogs;
  const deliveryProfit = b.deliveryCost - b.deliveryPaid;
  // Реклама, оборудование, упаковка — расходы бизнеса, не заказа. Закупки
  // материалов и авто-расходы подрядчиков сюда не входят: уже в cogs.
  // Директ — с НДС и без той части, что оплатил бонус (direct-ad-cost.ts).
  const operatingExpenses =
    b.deliverySupplies +
    b.equipment +
    b.marketing +
    b.directAds +
    b.partnerShare +
    b.other;
  const totalExpenses = cogs + operatingExpenses;
  const netProfit =
    grossProfit - operatingExpenses - b.salaryAccrued + deliveryProfit;
  const margin =
    b.totalRevenue > 0
      ? Math.round((netProfit / b.totalRevenue) * 1000) / 10
      : 0;
  const avgCheck =
    b.orderCount > 0 ? Math.round(b.totalRevenue / b.orderCount) : 0;
  return {
    ...b,
    netRevenue,
    cogs,
    photoMaterialCost,
    deliveryProfit,
    operatingExpenses,
    totalExpenses,
    grossProfit,
    netProfit,
    margin,
    avgCheck,
  };
}

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Настройки себестоимости; строки нет — берём значения по умолчанию. */
  async costSettings(): Promise<CostSettings> {
    const s = await this.prisma.partnerSettings.findUnique({
      where: { id: 'default' },
    });
    return costSettingsFrom(s);
  }

  /**
   * Тянет заказы периода, расходы и зарплаты.
   *
   * Период определяется датой признания выручки — оплатой клиента. Заказы
   * без даты оплаты (старые, до появления поля) отбираются по отправке, а
   * совсем древние — по созданию: потерять их в отчёте хуже, чем показать
   * с приблизительной датой.
   */
  private async fetchPeriod(start: Date, endExclusive: Date) {
    const inPeriod = { gte: start, lt: endExclusive };
    // Порядок дат ДОЛЖЕН совпадать с recognitionDate: первое непустое — дата
    // признания. Иначе SQL-фильтр периода и раскладка по месяцам разъедутся.
    const periodWhere = [
      { clientPaidAt: inPeriod },
      { clientPaidAt: null, completedAt: inPeriod },
      { clientPaidAt: null, completedAt: null, statusChangedAt: inPeriod },
      {
        clientPaidAt: null,
        completedAt: null,
        statusChangedAt: null,
        sentAt: inPeriod,
      },
      {
        clientPaidAt: null,
        completedAt: null,
        statusChangedAt: null,
        sentAt: null,
        createdAt: inPeriod,
      },
    ];
    const [orders, expenses, salaryPayments, directAds] = await Promise.all([
      this.prisma.orderPhoto.findMany({
        // Выручка = заказ отдан клиенту ИЛИ оплачен (см. isRevenueRealized).
        // Раньше учитывался только текущий статус SENT|PAID, из-за чего заказы
        // футболок/холстов пропадали между передачей производителю и оплатой.
        where: {
          AND: [
            {
              OR: [
                { status: EnumStatus.PAID },
                { status: EnumStatus.COMPLETED },
                { status: EnumStatus.DONE },
                { status: EnumStatus.SHIPMENT_CREATED },
                // SENT — отгрузка клиенту только у фото; у футболок/холстов это
                // передача производителю и выручкой ещё не является.
                {
                  status: EnumStatus.SENT,
                  productCategory: EnumProductCategory.PHOTO,
                },
              ],
            },
            { OR: periodWhere },
            // Футболки с маркетплейса — отдельный проект: деньги считает
            // площадка, и в P&L владельца они не входят (marketplace-tshirt.ts).
            EXCLUDE_MARKETPLACE_TSHIRT,
          ],
        },
        select: {
          sourceOrder: true,
          sentAt: true,
          completedAt: true,
          statusChangedAt: true,
          createdAt: true,
          clientPaidAt: true,
          totalOrder: true,
          deliveryCost: true,
          deliveryMethod: true,
          ozonShipment: {
            select: {
              actualCost: true,
              estimatedCost: true,
              estimatedInsurance: true,
              status: true,
            },
          },
          productCategory: true,
          // Позиции нужны для себестоимости: бумага по формату, партнёр по
          // футболкам, подрядчик по холстам. Без них считать нечем.
          items: {
            select: {
              formatPaper: true,
              quantity: true,
              // Печать на изделии заказчика — тоже работа партнёра, и её
              // вознаграждение входит в себестоимость футболочного заказа.
              pricePosition: true,
              printOnClientItem: true,
              thermalCost: true,
              // Режим и ставка — иначе печать термотрансферов выпадает из
              // расчёта, и отчёт покажет прибыль без выплаты исполнителю.
              partnerPayout: true,
              partnerRateBasisPoints: true,
            },
          },
          tshirtItems: {
            select: {
              pricePosition: true,
              quantity: true,
              designCost: true,
              thermalCost: true,
              blankCost: true,
              clientItem: true,
            },
          },
          canvasItems: { select: { contractorCostPosition: true } },
          // Зарплата по начислению — она и вычитается из прибыли.
          accruals: {
            where: { status: { not: 'REVERSED' } },
            select: { salaryAmount: true },
          },
        },
      }),
      this.prisma.expenseOrder.findMany({
        where: {
          createdAt: { gte: start, lt: endExclusive },
          // Расход, привязанный к футболке с площадки (вознаграждение
          // партнёру по старым заказам), уходит вместе с самим заказом.
          OR: [
            { orderId: null },
            { order: { is: EXCLUDE_MARKETPLACE_TSHIRT } },
          ],
        },
        select: { createdAt: true, amount: true, category: true },
      }),
      this.prisma.salaryPayment.findMany({
        where: { createdAt: { gte: start, lt: endExclusive } },
        select: { createdAt: true, amount: true },
      }),
      this.directAdExpenses(start, endExclusive),
    ]);
    return {
      orders: orders as OrderRow[],
      expenses: [...(expenses as ExpenseRow[]), ...directAds],
      salaryPayments: salaryPayments as SalaryRow[],
    };
  }

  /**
   * Расход Директа периода как расходы P&L: по дню на строку, с НДС; часть,
   * оплаченная бонусом, — отдельной справочной строкой. Расход берётся с
   * начала самого раннего бонуса: иначе не понять, сколько бонуса осталось
   * к началу периода.
   */
  private async directAdExpenses(
    start: Date,
    endExclusive: Date,
  ): Promise<ExpenseRow[]> {
    const historyStart = directAdHistoryStart();
    // День расхода хранится полночью UTC; сутки запаса — на сдвиг Москвы.
    const dayBefore = new Date(start.getTime() - 24 * 60 * 60 * 1000);
    const from =
      historyStart && historyStart < dayBefore ? historyStart : dayBefore;
    const rows = await this.prisma.adSpend.findMany({
      where: {
        source: DIRECT_AD_SOURCE,
        date: { gte: from, lt: endExclusive },
      },
      select: { date: true, campaignId: true, spend: true, vatBasis: true },
    });
    const out: ExpenseRow[] = [];
    for (const d of directAdDays(
      rows.map((r) => ({ ...r, spend: Number(r.spend) })),
    )) {
      const at = directAdMoment(d.day);
      if (at < start || at >= endExclusive) continue;
      if (d.cost > 0) {
        out.push({
          createdAt: at,
          amount: d.cost,
          category: DIRECT_ADS_CATEGORY,
        });
      }
      if (d.bonus > 0) {
        out.push({
          createdAt: at,
          amount: d.bonus,
          category: DIRECT_ADS_BONUS_CATEGORY,
        });
      }
    }
    return out;
  }

  /**
   * P&L за произвольный полуинтервал [start, endExclusive) — для аналитики
   * (этап 08). Границы — моменты времени; аналитика передаёт полуночи по
   * Москве. Внутри — ровно то, что делает месячный отчёт для одного месяца:
   * те же заказы по дате признания, те же расходы и зарплаты, тот же finalize.
   */
  async pnlForRange(start: Date, endExclusive: Date): Promise<PnlReport> {
    const [{ orders, expenses, salaryPayments }, settings] = await Promise.all([
      this.fetchPeriod(start, endExclusive),
      this.costSettings(),
    ]);
    return buildPnl(orders, expenses, salaryPayments, settings);
  }

  /**
   * P&L за [start, endExclusive), разложенный по ключу `keyOf` (например,
   * по московским дням для графика дашборда). Заказ попадает в корзину по
   * дате признания выручки, расход и выплата — по своей дате; каждая
   * корзина считается тем же buildPnl. Одна выборка на весь период.
   */
  async pnlBuckets(
    start: Date,
    endExclusive: Date,
    keyOf: (at: Date) => string,
  ): Promise<Map<string, PnlReport>> {
    const [{ orders, expenses, salaryPayments }, settings] = await Promise.all([
      this.fetchPeriod(start, endExclusive),
      this.costSettings(),
    ]);
    const byKey = new Map<
      string,
      { orders: OrderRow[]; expenses: ExpenseRow[]; salary: SalaryRow[] }
    >();
    const bucket = (key: string) => {
      let b = byKey.get(key);
      if (!b) {
        b = { orders: [], expenses: [], salary: [] };
        byKey.set(key, b);
      }
      return b;
    };
    for (const o of orders) bucket(keyOf(recognitionDate(o))).orders.push(o);
    for (const e of expenses) bucket(keyOf(e.createdAt)).expenses.push(e);
    for (const s of salaryPayments) bucket(keyOf(s.createdAt)).salary.push(s);
    const out = new Map<string, PnlReport>();
    for (const [key, b] of byKey) {
      out.set(key, buildPnl(b.orders, b.expenses, b.salary, settings));
    }
    return out;
  }

  /**
   * P&L периода в разрезе происхождения заказа (этап 17).
   *
   * Считает тот же `buildPnl`, что и весь остальной финансовый контур: второй
   * формулы прибыли не появляется, заказ попадает в корзину по той же дате
   * признания выручки.
   *
   * Расходы и зарплаты в корзины каналов НЕ раскладываются: реклама,
   * оборудование, упаковка и смена печатника не принадлежат ни Avito, ни
   * сайту — делить их пришлось бы выдуманным коэффициентом. Поэтому по каналам
   * считается валовая прибыль (выручка за товар минус себестоимость заказов),
   * а чистая прибыль владельца остаётся одна на весь бизнес. Корзина `all`
   * посчитана так же — без расходов и зарплат, — чтобы сумма каналов сходилась
   * с ней до рубля.
   */
  async pnlByOrigin(
    start: Date,
    endExclusive: Date,
  ): Promise<{ all: PnlReport; byOrigin: Map<OrderOrigin, PnlReport> }> {
    const [{ orders }, settings] = await Promise.all([
      this.fetchPeriod(start, endExclusive),
      this.costSettings(),
    ]);
    const rowsOf = new Map<OrderOrigin, OrderRow[]>();
    for (const o of orders) {
      const key = originOf(o.sourceOrder);
      const list = rowsOf.get(key);
      if (list) list.push(o);
      else rowsOf.set(key, [o]);
    }
    const byOrigin = new Map<OrderOrigin, PnlReport>();
    for (const [origin, rows] of rowsOf) {
      byOrigin.set(origin, buildPnl(rows, [], [], settings));
    }
    return { all: buildPnl(orders, [], [], settings), byOrigin };
  }

  async getMonthlyReport(year: number) {
    const start = new Date(year, 0, 1);
    const endExclusive = new Date(year + 1, 0, 1);
    const [{ orders, expenses, salaryPayments }, settings] = await Promise.all([
      this.fetchPeriod(start, endExclusive),
      this.costSettings(),
    ]);

    const buckets = Array.from({ length: 12 }, () => emptyBucket());

    for (const o of orders) {
      const d = recognitionDate(o);
      addOrder(buckets[d.getMonth()], o, settings);
    }
    for (const e of expenses) addExpense(buckets[e.createdAt.getMonth()], e);
    for (const p of salaryPayments)
      buckets[p.createdAt.getMonth()].salaryPaid += p.amount;

    // Счётчик футболок с маркетплейса: экономики по ним нет, но сколько
    // заказов пришло с площадки, владелец видеть хочет. Месяц — по дате
    // поступления заказа: оплаты у такого заказа не бывает.
    const marketplaceTshirts = await this.prisma.orderPhoto.findMany({
      where: {
        ...ONLY_MARKETPLACE_TSHIRT,
        createdAt: { gte: start, lt: endExclusive },
        status: { not: EnumStatus.CANCELLED },
      },
      select: { createdAt: true },
    });
    const marketplaceByMonth = Array.from({ length: 12 }, () => 0);
    for (const o of marketplaceTshirts)
      marketplaceByMonth[o.createdAt.getMonth()] += 1;

    const months = buckets.map((b, i) => ({
      month: i + 1,
      label: MONTH_LABELS[i],
      ...finalize(b),
      marketplaceTshirtOrders: marketplaceByMonth[i],
    }));
    const totals = {
      ...finalize(sumBuckets(buckets)),
      marketplaceTshirtOrders: marketplaceTshirts.length,
    };

    // Имена подрядчиков — для подписи в отчёте «кто печатает».
    const settingsRow = await this.prisma.partnerSettings.findUnique({
      where: { id: 'default' },
      select: { partnerName: true, canvasContractorName: true },
    });
    const contractors = {
      tshirt: settingsRow?.partnerName ?? 'Партнёр',
      canvas: settingsRow?.canvasContractorName ?? 'Производство холстов',
    };

    return { year, months, totals, contractors };
  }

  async getWeeklyReport(year: number, month: number) {
    const start = new Date(year, month - 1, 1);
    const endExclusive = new Date(year, month, 1);
    const [{ orders, expenses, salaryPayments }, settings] = await Promise.all([
      this.fetchPeriod(start, endExclusive),
      this.costSettings(),
    ]);

    const weekDefs = this.buildWeeks(year, month);
    const buckets = weekDefs.map(() => emptyBucket());
    const findWeek = (d: Date) =>
      weekDefs.findIndex((w) => d >= w.start && d < w.endExclusive);

    for (const o of orders) {
      const idx = findWeek(recognitionDate(o));
      if (idx >= 0) addOrder(buckets[idx], o, settings);
    }
    for (const e of expenses) {
      const idx = findWeek(e.createdAt);
      if (idx >= 0) addExpense(buckets[idx], e);
    }
    for (const p of salaryPayments) {
      const idx = findWeek(p.createdAt);
      if (idx >= 0) buckets[idx].salaryPaid += p.amount;
    }

    const weeks = weekDefs.map((w, i) => ({
      weekNum: w.weekNum,
      displayStart: w.displayStart,
      displayEnd: w.displayEnd,
      ...finalize(buckets[i]),
    }));
    const totals = finalize(sumBuckets(buckets));

    return { year, month, monthLabel: MONTH_LABELS[month - 1], weeks, totals };
  }

  async getAvailableYears() {
    const first = await this.prisma.orderPhoto.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    });
    const currentYear = new Date().getFullYear();
    const startYear = first ? first.createdAt.getFullYear() : currentYear;
    const years: number[] = [];
    for (let y = startYear; y <= currentYear; y++) years.push(y);
    return years.reverse();
  }

  /** Разбивает месяц на недели пн–вс, обрезая крайние недели по границам месяца. */
  private buildWeeks(year: number, month: number) {
    const firstDay = new Date(year, month - 1, 1);
    const lastDay = new Date(year, month, 0); // последний день месяца

    const dow = firstDay.getDay(); // 0=Вс…6=Сб
    const daysFromMon = dow === 0 ? 6 : dow - 1;
    const firstMonday = new Date(firstDay);
    firstMonday.setDate(firstDay.getDate() - daysFromMon);

    const pad = (n: number) => String(n).padStart(2, '0');
    const disp = (d: Date) => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}`;

    const result: {
      weekNum: number;
      start: Date;
      endExclusive: Date;
      displayStart: string;
      displayEnd: string;
    }[] = [];
    const cur = new Date(firstMonday);
    let num = 1;

    while (cur <= lastDay) {
      const sun = new Date(cur);
      sun.setDate(cur.getDate() + 6);

      const clampStart = cur < firstDay ? new Date(firstDay) : new Date(cur);
      const clampEnd = sun > lastDay ? new Date(lastDay) : new Date(sun);

      const endExclusive = new Date(clampEnd);
      endExclusive.setDate(clampEnd.getDate() + 1);

      result.push({
        weekNum: num++,
        start: clampStart,
        endExclusive,
        displayStart: disp(clampStart),
        displayEnd: disp(clampEnd),
      });

      cur.setDate(cur.getDate() + 7);
    }

    return result;
  }
}
