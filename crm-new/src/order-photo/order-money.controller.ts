import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { EnumRole } from 'src/generated/prisma/enums';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { OrderMoneyService } from './order-money.service';
import type { OrderMoney } from './order-money';

/** Прибыль по заказу видит только владелец. */
@Controller('order-photo')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(EnumRole.ADMIN)
export class OrderMoneyController {
  constructor(private readonly money: OrderMoneyService) {}

  @Get(':idOrder/money')
  async get(
    @Param('idOrder') idOrder: string,
  ): Promise<{ money: OrderMoney | null }> {
    return { money: await this.money.forOrder(idOrder) };
  }
}
