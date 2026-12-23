import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { EnumRole } from 'src/generated/prisma/enums';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { SiteLeadTokenGuard } from 'src/order-photo/site-lead-token.guard';
import { isGreetingStatus } from 'src/order-photo/client-greeting';
import { DtoLayoutAsk } from './dto/eyes-layout.dto';
import { LayoutAskService } from './layout-ask.service';

/** Кнопка «Запросить данные» у макета: владелец и менеджер. */
@Controller('order-photo-eyes/ask')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
export class LayoutAskController {
  constructor(private readonly asks: LayoutAskService) {}

  @Get()
  overview(@Query() dto: DtoLayoutAsk) {
    return this.asks.overview(dto.orderId, dto.kind);
  }

  @Post()
  @HttpCode(200)
  request(@Body() dto: DtoLayoutAsk) {
    return this.asks.request(dto.orderId, dto.kind);
  }
}

/** Очередь для greeter: машинный токен и подпись, как у счетов. */
@Controller('order-photo/layout-ask')
@UseGuards(SiteLeadTokenGuard)
export class LayoutAskQueueController {
  constructor(private readonly asks: LayoutAskService) {}

  @Get('pending')
  async pending(@Query('limit') limit?: string) {
    const parsed = Number.parseInt(limit ?? '1', 10);
    return {
      items: await this.asks.pending(Number.isFinite(parsed) ? parsed : 1),
    };
  }

  @Post('mark')
  @HttpCode(200)
  async mark(@Body() body: { id?: string; status?: string }) {
    const id = (body.id ?? '').trim();
    const status = (body.status ?? '').trim();
    if (!id) throw new BadRequestException('Не указана просьба.');
    if (!isGreetingStatus(status)) {
      throw new BadRequestException(`Неизвестный итог: ${status}`);
    }
    await this.asks.mark(id, status);
    return { ok: true };
  }
}
