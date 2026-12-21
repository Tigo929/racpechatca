import { BadRequestException } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { OzonCardAiCheckService } from './ozon-card-ai-check.service';

/**
 * Чек-лист «карточка обработана ИИ»: галочка ставится, снимается, повтор
 * не переписывает дату, а разные кабинеты и регистр артикула не путаются.
 * Хранилище — настоящая таблица в памяти, а не набор заглушек на ответы:
 * так проверяется именно то, что останется в базе.
 */

const ACCOUNT = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';

interface Row {
  marketplaceAccountId: string;
  code: string;
  checkedById: string | null;
  createdAt: Date;
}

function createPrisma() {
  const rows: Row[] = [];
  let clock = Date.parse('2026-12-22T09:00:00Z');
  const prisma = {
    ozonCardAiCheck: {
      findMany: jest.fn(
        ({ where }: { where: { marketplaceAccountId: string } }) =>
          Promise.resolve(
            rows
              .filter(
                (r) => r.marketplaceAccountId === where.marketplaceAccountId,
              )
              .sort((a, b) => a.code.localeCompare(b.code)),
          ),
      ),
      upsert: jest.fn(
        ({
          where,
          create,
        }: {
          where: {
            marketplaceAccountId_code: {
              marketplaceAccountId: string;
              code: string;
            };
          };
          create: Omit<Row, 'createdAt'>;
        }) => {
          const key = where.marketplaceAccountId_code;
          let row = rows.find(
            (r) =>
              r.marketplaceAccountId === key.marketplaceAccountId &&
              r.code === key.code,
          );
          if (!row) {
            clock += 60_000;
            row = { ...create, createdAt: new Date(clock) };
            rows.push(row);
          }
          return Promise.resolve(row);
        },
      ),
      deleteMany: jest.fn(
        ({
          where,
        }: {
          where: { marketplaceAccountId: string; code: string };
        }) => {
          const before = rows.length;
          for (let i = rows.length - 1; i >= 0; i--) {
            const r = rows[i];
            if (
              r.marketplaceAccountId === where.marketplaceAccountId &&
              r.code === where.code
            ) {
              rows.splice(i, 1);
            }
          }
          return Promise.resolve({ count: before - rows.length });
        },
      ),
    },
  };
  return { prisma, rows };
}

function build() {
  const { prisma, rows } = createPrisma();
  return {
    service: new OzonCardAiCheckService(prisma as unknown as PrismaService),
    rows,
  };
}

describe('чек-лист «обработано ИИ»', () => {
  it('галочка появляется в списке с датой и автором', async () => {
    const { service, rows } = build();
    const result = await service.set(ACCOUNT, 'pantera-5', true, 'user-1');

    expect(result).toEqual({
      code: 'pantera-5',
      done: true,
      checkedAt: '2026-12-22T09:01:00.000Z',
    });
    expect(rows[0]?.checkedById).toBe('user-1');
    expect(await service.list(ACCOUNT)).toEqual([
      { code: 'pantera-5', checkedAt: '2026-12-22T09:01:00.000Z' },
    ]);
  });

  it('повторная галочка не переписывает дату первой', async () => {
    const { service } = build();
    await service.set(ACCOUNT, 'eyes', true, null);
    const again = await service.set(ACCOUNT, 'eyes', true, null);

    expect(again.checkedAt).toBe('2026-12-22T09:01:00.000Z');
    expect(await service.list(ACCOUNT)).toHaveLength(1);
  });

  it('снятая галочка убирает карточку из списка', async () => {
    const { service } = build();
    await service.set(ACCOUNT, 'mem-1', true, null);
    const off = await service.set(ACCOUNT, 'mem-1', false, null);

    expect(off).toEqual({ code: 'mem-1', done: false, checkedAt: null });
    expect(await service.list(ACCOUNT)).toEqual([]);
  });

  it('снять галочку, которой не было, — не ошибка', async () => {
    const { service } = build();
    await expect(service.set(ACCOUNT, 'cat-1-2', false, null)).resolves.toEqual(
      {
        code: 'cat-1-2',
        done: false,
        checkedAt: null,
      },
    );
  });

  it('пробелы по краям обрезаются, регистр сохраняется: papa и ПАПА — разные карточки', async () => {
    const { service } = build();
    await service.set(ACCOUNT, '  papa ', true, null);
    await service.set(ACCOUNT, 'ПАПА', true, null);

    expect((await service.list(ACCOUNT)).map((c) => c.code).sort()).toEqual([
      'papa',
      'ПАПА',
    ]);
  });

  it('отметки одного кабинета не видны в другом', async () => {
    const { service } = build();
    await service.set(ACCOUNT, 'labrov-nadpis', true, null);

    expect(await service.list(OTHER)).toEqual([]);
  });

  it('пустой код отклоняется', async () => {
    const { service } = build();
    await expect(
      service.set(ACCOUNT, '   ', true, null),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
