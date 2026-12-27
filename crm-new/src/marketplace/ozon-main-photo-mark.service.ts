import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';

export interface OzonMainPhotoMarkView {
  offerId: string;
  markedAt: string;
}

/**
 * Отметки «главное фото в Ozon заменено».
 *
 * По каждому артикулу, а не по принту: у принта два цвета и пять размеров,
 * и Ozon может принять фото у одного размера, а у другого отклонить.
 * Это наша рабочая пометка — само фото в Ozon она не меняет.
 */
@Injectable()
export class OzonMainPhotoMarkService {
  constructor(private readonly prisma: PrismaService) {}

  async list(accountId: string): Promise<OzonMainPhotoMarkView[]> {
    const rows = await this.prisma.ozonMainPhotoMark.findMany({
      where: { marketplaceAccountId: accountId },
      select: { offerId: true, createdAt: true },
      orderBy: { offerId: 'asc' },
    });
    return rows.map((row) => ({
      offerId: row.offerId,
      markedAt: row.createdAt.toISOString(),
    }));
  }

  async set(
    accountId: string,
    offerIds: string[],
    done: boolean,
    userId: string | null,
  ): Promise<{ count: number }> {
    if (!done) {
      return this.prisma.ozonMainPhotoMark.deleteMany({
        where: { marketplaceAccountId: accountId, offerId: { in: offerIds } },
      });
    }
    // Повтор не переписывает дату первой отметки.
    return this.prisma.ozonMainPhotoMark.createMany({
      data: offerIds.map((offerId) => ({
        marketplaceAccountId: accountId,
        offerId,
        markedById: userId,
      })),
      skipDuplicates: true,
    });
  }
}
