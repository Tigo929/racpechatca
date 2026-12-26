import { EnumStatus } from 'src/generated/prisma/enums';
import type { PrismaService } from 'src/prisma/prisma.service';
import {
  PartnerActionService,
  partnerActionStatus,
} from './partner-action.service';
import type { TelegramStickerLinkService } from './telegram-sticker-link.service';
import type { TelegramService } from './telegram.service';

/** Кнопка в Telegram и портал исполнителя меняют заявку одним и тем же кодом. */
describe('действие исполнителя', () => {
  function build(edit = jest.fn().mockResolvedValue(true)) {
    const history = jest.fn();
    const update = jest.fn().mockResolvedValue({
      id: 'order-1',
      numberOrder: '20261225-356',
      sourceRevision: 3,
      executorSentAt: new Date(),
      createdAt: new Date(),
      partnerTgChatId: '-100',
      partnerTgMessageId: 77,
      tshirtItems: [
        {
          color: 'Чёрный',
          size: 'M',
          quantity: 1,
          printLocation: 'BACK',
          printType: 'DTF',
          pricePosition: 1200,
          designCost: 0,
          thermalCost: 70,
          blankCost: 260,
          clientItem: false,
        },
      ],
      items: [],
    });
    const outbox = jest.fn();
    const service = new PartnerActionService(
      {
        $transaction: (steps: unknown[]) => Promise.all(steps),
        statusHistory: { create: history },
        orderPhoto: { update },
        partnerSettings: {
          findFirst: () => Promise.resolve({ partnerRateBasisPoints: 3000 }),
        },
        gulianOutbox: { create: outbox },
      } as unknown as PrismaService,
      { editMessageCaption: edit } as unknown as TelegramService,
      {
        buildStickerUrl: () => 'https://crm/sticker.pdf',
      } as unknown as TelegramStickerLinkService,
    );
    return { service, history, update, outbox, edit };
  }

  const order = { id: 'order-1', status: EnumStatus.SENT };
  const message = { chatId: '-100', messageId: 77 };

  it('статус, история, CRM исполнителя и подпись меняются вместе', async () => {
    const { service, history, update, outbox, edit } = build();

    await expect(
      service.apply(order, 'printed', 'partner-portal', message),
    ).resolves.toBe('PRINTED');

    expect(history).toHaveBeenCalledWith({
      data: {
        orderId: 'order-1',
        fromStatus: 'SENT',
        toStatus: 'PRINTED',
        changedBy: 'partner-portal',
      },
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'PRINTED' }) as unknown,
      }),
    );
    expect(outbox).toHaveBeenCalledWith({
      data: expect.objectContaining({
        payloadJson: expect.objectContaining({
          productionStatus: 'in_progress',
          totalPayoutAmountKopecks: 26100,
        }) as unknown,
      }) as unknown,
    });
    expect(edit).toHaveBeenCalledWith(
      '-100',
      77,
      expect.stringContaining('🖨️ Напечатано'),
      expect.anything(),
    );
  });

  it('Telegram не ответил — статус всё равно сохранён', async () => {
    const { service } = build(jest.fn().mockRejectedValue(new Error('сеть')));
    await expect(
      service.apply(order, 'ready', 'partner-portal', message),
    ).resolves.toBe('READY');
  });

  it('незнакомое действие статуса не имеет', () => {
    expect(partnerActionStatus('not_ready')).toBe('IN_PROGRESS');
    expect(partnerActionStatus('toString')).toBeNull();
  });
});
