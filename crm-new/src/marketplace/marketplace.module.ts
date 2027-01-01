import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { PrismaModule } from 'src/prisma/prisma.module';
import { OzonApiExceptionFilter } from './ozon-api-exception.filter';
import { MarketplaceController } from './marketplace.controller';
import { MarketplaceAccountService } from './marketplace-account.service';
import { MarketplaceAccessGuard } from './marketplace-access.guard';
import { OzonApiClient } from './ozon/ozon-api.client';
import { OzonService } from './ozon/ozon.service';
import { OzonCatalogService } from './ozon/ozon-catalog.service';
import { OzonCatalogTemplateService } from './ozon-catalog-template.service';
import { OzonPrintService } from './ozon-print.service';
import { OzonImportService } from './ozon-import.service';
import { OzonImportPollService } from './ozon-import-poll.service';
import { OzonAutoshipService } from './ozon-autoship.service';
import { OzonAutoshipTriggerService } from './ozon-autoship-trigger.service';
import { OzonShippedCloseService } from './ozon-shipped-close.service';
import { OzonShippedClosePollService } from './ozon-shipped-close-poll.service';
import { OzonCatalogController } from './ozon-catalog.controller';
import { OzonPhotoController } from './ozon-photo.controller';
import { OzonOrderAlertService } from './ozon-order-alert.service';
import { OzonPhotoStorageService } from './ozon/ozon-photo-storage.service';
import { OzonOrdersController } from './ozon-orders.controller';
import { OzonOrdersService } from './ozon/ozon-orders.service';
import { OzonProductCatalogController } from './ozon-product-catalog.controller';
import { OzonProductCatalogService } from './ozon/ozon-product-catalog.service';
import { OzonCardAiCheckService } from './ozon-card-ai-check.service';
import { OzonMainPhotoMarkService } from './ozon-main-photo-mark.service';
import { OzonUnitEconomicsService } from './ozon-unit-economics.service';
import { OzonWarehouseService } from './ozon/ozon-warehouse.service';
import { OzonStockService } from './ozon/ozon-stock.service';
import { OzonBulkStockService } from './ozon/ozon-bulk-stock.service';
import { OzonBulkStockProcessorService } from './ozon/ozon-bulk-stock-processor.service';
import { OzonCrmOrderService } from './ozon-crm-order.service';
import { OzonCarouselService } from './ozon-carousel.service';
import { OzonCarouselPollService } from './ozon-carousel-poll.service';
import { OzonCarouselController } from './ozon-carousel.controller';
import { OrderPhotoModule } from 'src/order-photo/order-photo.module';
import { MetrikaOrdersModule } from 'src/metrika/orders/metrika-orders.module';
import { TelegramModule } from 'src/telegram/telegram.module';
import { OrderEventsModule } from 'src/events/order-events.module';

/**
 * Интеграции с маркетплейсами. Ozon — первая площадка; следующая добавляется
 * своим подкаталогом и значением EnumMarketplace, общий слой доступов
 * (MarketplaceAccountService) переиспользуется как есть.
 */
@Module({
  // TelegramModule — сообщить владельцу о новом заказе и предупредить, когда
  // площадка отказалась собирать отправление: автоматика к нему больше не вернётся, и собрать
  // придётся руками. Обратной зависимости нет.
  imports: [
    PrismaModule,
    OrderPhotoModule,
    MetrikaOrdersModule,
    TelegramModule,
    OrderEventsModule,
  ],
  // OzonPhotoController раньше OzonCatalogController: его путь
  // marketplace/ozon/photos/:file не должен попасть под :accountId-маршруты.
  controllers: [
    MarketplaceController,
    OzonPhotoController,
    OzonOrdersController,
    OzonProductCatalogController,
    OzonCarouselController,
    OzonCatalogController,
  ],
  providers: [
    // Ответ площадки показываем текстом, а не «Internal server error».
    // Фильтр ловит только OzonApiError, поэтому на остальные маршруты
    // проекта он не влияет, хотя и регистрируется глобально.
    { provide: APP_FILTER, useClass: OzonApiExceptionFilter },
    MarketplaceAccessGuard,
    MarketplaceAccountService,
    OzonApiClient,
    OzonService,
    OzonCatalogService,
    OzonCatalogTemplateService,
    OzonPrintService,
    OzonImportService,
    OzonImportPollService,
    OzonAutoshipService,
    OzonAutoshipTriggerService,
    OzonShippedCloseService,
    OzonShippedClosePollService,
    OzonOrderAlertService,
    OzonPhotoStorageService,
    OzonOrdersService,
    OzonProductCatalogService,
    OzonCardAiCheckService,
    OzonMainPhotoMarkService,
    OzonUnitEconomicsService,
    OzonWarehouseService,
    OzonStockService,
    OzonBulkStockService,
    OzonBulkStockProcessorService,
    OzonCrmOrderService,
    OzonCarouselService,
    OzonCarouselPollService,
  ],
  exports: [
    MarketplaceAccountService,
    OzonApiClient,
    OzonService,
    OzonWarehouseService,
  ],
})
export class MarketplaceModule {}
