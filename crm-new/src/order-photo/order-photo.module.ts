import { Module } from '@nestjs/common';
import { OrderPhotoService } from './order-photo.service';
import { ClientDraftService } from './client-draft.service';
import { ClientMessageService } from 'src/client-message/client-message.service';
import { ClientReviewService } from './client-review.service';
import { ClientMaxService } from './client-max.service';
import { ArrivalNoticeService } from './arrival-notice.service';
import { ShippedNoticeService } from './shipped-notice.service';
import { MarketplaceArrivalService } from './marketplace-arrival.service';
import { TelegramContactsService } from './telegram-contacts.service';
import { ClientReplyService } from './client-reply.service';
import { ClientInvoiceService } from './client-invoice.service';
import { ClientGreetingService } from './client-greeting.service';
import { OrderItemService } from './order-item.service';
import { TshirtItemService } from './tshirt-item.service';
import { CanvasItemService } from './canvas-item.service';
import { StickerModule } from './sticker.module';
import { OrderPhotoController } from './order-photo.controller';
import { LeadController } from './lead.controller';
import { OrderMoneyController } from './order-money.controller';
import { OrderMoneyService } from './order-money.service';
import {
  MessengerIntentOrderController,
  MessengerIntentSiteController,
} from './messenger-intent.controller';
import { MessengerIntentService } from './messenger-intent.service';
import { OrderFinancialIntegrityService } from './order-financial-integrity.service';
import { OrderArchiveService } from './order-archive.service';
import { OrderArchivePurgeService } from './order-archive-purge.service';
import { DiskCleanupService } from './disk-cleanup.service';
import { GulianModule } from 'src/gulian/gulian.module';
import { TelegramModule } from 'src/telegram/telegram.module';
import { ReviewReminderService } from './review-reminder.service';
import { ReviewAudienceService } from './review-audience.service';
import { ClientHistoryService } from './client-history.service';
import { LeadAlertService } from './lead-alert.service';
import { CloudPhotosService } from './cloud-photos.service';
import { GreetingWatchdogService } from './greeting-watchdog.service';
import { ShipmentReminderService } from './shipment-reminder.service';
import { DailyPlanService } from './daily-plan.service';
import { ShipmentLeadService } from './shipment-lead.service';
import { PartnerSettingsModule } from 'src/partner/partner-settings.module';
import { TshirtPartnerTelegramService } from './tshirt-partner-telegram.service';
import { SitePhotosService } from './site-photos.service';
import { SiteLeadTokenGuard } from './site-lead-token.guard';
import { BulkAssignService } from './bulk-assign.service';
import { BulkShipService } from './bulk-ship.service';
import { PrintStartedService } from './print-started.service';
import { ClientContactService } from './client-contact.service';
import { ClientContactController } from './client-contact.controller';
import { OzonDeliveryClient } from 'src/ozon-delivery/ozon-delivery.client';
import { OzonShipmentService } from 'src/ozon-delivery/ozon-shipment.service';
import { OzonShipmentSyncService } from 'src/ozon-delivery/ozon-shipment-sync.service';
import { OzonShipmentController } from 'src/ozon-delivery/ozon-shipment.controller';
import { OzonSiteController } from 'src/ozon-delivery/ozon-site.controller';
import { OzonPointsService } from 'src/ozon-delivery/ozon-points.service';
import { YandexCheckoutController } from 'src/yandex-checkout/yandex-checkout.controller';
import { YandexCheckoutService } from 'src/yandex-checkout/yandex-checkout.service';
import { PushModule } from 'src/push/push.module';
import { OrderEventsModule } from 'src/events/order-events.module';
import { MetrikaOrdersModule } from 'src/metrika/orders/metrika-orders.module';

@Module({
  imports: [
    TelegramModule,
    StickerModule,
    PartnerSettingsModule,
    GulianModule,
    PushModule,
    MetrikaOrdersModule,
    OrderEventsModule,
  ],
  controllers: [
    LeadController,
    MessengerIntentSiteController,
    MessengerIntentOrderController,
    // Раньше OrderPhotoController: его ':idOrder' не должен перехватить bulk/ozon-labels.
    OzonSiteController,
    YandexCheckoutController,
    OzonShipmentController,
    OrderMoneyController,
    OrderPhotoController,
    ClientContactController,
  ],
  providers: [
    OrderPhotoService,
    MessengerIntentService,
    ClientGreetingService,
    ClientDraftService,
    ClientMessageService,
    ClientReviewService,
    // Очередь сообщений клиентам MAX: отправляют руками из web.max.ru.
    ClientMaxService,
    ArrivalNoticeService,
    MarketplaceArrivalService,
    ShippedNoticeService,
    TelegramContactsService,
    ClientReplyService,
    ClientInvoiceService,
    OrderItemService,
    TshirtItemService,
    CanvasItemService,
    OrderFinancialIntegrityService,
    OrderMoneyService,
    // Корзина удалённых заказов и очистка снимков по сроку.
    OrderArchiveService,
    OrderArchivePurgeService,
    DiskCleanupService,
    ReviewReminderService,
    ReviewAudienceService,
    ClientHistoryService,
    // Очередь уведомлений о заявках: Telegram падает вместе с посредником,
    // и заявка не должна оставаться незамеченной из-за чужой машины.
    LeadAlertService,
    // Пересчёт фотографий по ссылке клиента на облако.
    CloudPhotosService,
    GreetingWatchdogService,
    ShipmentReminderService,
    DailyPlanService,
    ShipmentLeadService,
    TshirtPartnerTelegramService,
    SitePhotosService,
    SiteLeadTokenGuard,
    BulkShipService,
    BulkAssignService,
    PrintStartedService,
    // Контакты клиентов — остаются после удаления заказа.
    ClientContactService,
    // Ozon Доставка для бизнеса: отправления, этикетки, статусы.
    OzonDeliveryClient,
    OzonShipmentService,
    OzonShipmentSyncService,
    OzonPointsService,
    // Кнопка «Купить» в Яндексе.
    YandexCheckoutService,
  ],
  // Заведение заказа из кабинета Ozon собирает заказ тем же методом, что
  // и оформление руками: второй ветки создания заказов быть не должно.
  exports: [OrderPhotoService],
})
export class OrderPhotoModule {}
