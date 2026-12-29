import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Post,
  Query,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { OrderPhotoService } from './order-photo.service';
import { DtoCreateLead } from './dto/create-lead.dto';
import { DtoPhotosShortfall } from './dto/photos-shortfall.dto';
import { DtoPhotosFolder, DtoPhotosOrderNumber } from './dto/photos-folder.dto';
import { SiteLeadTokenGuard } from './site-lead-token.guard';
import { ClientGreetingService } from './client-greeting.service';
import { isGreetingStatus } from './client-greeting';
import { ClientDraftService, isDraftStatus } from './client-draft.service';
import { ClientReviewService } from './client-review.service';
import { ClientMaxService } from './client-max.service';
import { isMaxMarkStatus, isMaxMessageKind } from './max-chat';
import { ArrivalNoticeService } from './arrival-notice.service';
import { ShippedNoticeService } from './shipped-notice.service';
import { MarketplaceArrivalService } from './marketplace-arrival.service';
import {
  isTgContactStatus,
  TelegramContactsService,
} from './telegram-contacts.service';
import { ClientReplyService } from './client-reply.service';
import { ClientInvoiceService } from './client-invoice.service';
import { ChannelPostService } from 'src/telegram/channel-post.service';
import { PrintStartedService } from './print-started.service';
import { isOrderNumber } from './print-started';

/**
 * Публичный контроллер для заявок с лендинга.
 * НЕ защищён JWT — сюда шлёт сервер сайта без пользовательской авторизации.
 * Защита: машинный токен + подпись тела (см. SiteLeadTokenGuard).
 *
 * Лимит намеренно щедрый. Заявки идут с ОДНОГО IP — сервера сайта, поэтому
 * лимит по IP не отсекает спамера (его отсекает токен), зато при пяти запросах
 * в минуту резал бы настоящие заказы в час пик: ретраи сайта укладываются в
 * пару секунд и такой отказ не переживут — заявка потеряется. Оставляем потолок
 * как страховку на случай утечки токена.
 */
// ThrottlerGuard здесь не указан: он подключён глобально в AppModule, а
// повторное указание считало бы один запрос дважды.
@Controller('order-photo')
@UseGuards(SiteLeadTokenGuard)
@UsePipes(
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    transformOptions: { enableImplicitConversion: true },
  }),
)
@Throttle({ default: { ttl: 60_000, limit: 60 } })
export class LeadController {
  constructor(
    private readonly orderPhotoService: OrderPhotoService,
    private readonly greeting: ClientGreetingService,
    private readonly draft: ClientDraftService,
    private readonly clientReview: ClientReviewService,
    private readonly clientMax: ClientMaxService,
    private readonly arrivalNotice: ArrivalNoticeService,
    private readonly marketplaceArrival: MarketplaceArrivalService,
    private readonly shippedNotice: ShippedNoticeService,
    private readonly tgContacts: TelegramContactsService,
    private readonly clientReply: ClientReplyService,
    private readonly clientInvoice: ClientInvoiceService,
    private readonly channelPosts: ChannelPostService,
    private readonly printStarted: PrintStartedService,
  ) {}

  /** Утилита печати отправила папку заказа на принтеры (print-started.ts). */
  @Post('print-started')
  @HttpCode(200)
  async markPrintStarted(@Body() body: { numberOrder?: string }) {
    const numberOrder = (body.numberOrder ?? '').trim();
    if (!isOrderNumber(numberOrder)) {
      throw new BadRequestException('Не указан номер заказа.');
    }
    return { ok: true, ...(await this.printStarted.started(numberOrder)) };
  }

  @Post('lead')
  @HttpCode(201)
  async createLead(@Body() dto: DtoCreateLead) {
    const order = await this.orderPhotoService.createLead(dto);
    return { ok: true, numberOrder: order.numberOrder };
  }

