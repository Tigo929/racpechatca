import { PrismaService } from 'src/prisma/prisma.service';
import { OzonMainPhotoMarkService } from './ozon-main-photo-mark.service';

function build() {
  const table = {
    findMany: jest
      .fn()
      .mockResolvedValue([
        {
          offerId: 'cat-1-1-black-M',
          createdAt: new Date('2026-12-28T00:00:00Z'),
        },
      ]),
    createMany: jest.fn().mockResolvedValue({ count: 2 }),
    deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const service = new OzonMainPhotoMarkService({
    ozonMainPhotoMark: table,
  } as unknown as PrismaService);
  return { service, table };
}

describe('отметка «главное фото заменено»', () => {
  it('ставится на каждый артикул и не переписывает прежние', async () => {
    const { service, table } = build();
    await service.set('acc', ['a-black-S', 'a-black-M'], true, 'user');
    expect(table.createMany).toHaveBeenCalledWith({
      data: [
        {
          marketplaceAccountId: 'acc',
          offerId: 'a-black-S',
          markedById: 'user',
        },
        {
          marketplaceAccountId: 'acc',
          offerId: 'a-black-M',
          markedById: 'user',
        },
      ],
      skipDuplicates: true,
    });
  });

  it('снимается только у названных артикулов своего кабинета', async () => {
    const { service, table } = build();
    await service.set('acc', ['a-black-S'], false, null);
    expect(table.deleteMany).toHaveBeenCalledWith({
      where: { marketplaceAccountId: 'acc', offerId: { in: ['a-black-S'] } },
    });
    expect(table.createMany).not.toHaveBeenCalled();
  });

  it('список отдаёт артикул и дату', async () => {
    const { service } = build();
    expect(await service.list('acc')).toEqual([
      { offerId: 'cat-1-1-black-M', markedAt: '2026-12-28T00:00:00.000Z' },
    ]);
  });
});
