import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import { EnumRole } from 'src/generated/prisma/enums';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { CurrentUser } from 'src/auth/decorators/current-user.decorator';
import { StripPricesInterceptor } from 'src/interceptors/strip-prices.interceptor';
import { OrderPhotoService } from './order-photo.service';
import { OrderItemService } from './order-item.service';
import { CloudPhotosService } from './cloud-photos.service';
import { TshirtItemService } from './tshirt-item.service';
import { CanvasItemService } from './canvas-item.service';
import { ClientGreetingService } from './client-greeting.service';
import { ClientDraftService } from './client-draft.service';
import { ClientMessageService } from 'src/client-message/client-message.service';
import type { ClientMessageKind } from 'src/client-message/client-message';
import { StickerService } from './sticker.service';
import { DailyPlanService } from './daily-plan.service';
import { ReviewReminderService } from './review-reminder.service';
import { ClientHistoryService } from './client-history.service';
import { ShipmentLeadService } from './shipment-lead.service';
import { DtoSetShipmentLead } from './dto/set-shipment-lead.dto';
import { BulkAssignService } from './bulk-assign.service';
import { BulkShipService } from './bulk-ship.service';
import { OzonShipmentService } from 'src/ozon-delivery/ozon-shipment.service';
import { appendPdf } from 'src/ozon-delivery/append-pdf';
import { DtoBulkAssign } from './dto/bulk-assign.dto';
import { DtoBulkShip } from './dto/bulk-ship.dto';
import { TshirtPartnerTelegramService } from './tshirt-partner-telegram.service';
import { DtoDeleteOrder } from './dto/delete-order.dto';
import { OrderArchiveService } from './order-archive.service';
import { DtoArchiveQuery } from './dto/archive-query.dto';
import DtoCreateOrder from './dto/create-order.dto';
import DtoAllOrdersforQuery from './dto/all-oreders-for-query.dto';
import UpdateStatus from './dto/update-status.dto';
import SetClientPaidAt from './dto/set-client-paid-at.dto';
import { DtoUpdateOrder } from './dto/update-order.dto';
import DtoUpdateItemOrder from './dto/update-item.dto';
import DtoCreateItemOrder from './dto/create-item-order.dto';
import { DtoCreateTshirtItem } from './dto/create-tshirt-item.dto';
import { DtoUpdateTshirtItem } from './dto/update-tshirt-item.dto';
import { DtoCreateCanvasItem } from './dto/create-canvas-item.dto';
import { DtoUpdateCanvasItem } from './dto/update-canvas-item.dto';
import { DtoAssignExecutor } from './dto/assign-executor.dto';
import { DtoSetClientTelegram } from './dto/set-client-telegram.dto';
import { DtoSetReview } from './dto/set-review.dto';

interface RequestUser {
  id: string;
  username: string;
  role: string;
}

/*
 * Роли на классе — «по умолчанию только сотрудники».
 *
 * RolesGuard пропускает всех, когда список ролей не задан. Пока каждый
 * вошедший был сотрудником, часть маршрутов и жила без своего @Roles: сервисы
 * фильтруют по роли внутри. С появлением внешних продавцов (клиентов сервиса,
 * а не сотрудников) это перестало быть безопасным — они получили бы и чтение
 * заказов, и смену статуса.
 *
 * Метод со своим @Roles сужает список дальше: getAllAndOverride берёт значение
 * с метода, если оно есть, и только иначе — с класса.
 */
@Controller('order-photo')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(EnumRole.ADMIN, EnumRole.EXECUTOR, EnumRole.ORDER_MANAGER)
@UseInterceptors(StripPricesInterceptor)
export class OrderPhotoController {
  constructor(
    private readonly orderPhotoService: OrderPhotoService,
    private readonly orderItemService: OrderItemService,
    private readonly tshirtItemService: TshirtItemService,
    private readonly canvasItemService: CanvasItemService,
    private readonly stickerService: StickerService,
    private readonly dailyPlanService: DailyPlanService,
    private readonly reviewReminderService: ReviewReminderService,
    private readonly tshirtPartnerTelegram: TshirtPartnerTelegramService,
    private readonly shipmentLeadService: ShipmentLeadService,
    private readonly greeting: ClientGreetingService,
    private readonly draft: ClientDraftService,
    private readonly clientMessage: ClientMessageService,
    private readonly archive: OrderArchiveService,
    private readonly bulkShip: BulkShipService,
    private readonly bulkAssign: BulkAssignService,
    private readonly ozonShipments: OzonShipmentService,
    private readonly clientHistory: ClientHistoryService,
    private readonly cloudPhotos: CloudPhotosService,
  ) {}

