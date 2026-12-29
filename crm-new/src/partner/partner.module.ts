import { Module } from '@nestjs/common';
import { ApprovalModule } from 'src/approval/approval.module';
import { StickerModule } from 'src/order-photo/sticker.module';
import { TelegramModule } from 'src/telegram/telegram.module';
import { DeliveryQrController } from './delivery-qr.controller';
import { DeliveryQrStorageService } from './delivery-qr-storage.service';
import { TechSpecStorageService } from './tech-spec-storage.service';
import { PartnerOutboundService } from './partner-outbound.service';
import { PartnerStatusPollService } from './partner-status-poll.service';
import { PartnerTokenGuard } from './partner-token.guard';
import { PartnerApiController } from './partner-api.controller';
import { PartnerAdminController } from './partner-admin.controller';
import { PartnerMarketplaceFilesService } from './partner-marketplace-files.service';
import { PartnerOzonController } from './partner-ozon.controller';
import { PartnerProductionController } from './partner-production.controller';
import { PartnerProductionService } from './partner-production.service';
import { PartnerSettingsModule } from './partner-settings.module';
import { MetrikaOrdersModule } from 'src/metrika/orders/metrika-orders.module';

@Module({
  imports: [
    ApprovalModule,
    StickerModule,
    PartnerSettingsModule,
    MetrikaOrdersModule,
    TelegramModule,
  ],
  controllers: [
    PartnerApiController,
    PartnerAdminController,
    PartnerOzonController,
    PartnerProductionController,
    DeliveryQrController,
  ],
  providers: [
    TechSpecStorageService,
    DeliveryQrStorageService,
    PartnerOutboundService,
    PartnerProductionService,
    PartnerMarketplaceFilesService,
    PartnerStatusPollService,
    PartnerTokenGuard,
  ],
})
export class PartnerModule {}
