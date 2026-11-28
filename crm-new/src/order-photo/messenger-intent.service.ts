import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { attributionFromLead } from './lead-attribution';
import {
  ATTRIBUTION_FIELDS,
  attributionPatch,
  isSiteCode,
  parseSiteCode,
} from './site-code';
import type { DtoMessengerIntent } from './dto/messenger-intent.dto';

/** Код старше этого к заказу не привязывается: человек уже не тот визит. */
const MAX_CODE_AGE_DAYS = 60;

@Injectable()
export class MessengerIntentService {
  private readonly logger = new Logger(MessengerIntentService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Сайт: человек нажал «Написать». Повтор того же кода — не ошибка. */
  async record(dto: DtoMessengerIntent): Promise<{ code: string }> {
    const code = dto.code.trim().toUpperCase();
    if (!isSiteCode(code)) throw new BadRequestException('Некорректный код.');
    const a = attributionFromLead(dto);
    try {
      await this.prisma.messengerIntent.create({
        data: {
          code,
          channel: dto.channel,
          product: dto.product?.trim() ?? '',
          ...a,
        },
      });
    } catch (error) {
      if ((error as { code?: string }).code !== 'P2002') throw error;
      // Тот же код второй раз — человек нажал кнопку повторно в том же
      // визите. Первая запись уже есть, этого достаточно.
    }
    return { code };
  }

  /**
   * Менеджер вписал код в заказ: дописываем атрибуцию в пустые поля и
   * отмечаем код использованным. Принимает код, «код: …» или всё первое
   * сообщение клиента.
   */
  async linkToOrder(idOrder: string, input: string) {
    const code = parseSiteCode(input);
    if (!code)
      throw new BadRequestException(
        'Код не найден. Это пять знаков из сообщения клиента, например K7M2H.',
      );
    const [order, intent] = await Promise.all([
      this.prisma.orderPhoto.findUnique({ where: { id: idOrder } }),
      this.prisma.messengerIntent.findUnique({ where: { code } }),
    ]);
    if (!order) throw new NotFoundException('Заказ не найден.');
    if (!intent)
      throw new NotFoundException(
        `Код ${code} не найден: проверьте знаки или клиент писал не с сайта.`,
      );
    if (intent.orderId && intent.orderId !== idOrder)
      throw new ConflictException(`Код ${code} уже привязан к другому заказу.`);
    const ageDays = (Date.now() - intent.createdAt.getTime()) / 86_400_000;
    if (ageDays > MAX_CODE_AGE_DAYS)
      throw new BadRequestException(
        `Код ${code} старше ${MAX_CODE_AGE_DAYS} дней — к заказу не привязывается.`,
      );

    const pick = (row: Record<string, unknown>) =>
      Object.fromEntries(
        ATTRIBUTION_FIELDS.map((f) => [f, (row[f] as string | null) ?? null]),
      );
    const patch = attributionPatch(pick(order), pick(intent));

    const [updated] = await this.prisma.$transaction([
      this.prisma.orderPhoto.update({
        where: { id: idOrder },
        data: patch,
        include: {
          items: true,
          tshirtItems: true,
          canvasItems: true,
          executor: { select: { id: true, username: true } },
        },
      }),
      this.prisma.messengerIntent.update({
        where: { code },
        data: { orderId: idOrder, linkedAt: intent.linkedAt ?? new Date() },
      }),
    ]);
    this.logger.log(
      `Заказ ${order.numberOrder}: привязан код ${code} (${intent.channel}), дописано полей: ${Object.keys(patch).length}`,
    );
    return updated;
  }
}