  /**
   * Сайт заметил, что фотографии заказа доехали не все.
   *
   * Файлы грузит браузер клиента: закрыл вкладку, ушёл в другое
   * приложение, потерял сеть — хвост не доехал. Заявка при этом давно у
   * нас, и карточка показывает полный тираж. Раньше правда всплывала у
   * печатника, когда в архиве оказывалась половина заказа.
   *
   * Отвечаем «принято» даже на неизвестную папку: сайт отмечает у себя,
   * что сообщил, и повторять ему незачем. Нераспознанный номер — наша
   * забота, она уходит в лог, а не обратно на сайт бесконечным повтором.
   */
  /**
   * Как называется заказ, заведённый по этой папке загрузки.
   *
   * Сайт держит фотографии в папке со случайным номером, а на Диске
   * владельца они должны лечь в папку с номером заказа — по нему их и
   * ищут. Номер присваиваем мы, поэтому спрашивают у нас.
   */
  @Post('photos-order-number')
  @HttpCode(200)
  async photosOrderNumber(@Body() dto: DtoPhotosOrderNumber) {
    const numberOrder = await this.orderPhotoService.orderNumberByUpload(
      dto.uploadId,
    );
    if (!numberOrder) {
      throw new NotFoundException('Заказ по этой папке не найден');
    }
    return { numberOrder };
  }

  /** Фотографии заказа выгружены на Диск — записываем, куда именно. */
  @Post('photos-folder')
  @HttpCode(200)
  async photosFolder(@Body() dto: DtoPhotosFolder) {
    await this.orderPhotoService.recordPhotosFolder(dto);
    return { ok: true };
  }

  @Post('photos-shortfall')
  @HttpCode(200)
  async photosShortfall(@Body() dto: DtoPhotosShortfall) {
    await this.orderPhotoService.reportPhotosShortfall(dto);
    return { ok: true };
  }

  /*
   * Очередь первых сообщений клиентам.
   *
   * Тот же guard, что и у приёма заявок: это тот же доверенный контур —
   * наши же процессы на нашем сервере. Второй токен пришлось бы отдельно
   * заводить, хранить и не забывать менять, а защищает он ровно то же самое.
   *
   * Наружу отдаётся минимум: никнейм, имя и номер заказа. Телефон, сумма
   * и состав заказа воркеру не нужны — значит, и знать он их не должен.
   */
  @Get('greeting/pending')
  async pendingGreetings(@Query('limit') limit?: string) {
    const parsed = Number.parseInt(limit ?? '20', 10);
    return {
      items: await this.greeting.pending(Number.isFinite(parsed) ? parsed : 20),
    };
  }

  @Post('greeting/mark')
  @HttpCode(200)
  async markGreeting(@Body() body: { id?: string; status?: string }) {
    const id = (body.id ?? '').trim();
    const status = (body.status ?? '').trim();
    if (!id) throw new BadRequestException('Не указан заказ.');
    if (!isGreetingStatus(status)) {
      throw new BadRequestException(`Неизвестный итог: ${status}`);
    }
    await this.greeting.mark(id, status);
    return { ok: true };
  }

  /*
   * Очередь черновиков: тексты, которые надо положить в поле ввода чата,
   * не отправляя. Тот же доверенный контур, что и у приветствий, — наши
   * процессы на нашем сервере.
   */
  @Get('draft/pending')
  async pendingDrafts(@Query('limit') limit?: string) {
    const parsed = Number.parseInt(limit ?? '10', 10);
    return {
      items: await this.draft.pending(Number.isFinite(parsed) ? parsed : 10),
    };
  }

  @Post('draft/mark')
  @HttpCode(200)
  async markDraft(@Body() body: { id?: string; status?: string }) {
    const id = (body.id ?? '').trim();
    const status = (body.status ?? '').trim();
    if (!id) throw new BadRequestException('Не указан заказ.');
    if (!isDraftStatus(status)) {
      throw new BadRequestException(`Неизвестный итог: ${status}`);
    }
    await this.draft.mark(id, status);
    return { ok: true };
  }

  /*
   * Очередь просьб об отзыве, которые уходят клиенту сами.
   *
   * Тот же доверенный контур, что у приветствий и черновиков. Отдаётся
   * минимум: номер заказа, никнейм и готовый текст — ни суммы, ни состава,
   * ни телефона воркеру для этого не нужно.
   */
  @Get('review/pending')
  async pendingReviewRequests(@Query('limit') limit?: string) {
    const parsed = Number.parseInt(limit ?? '5', 10);
    return {
      items: await this.clientReview.pending(
        Number.isFinite(parsed) ? parsed : 5,
      ),
    };
  }

