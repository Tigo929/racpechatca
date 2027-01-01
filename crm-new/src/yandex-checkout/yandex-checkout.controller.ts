import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { SiteLeadTokenGuard } from 'src/order-photo/site-lead-token.guard';
import {
  DtoYandexCheckout,
  DtoYandexOptions,
  DtoYandexOrder,
  DtoYandexPlaced,
  DtoYandexPoints,
  DtoYandexSession,
} from './dto';
import { YandexCheckoutService } from './yandex-checkout.service';

/**
 * Кнопка «Купить» в Яндексе: сайт проверил токен Яндекса, цены и наличие,
 * остальное — сюда, тем же подписанным каналом, что и заявки.
 *
 * Без ограничения частоты: справочник пунктов Яндекс читает сотнями
 * страниц подряд, и все запросы приходят с одного адреса — сервера сайта.
 */
@Controller('order-photo/yandex')
@UseGuards(SiteLeadTokenGuard)
@SkipThrottle()
export class YandexCheckoutController {
  constructor(private readonly checkout: YandexCheckoutService) {}

  @Post('checkout')
  @HttpCode(200)
  async open(@Body() dto: DtoYandexCheckout) {
    await this.checkout.open(dto);
    return { ok: true };
  }

  @Post('placed')
  @HttpCode(200)
  async placed(@Body() dto: DtoYandexPlaced) {
    return { ok: true, ...(await this.checkout.placed(dto)) };
  }

  @Post('checkout-cancel')
  @HttpCode(200)
  async cancelSession(@Body() dto: DtoYandexSession) {
    await this.checkout.cancelSession(dto.sessionId);
    return { ok: true };
  }

  @Post('order-cancel')
  @HttpCode(200)
  async cancelOrder(@Body() dto: DtoYandexOrder) {
    await this.checkout.cancelOrder(dto.orderId);
    return { ok: true };
  }

  @Post('order')
  @HttpCode(200)
  order(@Body() dto: DtoYandexOrder) {
    return this.checkout.progress(dto.orderId);
  }

  @Post('pickup-points')
  @HttpCode(200)
  points(@Body() dto: DtoYandexPoints) {
    return this.checkout.points(dto.limit, dto.offset);
  }

  @Post('delivery-options')
  @HttpCode(200)
  options(@Body() dto: DtoYandexOptions) {
    return this.checkout.options(dto.pickupPointId);
  }
}
