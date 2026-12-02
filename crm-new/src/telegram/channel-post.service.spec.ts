import { ChannelPostService, previewText } from './channel-post.service';

function build(post: Record<string, unknown> | null = { id: 'p1', status: 'PREVIEW_SENT', text: 't', imageUrls: [] }) {
  const update = jest.fn().mockResolvedValue({});
  const prisma = {
    channelPost: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(post),
      update,
    },
  };
  const telegram = {
    sendMessage: jest.fn().mockResolvedValue(true),
    answerCallbackQuery: jest.fn().mockResolvedValue(true),
    editMessageReplyMarkup: jest.fn().mockResolvedValue(true),
    sendToOwner: jest.fn().mockResolvedValue(true),
  };
  const config = { get: () => '42' };
  const service = new ChannelPostService(prisma as never, telegram as never, config as never);
  return { service, prisma, telegram, update };
}

describe('посты в Telegram-канал с одобрением владельца', () => {
  it('«Опубликовать» от владельца — пост одобрен', async () => {
    const { service, update } = build();
    await service.handleCallback({ id: 'c', data: 'chpost:p1:ok', from: { id: 42 } });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'APPROVED' }) }),
    );
  });

  it('нажал не владелец — ничего не меняется', async () => {
    const { service, update, telegram } = build();
    await service.handleCallback({ id: 'c', data: 'chpost:p1:ok', from: { id: 7 } });
    expect(update).not.toHaveBeenCalled();
    expect(telegram.answerCallbackQuery).toHaveBeenCalled();
  });

  it('уже опубликованный пост второй раз не одобрить', async () => {
    const { service, update } = build({ id: 'p1', status: 'POSTED', text: 't', imageUrls: [] });
    await service.handleCallback({ id: 'c', data: 'chpost:p1:ok', from: { id: 42 } });
    expect(update).not.toHaveBeenCalled();
  });

  it('превью показывает текст и картинки', () => {
    const text = previewText({ text: 'Привет', imageUrls: ['https://x/1.jpg'] });
    expect(text).toContain('Привет');
    expect(text).toContain('https://x/1.jpg');
  });
});
