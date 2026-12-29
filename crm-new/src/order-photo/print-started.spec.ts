import { NotFoundException } from '@nestjs/common';
import { EnumStatus } from 'src/generated/prisma/enums';
import type { PrismaService } from 'src/prisma/prisma.service';
import type { OrderPhotoService } from './order-photo.service';
import { isOrderNumber, printStartsWork } from './print-started';
import { PrintStartedService } from './print-started.service';

describe('папку отправили на печать', () => {
  it('«Новый» и «Создана папка» становятся «В обработке», остальные статусы не трогаем', () => {
    const moved = Object.values(EnumStatus).filter((status) =>
      printStartsWork({ productCategory: 'PHOTO', status }),
    );
    expect(moved.sort()).toEqual(['FOLDER_STRUCTURE_CREATED', 'NEW']);
  });

  it('футболки и холсты утилита печати не двигает', () => {
    for (const productCategory of ['TSHIRT', 'CANVAS', null]) {
      expect(printStartsWork({ productCategory, status: 'NEW' })).toBe(false);
    }
  });

  it('принимает только номер заказа', () => {
    expect(isOrderNumber('20261229-408')).toBe(true);
    expect(isOrderNumber('20261229-408 полароид')).toBe(false);
    expect(isOrderNumber('')).toBe(false);
  });

  function setup(order: unknown) {
    const findUnique = jest.fn().mockResolvedValue(order);
    const updateStatusOrder = jest.fn().mockResolvedValue({});
    const service = new PrintStartedService(
      { orderPhoto: { findUnique } } as unknown as PrismaService,
      { updateStatusOrder } as unknown as OrderPhotoService,
    );
    return { service, updateStatusOrder };
  }

  it('меняет статус тем же методом, что и карточка', async () => {
    const { service, updateStatusOrder } = setup({
      id: 'o1',
      status: 'FOLDER_STRUCTURE_CREATED',
      productCategory: 'PHOTO',
    });
    await expect(service.started('20261229-408')).resolves.toEqual({
      changed: true,
      status: 'IN_PROGRESS',
    });
    expect(updateStatusOrder).toHaveBeenCalledWith(
      'o1',
      { status: 'IN_PROGRESS' },
      'print-utility',
      'ADMIN',
      { automatic: true },
    );
  });

  it('перепечатка готового заказа статус не откатывает', async () => {
    const { service, updateStatusOrder } = setup({
      id: 'o1',
      status: 'READY',
      productCategory: 'PHOTO',
    });
    await expect(service.started('20261229-408')).resolves.toEqual({
      changed: false,
      status: 'READY',
    });
    expect(updateStatusOrder).not.toHaveBeenCalled();
  });

  it('неизвестный номер — ошибка', async () => {
    await expect(setup(null).service.started('20261229-999')).rejects.toThrow(
      NotFoundException,
    );
  });
});