  /**
   * Отметить «Отправлен» сразу у нескольких фотозаказов из «Отгрузка
   * создана». Ответ — итог по каждому заказу: часть может не пройти
   * (нет исполнителя, статус успел поменяться), остальные при этом
   * отмечаются. Правила — в bulk-ship.ts.
   */
  @Post('bulk/ship')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  shipMany(@Body() dto: DtoBulkShip, @CurrentUser() me: RequestUser) {
    return this.bulkShip.ship(dto.ids, me.id, me.role);
  }

  /** Назначить одного исполнителя нескольким фотозаказам. Правила — в bulk-assign.ts. */
  @Post('bulk/assign')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  assignMany(@Body() dto: DtoBulkAssign, @CurrentUser() me: RequestUser) {
    return this.bulkAssign.assign(dto.ids, dto.executorId, me.id);
  }

  // ── Admin: отправить «план дня» в рабочий чат прямо сейчас ──────────────────
  // Плановая рассылка идёт автоматически в 10:00 по Москве; этот эндпоинт — для
  // ручной отправки/проверки.
  @Post('daily-plan/run')
  @Roles(EnumRole.ADMIN)
  runDailyPlan(@Query('dry') dry?: string) {
    return this.dailyPlanService.runNow(new Date(), { dryRun: dry === 'true' });
  }

  // ── Admin: разовая пересылка напоминаний по всем заказам без отзыва ────────
  // Только ручной вызов (планировщик её не трогает) — нужна для проверки вида
  // сообщения и работы кнопки. Заказы при этом не меняются.
  // ?limit=N — сколько взять (без него все), ?dry=true — только посчитать.
  @Post('review-reminders/resend-all')
  @Roles(EnumRole.ADMIN)
  resendReviewReminders(
    @Query('limit') limit?: string,
    @Query('dry') dry?: string,
  ) {
    const parsed = Number(limit);
    return this.reviewReminderService.resendAllWithoutReview({
      limit: Number.isFinite(parsed) && parsed > 0 ? parsed : undefined,
      dryRun: dry === 'true',
    });
  }

  // ── Admin: «старший дня» по отгрузкам (кого тегать в плане дня) ─────────────
  // Двухсегментные пути — не конфликтуют с одиночным параметром `:idOrder`.
  @Get('daily-plan/shipment-lead')
  @Roles(EnumRole.ADMIN)
  getShipmentLead() {
    return this.shipmentLeadService.get();
  }

  @Patch('daily-plan/shipment-lead')
  @Roles(EnumRole.ADMIN)
  setShipmentLead(@Body() dto: DtoSetShipmentLead) {
    return this.shipmentLeadService.set(dto.userId ?? null);
  }

  // ── Admin-only: корзина удалённых заказов ──────────────────────────────────
  //
  // ВАЖНО: объявлено ДО маршрутов с `:idOrder`. Nest подбирает маршрут в
  // порядке объявления, и ниже `:idOrder` путь `/order-photo/deleted` ушёл бы
  // в «покажи заказ с идентификатором deleted». Переносить этот блок вниз
  // нельзя — корзина молча перестанет открываться.

  @Get('deleted')
  @Roles(EnumRole.ADMIN)
  listDeleted(@Query() query: DtoArchiveQuery) {
    return this.archive.list(query);
  }

  /** Вернуть заказ из корзины. Срок — см. ORDER_ARCHIVE_RETENTION_DAYS. */
  @Post('deleted/:id/restore')
  @Roles(EnumRole.ADMIN)
  restoreDeleted(@Param('id') id: string, @CurrentUser() me: RequestUser) {
    return this.archive.restore(id, { id: me.id, name: me.username });
  }

  // ── Admin-only: create / update / delete order ─────────────────────────────

  @Post()
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  createOrder(@Body() dto: DtoCreateOrder, @CurrentUser() me: RequestUser) {
    return this.orderPhotoService.createOrder(dto, me.id);
  }

  @Patch(':idOrder')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  updateOrder(
    @Param('idOrder') idOrder: string,
    @Body() dto: DtoUpdateOrder,
    @CurrentUser() me: RequestUser,
  ) {
    return this.orderPhotoService.updateOrder(idOrder, dto, me.id);
  }

