import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { CurrentUser } from 'src/auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from 'src/auth/authenticated-request';
import { EnumRole } from 'src/generated/prisma/enums';
import { MarketplaceAccessGuard } from './marketplace-access.guard';
import { OzonCarouselService } from './ozon-carousel.service';
import { DtoUpdateOzonCarousel } from './dto/update-ozon-carousel.dto';

/**
 * «Карусель» цен Ozon: правила, план на сегодня и кнопка «Применить».
 * Только админ: план меняет цены и акции в кабинете, а пол и себестоимость
 * в правилах — владельца.
 */
@Controller('marketplace/ozon')
@UseGuards(JwtAuthGuard, RolesGuard, MarketplaceAccessGuard)
@Roles(EnumRole.ADMIN)
export class OzonCarouselController {
  constructor(private readonly carousel: OzonCarouselService) {}

  @Get(':accountId/carousel')
  overview(@Param('accountId', ParseUUIDPipe) accountId: string) {
    return this.carousel.overview(accountId);
  }

  @Patch(':accountId/carousel/settings')
  updateSettings(
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() dto: DtoUpdateOzonCarousel,
  ) {
    return this.carousel.updateSettings(accountId, dto);
  }

  /** Пересчитать план по свежим порогам Ozon. В кабинете ничего не меняет. */
  @Post(':accountId/carousel/plan')
  buildPlan(@Param('accountId', ParseUUIDPipe) accountId: string) {
    return this.carousel.buildPlan(accountId);
  }

  /** Отправить план в Ozon: цены, снятие с акций, постановка. */
  @Post(':accountId/carousel/plans/:planId/apply')
  apply(
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Param('planId', ParseUUIDPipe) planId: string,
    @CurrentUser() user: AuthenticatedUser | undefined,
  ) {
    return this.carousel.apply(accountId, planId, user?.username ?? 'CRM');
  }
}
