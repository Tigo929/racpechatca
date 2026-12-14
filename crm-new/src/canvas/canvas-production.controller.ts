import { Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { EnumRole } from 'src/generated/prisma/enums';
import { PartnerSettingsService } from 'src/partner/partner-settings.service';
import {
  CANVAS_MATERIAL_KIND_LABELS,
  CANVAS_PRODUCTION_PRICES,
  CANVAS_REGIME_LABELS,
  canvasContractorCost,
} from './canvas-production-price';
import { CanvasMonthPricingService, mskMonthKey } from './canvas-month-pricing.service';
import { CANVAS_MARKUP, findCanvasSize } from '../scenarios/products/canvas.pricing';

/**
 * Прайс производства для расчёта внутри CRM.
 *
 * Закрыт ролью ADMIN, в отличие от витринного `/canvas/pricing`: здесь видно,
 * почём мы берём холст у производства и какая у нас скидка. Это условия
 * договора, а не публичная цена.
 *
 * Отдаём обе колонки прайса и готовую себестоимость: розницу интерфейс
 * подставляет клиенту, опт показывает рядом как долг производству, а
 * считать её сам не должен — иначе разойдётся с сервером на округлении.
 */
@Controller('canvas/production')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(EnumRole.ADMIN)
export class CanvasProductionController {
  constructor(
    private readonly settings: PartnerSettingsService,
    private readonly monthPricing: CanvasMonthPricingService,
  ) {}

  /**
   * Рубильник месяца: сколько заказов холстов передано подрядчику, порог
   * опта и какой режим цены действует сейчас.
   */
  @Get('regime')
  async regime() {
    const r = await this.monthPricing.regimeOf(mskMonthKey(new Date()));
    return { ...r, label: CANVAS_REGIME_LABELS[r.regime] };
  }

  /** Пересчитать текущий месяц сейчас, не дожидаясь таймера. */
  @Post('regime/recalc')
  @HttpCode(200)
  async recalc() {
    const r = await this.monthPricing.recalcMonth(mskMonthKey(new Date()));
    return { ...r, label: CANVAS_REGIME_LABELS[r.regime] };
  }

  @Get('pricing')
  async pricing() {
    const s = await this.settings.get();
    const month = await this.monthPricing.regimeOf(mskMonthKey(new Date()));

    return {
      regime: { ...month, label: CANVAS_REGIME_LABELS[month.regime] },
      delivery: {
        cost: s.canvasDeliveryCost,
        price: s.canvasDeliveryPrice,
      },
      materialLabels: CANVAS_MATERIAL_KIND_LABELS,
      sizes: CANVAS_PRODUCTION_PRICES.map((row) => ({
        key: row.key,
        label: `${row.widthCm} × ${row.heightCm} см`,
        widthCm: row.widthCm,
        heightCm: row.heightCm,
        /*
          Цена для клиента — та самая, что стоит на сайте.

          Берётся из CANVAS_SIZES, то есть из единственного источника цены
          (ТЗ, блок 11): сайт читает этот же список через /canvas/pricing.
          Здесь она нужна, чтобы при смене размера в заявке с сайта цена
          подставлялась сама. Раньше менеджер вбивал её руками, глядя
          на сайт в соседней вкладке, — и заказ расходился с витриной
          на любой опечатке.

          Ключи обоих прайсов совпадают (46 к 46, сторожит тест), но
          null здесь оставлен намеренно: если когда-нибудь размер появится
          в производственном прайсе раньше, чем в витринном, подставлять
          нечего — и ноль был бы хуже пустого поля.
        */
        clientPrice: findCanvasSize(row.key)?.price ?? null,
        /*
          Цена клиенту по материалам — её подставляет форма заявки в CRM.

          Раньше форма брала розницу производства (retail) без наценки, и
          после +30 % с 13.12.2026 ручная заявка выходила дешевле сайта.
          Синтетика — ровно витринная цена; хлопка на сайте нет, ему та же
          наценка к рознице производства, до десятков.
        */
        client: {
          SYNTHETIC: findCanvasSize(row.key)?.price ?? Math.round((row.synthetic * CANVAS_MARKUP) / 10) * 10,
          COTTON: Math.round((row.cotton * CANVAS_MARKUP) / 10) * 10,
        },
        retail: { SYNTHETIC: row.synthetic, COTTON: row.cotton },
        wholesale: {
          SYNTHETIC: row.wholesaleSynthetic,
          COTTON: row.wholesaleCotton,
        },
        cost: {
          SYNTHETIC: canvasContractorCost(row.key, 'SYNTHETIC', month.regime),
          COTTON: canvasContractorCost(row.key, 'COTTON', month.regime),
        },
      })),
    };
  }
}