  /*
   * Удаление только с причиной: она уходит в OrderDeletion вместе со
   * снимком заказа. По этим записям потом видно, почему заявки с сайта
   * не доходят до заказа.
   */
  @Delete(':idOrder')
  @Roles(EnumRole.ADMIN)
  deleteOrder(
    @Param('idOrder') idOrder: string,
    @Body() dto: DtoDeleteOrder,
    @CurrentUser() me: RequestUser,
  ) {
    return this.orderPhotoService.deleteOrder(idOrder, dto.reason, {
      id: me.id,
      name: me.username,
    });
  }

  // ── Admin-only: assign executor ────────────────────────────────────────────

  @Patch(':idOrder/assign')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  assignExecutor(
    @Param('idOrder') idOrder: string,
    @Body() dto: DtoAssignExecutor,
    @CurrentUser() me: RequestUser,
  ) {
    return this.orderPhotoService.assignExecutor(idOrder, dto, me.id);
  }

  // ── Admin-only: PDF-стикер заказа-футболки (58×40 мм) ───────────────────────

  @Get(':idOrder/sticker')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  async getSticker(
    @Param('idOrder') idOrder: string,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, filename } =
      await this.stickerService.generateTshirtSticker(idOrder);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    res.end(buffer);
  }

  // ── Текст первого сообщения клиенту: скопировать и отправить руками ────────
  // Нужен там, где автоматически написать нельзя: MAX, почта, только телефон.

  @Get(':idOrder/greeting-text')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  async getGreetingText(
    @Param('idOrder') idOrder: string,
  ): Promise<{ text: string }> {
    const text = await this.greeting.textFor(idOrder);
    if (text === null) {
      throw new NotFoundException('Заказ не найден');
    }
    return { text };
  }

  /**
   * Текст сообщения клиенту: подтверждение заказа, сообщение о готовности
   * или вопрос о доставке срочного заказа (kind=URGENT_DELIVERY).
   *
   * Собирает сервер, а не браузер. Тот же текст уходит клиенту сам, когда он
   * отвечает «да» на приветствие, — и две сборки одного письма разошлись бы
   * при первой же правке. Здесь менеджер получает ровно то, что отправит
   * автомат.
   */
  @Get(':idOrder/client-message')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  async getClientMessage(
    @Param('idOrder') idOrder: string,
    @Query('kind') kind?: string,
  ): Promise<{ text: string }> {
    const requested: ClientMessageKind =
      kind === 'READY' ? 'READY' : 'CONFIRMATION';
    const text =
      kind === 'URGENT_DELIVERY'
        ? await this.clientMessage.urgentDeliveryAsk(idOrder)
        : await this.clientMessage.textFor(idOrder, requested);
    if (text === null) {
      throw new NotFoundException('Заказ не найден');
    }
    // Подтверждение берут, чтобы отправить клиенту: названная в нём
    // предоплата с этого момента зафиксирована.
    if (kind !== 'URGENT_DELIVERY' && requested === 'CONFIRMATION') {
      await this.clientMessage.rememberAsked(idOrder);
    }
    return { text };
  }

  /*
   * Положить текст в поле ввода чата клиента, не отправляя.
   *
   * Отправляет человек сам, когда клиент ответит: решение «пора» остаётся
   * за ним — сумма в заказе может поменяться, а клиент ещё не откликнуться.
   * Текст приходит из карточки, а не собирается здесь: его показывает
   * менеджеру фронт, и в чат должно лечь ровно то, что человек видел.
   */
  @Post(':idOrder/telegram-draft')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  @HttpCode(200)
  async requestTelegramDraft(
    @Param('idOrder') idOrder: string,
    @Body() body: { text?: string },
  ): Promise<{ ok: true }> {
    await this.draft.request(idOrder, body.text ?? '');
    return { ok: true };
  }

  // ── Обе роли: клиентский PDF-стикер на пакет (58×40 мм) ─────────────────────
  // Печатают и админ, и исполнитель — исполнителю доступен только свой заказ.

  @Get(':idOrder/client-sticker')
  async getClientSticker(
    @Param('idOrder') idOrder: string,
    @CurrentUser() me: RequestUser,
    @Res() res: Response,
  ): Promise<void> {
    const sticker = await this.stickerService.generateClientSticker(
      idOrder,
      me.id,
      me.role,
    );
    let buffer = sticker.buffer;
    /*
     * Доставка Ozon: этикетка с QR-кодом для приёмки — следующей страницей
     * того же PDF. Одно нажатие «Печать PDF» — и наклейка на пакет, и
     * этикетка Ozon. Этикетка в своём размере: сжатый штрихкод пункт
     * приёма не прочитает.
     */
    const label = await this.ozonShipments.labelForSticker(idOrder);
    if (label && 'buffer' in label) {
      buffer = await appendPdf(buffer, label.buffer);
      res.setHeader('X-Ozon-Label', 'added');
    } else if (label) {
      res.setHeader('X-Ozon-Label', encodeURIComponent(label.missing));
    }
    res.setHeader('Access-Control-Expose-Headers', 'X-Ozon-Label');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${sticker.filename}"`,
    );
    res.end(buffer);
  }

  // ── Admin-only: отметка отзыва клиента ──────────────────────────────────────

  /**
   * «Фотографии собраны» — снять красную карточку.
   *
   * Недобор закрывается двумя путями: хвост доехал сам (тогда сайт
   * сообщит новое число, и карточка побелеет без чьего-либо участия) или
   * остальные снимки пришли мимо сайта — в переписке, ссылкой на облако.
   * Второго сервер не видит никогда, поэтому снять тревогу должен уметь
   * человек. Без этого красная карточка остаётся красной навсегда и
   * перестаёт что-либо значить.
   */
  @Patch(':idOrder/photos-collected')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  markPhotosCollected(
    @Param('idOrder') idOrder: string,
    @CurrentUser() me: RequestUser,
  ) {
    return this.orderPhotoService.markPhotosCollected(idOrder, me.id);
  }

  @Patch(':idOrder/review')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  setReview(@Param('idOrder') idOrder: string, @Body() dto: DtoSetReview) {
    return this.orderPhotoService.setReviewLeft(idOrder, dto.reviewLeft);
  }

  /**
   * Клиент написал нам в Telegram — записываем его ник.
   *
   * Отдельным маршрутом, а не полем в общей правке заказа: это действие
   * одного нажатия прямо из карточки, в тот момент, когда менеджер видит
   * сообщение от клиента. Пустое значение убирает запись.
   */
  @Patch(':idOrder/client-telegram')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  setClientTelegram(
    @Param('idOrder') idOrder: string,
    @Body() dto: DtoSetClientTelegram,
  ) {
    return this.orderPhotoService.setClientTelegram(idOrder, dto.value ?? null);
  }

  // ── Admin-only: add / update / delete items ────────────────────────────────

  @Post(':idOrder/items')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  addItemToOrder(
    @Param('idOrder') idOrder: string,
    @Body() dto: DtoCreateItemOrder,
  ) {
    return this.orderItemService.addItemToOrder(idOrder, dto);
  }

  /**
   * Пересчитать фотографии по ссылке клиента. Пустая позиция заполняется
   * сама; `replace=1` — вписать новое число поверх уже стоящего.
   */
  @Post(':idOrder/cloud-photos')
  @HttpCode(200)
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  countCloudPhotos(
    @Param('idOrder') idOrder: string,
    @Query('replace') replace?: string,
  ) {
    return this.cloudPhotos.recount(idOrder, { replace: replace === '1' });
  }

  @Patch('items/:idItem')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  updateItemOrder(
    @Param('idItem') idItem: string,
    @Body() dto: DtoUpdateItemOrder,
  ) {
    return this.orderItemService.updateItemOrder(idItem, dto);
  }

  @Delete('items/:idItem')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  deleteItemOrder(@Param('idItem') idItem: string) {
    return this.orderItemService.deleteItemOrder(idItem);
  }

  @Post(':idOrder/tshirt-items')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  addTshirtItem(
    @Param('idOrder') idOrder: string,
    @Body() dto: DtoCreateTshirtItem,
  ) {
    return this.tshirtItemService.addTshirtItem(idOrder, dto);
  }

  @Patch('tshirt-items/:idItem')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  updateTshirtItem(
    @Param('idItem') idItem: string,
    @Body() dto: DtoUpdateTshirtItem,
  ) {
    return this.tshirtItemService.updateTshirtItem(idItem, dto);
  }

  @Delete('tshirt-items/:idItem')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  deleteTshirtItem(@Param('idItem') idItem: string) {
    return this.tshirtItemService.deleteTshirtItem(idItem);
  }

  @Post(':idOrder/canvas-items')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  addCanvasItem(
    @Param('idOrder') idOrder: string,
    @Body() dto: DtoCreateCanvasItem,
  ) {
    return this.canvasItemService.addCanvasItem(idOrder, dto);
  }

  @Patch('canvas-items/:idItem')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  updateCanvasItem(
    @Param('idItem') idItem: string,
    @Body() dto: DtoUpdateCanvasItem,
  ) {
    return this.canvasItemService.updateCanvasItem(idItem, dto);
  }

  @Delete('canvas-items/:idItem')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  deleteCanvasItem(@Param('idItem') idItem: string) {
    return this.canvasItemService.deleteCanvasItem(idItem);
  }

  // ── Both roles: read orders + items, update status ─────────────────────────

  @Get()
  getAllOrders(
    @Query() query: DtoAllOrdersforQuery,
    @CurrentUser() me: RequestUser,
  ) {
    return this.orderPhotoService.getAllOrders(query, me.id, me.role);
  }

  @Get('stats')
  getOrderStats(
    @Query() query: DtoAllOrdersforQuery,
    @CurrentUser() me: RequestUser,
  ) {
    return this.orderPhotoService.getOrderStats(query, me.id, me.role);
  }

  /**
   * Загрузка по исполнителям для отбора в списке заказов.
   *
   * Исполнителю не отдаём: это сводка по всей команде, а он видит только свои
   * заказы. Отдельный эндпоинт, а не список пользователей, потому что /users
   * доступен только администратору, а отбор нужен и менеджеру по оформлению.
   */
  @Get('executor-workload')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  getExecutorWorkload(@Query() query: DtoAllOrdersforQuery) {
    return this.orderPhotoService.getExecutorWorkload(query);
  }

  @Get('items/:idItem')
  getItemById(@Param('idItem') idItem: string, @CurrentUser() me: RequestUser) {
    return this.orderItemService.getItemById(idItem, me.id, me.role);
  }

  @Get('tshirt-items/:idItem')
  getTshirtItem(
    @Param('idItem') idItem: string,
    @CurrentUser() me: RequestUser,
  ) {
    return this.tshirtItemService.getTshirtItem(idItem, me.id, me.role);
  }

  @Get('canvas-items/:idItem')
  getCanvasItem(
    @Param('idItem') idItem: string,
    @CurrentUser() me: RequestUser,
  ) {
    return this.canvasItemService.getCanvasItem(idItem, me.id, me.role);
  }

  /**
   * Заказывал ли этот клиент раньше и был ли уже отзыв — плашка в
   * карточке заказа. Видны чужие заказы, поэтому только админ и менеджер.
   */
  @Get(':idOrder/client-history')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  getClientHistory(@Param('idOrder') idOrder: string) {
    return this.clientHistory.forOrder(idOrder);
  }

  @Get(':idOrder')
  getOrderById(
    @Param('idOrder') idOrder: string,
    @CurrentUser() me: RequestUser,
  ) {
    return this.orderPhotoService.getOrderById(idOrder, me.id, me.role);
  }

  @Patch(':idOrder/status')
  updateStatusOrder(
    @Param('idOrder') idOrder: string,
    @Body() dto: UpdateStatus,
    @CurrentUser() me: RequestUser,
  ) {
    return this.orderPhotoService.updateStatusOrder(
      idOrder,
      dto,
      me.id,
      me.role,
    );
  }

  /**
   * Указать фактическую дату оплаты заказу, который уже оплачен, но даты
   * не имеет (работа D1). Только администратор и только один раз: это
   * сообщение известного факта, а не правка финансовой истории.
   */
  @Patch(':idOrder/paid-at')
  @Roles(EnumRole.ADMIN)
  setClientPaidAt(
    @Param('idOrder') idOrder: string,
    @Body() dto: SetClientPaidAt,
  ) {
    return this.orderPhotoService.setClientPaidAt(idOrder, dto.clientPaidAt);
  }

  @Post(':idOrder/send-tshirt-telegram')
  @Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
  sendTshirtTelegram(
    @Param('idOrder') idOrder: string,
    @CurrentUser() me: RequestUser,
  ) {
    return this.orderPhotoService.dispatchTshirtToPartner(
      idOrder,
      me.id,
      me.role,
    );
  }
}