  @Post('review/mark')
  @HttpCode(200)
  async markReviewRequest(@Body() body: { id?: string; status?: string }) {
    const id = (body.id ?? '').trim();
    const status = (body.status ?? '').trim();
    if (!id) throw new BadRequestException('Не указан заказ.');
    // Итоги те же, что у приветствий: это одна и та же отправка одним и тем
    // же аккаунтом, и второй список отказов разошёлся бы с первым.
    if (!isGreetingStatus(status)) {
      throw new BadRequestException(`Неизвестный итог: ${status}`);
    }
    await this.clientReview.mark(id, status);
    return { ok: true };
  }

  /**
   * Очередь сообщений клиентам MAX: приветствие заявке, «готово», просьба
   * об отзыве. Бота у MAX нет — отправляют руками из web.max.ru по команде
   * владельца, а сюда возвращают итог (и найденный адрес чата).
   */
  @Get('max/pending')
  async pendingMaxMessages() {
    return { items: await this.clientMax.pending() };
  }

  @Post('max/mark')
  @HttpCode(200)
  async markMaxMessage(
    @Body()
    body: {
      id?: string;
      kind?: string;
      status?: string;
      chatUrl?: string;
    },
  ) {
    const id = (body.id ?? '').trim();
    const kind = (body.kind ?? '').trim();
    const status = (body.status ?? '').trim();
    if (!id) throw new BadRequestException('Не указан заказ.');
    if (!isMaxMessageKind(kind)) {
      throw new BadRequestException(`Неизвестный повод: ${kind}`);
    }
    if (!isMaxMarkStatus(status)) {
      throw new BadRequestException(`Неизвестный итог: ${status}`);
    }
    const result = await this.clientMax.mark(
      id,
      kind,
      status,
      body.chatUrl?.trim() || null,
    );
    return { ok: true, ...result };
  }

  /*
   * «Заказ прибыл в пункт Ozon» — клиенту в Telegram, тем же воркером.
   * Отдаётся номер заказа, ник и готовый текст.
   */
  /**
   * Посты для Telegram-канала: greeter забирает одобренные владельцем
   * и публикует их аккаунтом, который владеет каналом.
   */
  @Get('channel-posts/pending')
  async pendingChannelPosts(@Query('limit') limit?: string) {
    const parsed = Number.parseInt(limit ?? '1', 10);
    return {
      items: await this.channelPosts.pending(
        Number.isFinite(parsed) ? parsed : 1,
      ),
    };
  }

  @Post('channel-posts/mark')
  @HttpCode(200)
  async markChannelPost(
    @Body()
    body: {
      id?: string;
      status?: string;
      messageId?: number;
      error?: string;
    },
  ) {
    const id = (body.id ?? '').trim();
    if (!id) throw new BadRequestException('Не указан пост.');
    if (body.status !== 'posted' && body.status !== 'failed') {
      throw new BadRequestException('Неизвестный итог публикации.');
    }
    await this.channelPosts.mark(id, body.status, body.messageId, body.error);
    return { ok: true };
  }

  @Get('arrival/pending')
  async pendingArrivalNotices(@Query('limit') limit?: string) {
    const parsed = Number.parseInt(limit ?? '5', 10);
    const max = Number.isFinite(parsed) ? parsed : 5;
    // Свои посылки и покупатели Ozon — одной очередью: для воркера это
    // одинаковые «ник и текст».
    const own = await this.arrivalNotice.pending(max);
    const ozon = await this.marketplaceArrival.pending(max - own.length);
    return { items: [...own, ...ozon] };
  }

  @Post('arrival/mark')
  @HttpCode(200)
  async markArrivalNotice(@Body() body: { id?: string; status?: string }) {
    const id = (body.id ?? '').trim();
    const status = (body.status ?? '').trim();
    if (!id) throw new BadRequestException('Не указан заказ.');
    if (!isGreetingStatus(status)) {
      throw new BadRequestException(`Неизвестный итог: ${status}`);
    }
    if (!(await this.marketplaceArrival.mark(id, status))) {
      await this.arrivalNotice.mark(id, status);
    }
    return { ok: true };
  }

