import {
  Body,
  Controller,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { EnumRole } from 'src/generated/prisma/enums';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { StripPricesInterceptor } from 'src/interceptors/strip-prices.interceptor';
import { UseInterceptors } from '@nestjs/common';
import { SiteLeadTokenGuard } from './site-lead-token.guard';
import { MessengerIntentService } from './messenger-intent.service';
import {
  DtoLinkSiteCode,
  DtoMessengerIntent,
} from './dto/messenger-intent.dto';

/**
 * Сайт сообщает код нажатия «Написать». Тем же подписанным каналом, что и
 * заявки; без лимита частоты — все посетители приходят с адреса сервера
 * сайта, лимит по нему задушил бы кнопку (сайт ограничивает сам).
 */
@Controller('order-photo')
@UseGuards(SiteLeadTokenGuard)
@SkipThrottle()
export class MessengerIntentSiteController {
  constructor(private readonly intents: MessengerIntentService) {}

  @Post('messenger-intent')
  @HttpCode(200)
  record(@Body() dto: DtoMessengerIntent) {
    return this.intents.record(dto);
  }
}

/** Менеджер вписывает код из сообщения клиента в заказ. */
@Controller('order-photo')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
@UseInterceptors(StripPricesInterceptor)
export class MessengerIntentOrderController {
  constructor(private readonly intents: MessengerIntentService) {}

  @Patch(':idOrder/site-code')
  link(@Param('idOrder') idOrder: string, @Body() dto: DtoLinkSiteCode) {
    return this.intents.linkToOrder(idOrder, dto.value);
  }
}
