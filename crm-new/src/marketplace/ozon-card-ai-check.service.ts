import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';

/** Отметка в чек-листе: какая карточка и когда её отметили. */
export interface OzonCardAiCheckView {
  code: string;
  checkedAt: string;
}

export interface OzonCardAiCheckResult {
  code: string;
  done: boolean;
  checkedAt: string | null;
}

/**
 * Код карточки в том виде, в каком его храним.
 *
 * Только обрезка пробелов, без смены регистра: в кабинете живут и `papa-…`,
 * и `ПАПА-…` — это разные карточки, и склеивать их нельзя.
 */
export function normalizeCardCode(code: string): string {
  return code.trim();
}

/**
 * Чек-лист «карточка обработана ИИ».
 *
 * Отметки хранятся у нас, а не в Ozon: это рабочая пометка владельца, а не
 * свойство товара. Повторная галочка ничего не меняет — дата остаётся
 * первой, чтобы двойной щелчок не переписывал, когда карточку обработали.
 */
@Injectable()
export class OzonCardAiCheckService {
  constructor(private readonly prisma: PrismaService) {}

  async list(accountId: string): Promise<OzonCardAiCheckView[]> {
    const rows = await this.prisma.ozonCardAiCheck.findMany({
      where: { marketplaceAccountId: accountId },
      select: { code: true, createdAt: true },
      orderBy: { code: 'asc' },
    });
    return rows.map((row) => ({
      code: row.code,
      checkedAt: row.createdAt.toISOString(),
    }));
  }

  async set(
    accountId: string,
    code: string,
    done: boolean,
    userId: string | null,
  ): Promise<OzonCardAiCheckResult> {
    const key = normalizeCardCode(code);
    if (!key) throw new BadRequestException('Не указана карточка.');

    if (!done) {
      await this.prisma.ozonCardAiCheck.deleteMany({
        where: { marketplaceAccountId: accountId, code: key },
      });
      return { code: key, done: false, checkedAt: null };
    }

    const row = await this.prisma.ozonCardAiCheck.upsert({
      where: {
        marketplaceAccountId_code: {
          marketplaceAccountId: accountId,
          code: key,
        },
      },
      create: {
        marketplaceAccountId: accountId,
        code: key,
        checkedById: userId,
      },
      update: {},
      select: { createdAt: true },
    });
    return { code: key, done: true, checkedAt: row.createdAt.toISOString() };
  }
}