  /*
   * «Заказ отгружен — едет в пункт Ozon» (07.12.2026): Ozon принял посылку,
   * клиенту — плановая дата и как следить. Отправляет greeter.
   */
  @Get('shipped/pending')
  async pendingShippedNotices(@Query('limit') limit?: string) {
    const parsed = Number.parseInt(limit ?? '5', 10);
    return {
      items: await this.shippedNotice.pending(
        Number.isFinite(parsed) ? parsed : 5,
      ),
    };
  }

  @Post('shipped/mark')
  @HttpCode(200)
  async markShippedNotice(@Body() body: { id?: string; status?: string }) {
    const id = (body.id ?? '').trim();
    const status = (body.status ?? '').trim();
    if (!id) throw new BadRequestException('Не указан заказ.');
    if (!isGreetingStatus(status)) {
      throw new BadRequestException(`Неизвестный итог: ${status}`);
    }
    await this.shippedNotice.mark(id, status);
    return { ok: true };
  }

  /*
   * Клиенты — в контакты Telegram-аккаунта greeter (01.12.2026).
   * Отдаётся ник или телефон и имя контакта.
   */
  @Get('tg-contacts/pending')
  async pendingTgContacts(@Query('limit') limit?: string) {
    const parsed = Number.parseInt(limit ?? '1', 10);
    return {
      items: await this.tgContacts.pending(
        Number.isFinite(parsed) ? parsed : 1,
      ),
    };
  }

  @Post('tg-contacts/mark')
  @HttpCode(200)
  async markTgContact(@Body() body: { id?: string; status?: string }) {
    const id = (body.id ?? '').trim();
    const status = (body.status ?? '').trim();
    if (!id) throw new BadRequestException('Не указан контакт.');
    if (!isTgContactStatus(status)) {
      throw new BadRequestException(`Неизвестный итог: ${status}`);
    }
    await this.tgContacts.mark(id, status);
    return { ok: true };
  }

  /*
   * Ответ клиента на приветствие.
   *
   * Воркер читает диалоги, которым мы написали и ждём ответа, и приносит
   * сюда первый ответ клиента. Решение «согласие или разговор» принимает
   * CRM: правило одно на проект, и держать его в воркере значило бы
   * чинить деньги в двух местах.
   */
  @Get('reply/pending')
  async pendingReplies(@Query('limit') limit?: string) {
    const parsed = Number.parseInt(limit ?? '10', 10);
    return {
      items: await this.clientReply.pending(
        Number.isFinite(parsed) ? parsed : 10,
      ),
    };
  }

  @Post('reply')
  @HttpCode(200)
  async acceptReply(@Body() body: { id?: string; text?: string }) {
    const id = (body.id ?? '').trim();
    const text = body.text ?? '';
    if (!id) throw new BadRequestException('Не указан заказ.');
    if (!text.trim()) throw new BadRequestException('Пустой ответ.');
    return this.clientReply.accept(id, text);
  }

  /*
   * Очередь счетов: подтверждение заказа клиенту, который сказал «да».
   *
   * Отдаётся готовый текст — собранный CRM, тот же, что менеджер копирует
   * из карточки. Воркер только отправляет и отчитывается.
   */
  @Get('invoice/pending')
  async pendingInvoices(@Query('limit') limit?: string) {
    const parsed = Number.parseInt(limit ?? '5', 10);
    return {
      items: await this.clientInvoice.pending(
        Number.isFinite(parsed) ? parsed : 5,
      ),
    };
  }

  @Post('invoice/mark')
  @HttpCode(200)
  async markInvoice(@Body() body: { id?: string; status?: string }) {
    const id = (body.id ?? '').trim();
    const status = (body.status ?? '').trim();
    if (!id) throw new BadRequestException('Не указан заказ.');
    // Итоги те же, что у приветствий: одна и та же отправка одним и тем же
    // аккаунтом, и второй список отказов разошёлся бы с первым.
    if (!isGreetingStatus(status)) {
      throw new BadRequestException(`Неизвестный итог: ${status}`);
    }
    await this.clientInvoice.mark(id, status);
    return { ok: true };
  }
}
