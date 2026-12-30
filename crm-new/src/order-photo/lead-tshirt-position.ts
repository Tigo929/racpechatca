import {
  EnumPrintLocation,
  EnumTshirtGender,
  type EnumTshirtSize,
} from 'src/generated/prisma/enums';
import { tshirtColorLabel, tshirtName } from './tshirt-color';

/**
 * Позиции футболок из заявки с сайта.
 *
 * Заявка бывает двух видов. Одна футболка приходит полями `tshirt*` самой
 * заявки. Корзина (с 30.12.2026) — строками `items`: у каждой свой принт,
 * цвет и размер, и каждая становится отдельной позицией, потому что печатают
 * и согласуют их по одной.
 */
export interface LeadTshirtFields {
  tshirtFit?: 'male' | 'female' | 'oversize';
  tshirtColor?: 'black' | 'white';
  tshirtSize?: 'S' | 'M' | 'L' | 'XL' | 'XXL';
  tshirtPlacement?: 'front' | 'back' | 'front-back';
  tshirtPrintSlug?: string;
  tshirtPrintName?: string;
}

interface LeadTshirtLine extends LeadTshirtFields {
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface LeadTshirtOrder extends LeadTshirtFields {
  items?: LeadTshirtLine[];
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
}

export function leadTshirtPositions(
  dto: LeadTshirtOrder,
  money: { quantity: number; unitPrice: number; pricePosition: number },
) {
  if (dto.items && dto.items.length > 0) {
    return dto.items.map((item) =>
      position(item, dto, {
        quantity: item.quantity,
        price: item.unitPrice,
        pricePosition: item.total,
      }),
    );
  }
  // Корпоративная заявка приходит без цены: партию считает менеджер,
  // и позиция по нулю только испортила бы отчёт по марже. Создаём
  // заказ без позиции — менеджер добавит её после расчёта.
  if (money.unitPrice <= 0) return [];
  return [
    position(dto, dto, {
      quantity: money.quantity,
      price: money.unitPrice,
      pricePosition: money.pricePosition,
    }),
  ];
}

function position(
  shirt: LeadTshirtFields,
  order: LeadTshirtOrder,
  money: { quantity: number; price: number; pricePosition: number },
) {
  return {
    color: tshirtColorLabel(shirt.tshirtColor ?? 'black'),
    size: (shirt.tshirtSize ?? 'L') as EnumTshirtSize,
    gender: GENDER_BY_FIT[shirt.tshirtFit ?? 'male'],
    printLocation: LOCATION_BY_PLACEMENT[shirt.tshirtPlacement ?? 'front'],
    ...money,
    designNote: buildNote(shirt, order),
  };
}

/**
 * Крой сайта → поле gender позиции.
 *
 * Оверсайз — не пол, а посадка, и отдельного поля под него в схеме нет.
 * Кладём его в UNISEX, а сам крой уходит в примечание позиции: потерять
 * его нельзя, печатнику важно, какая заготовка нужна.
 */
const GENDER_BY_FIT = {
  male: EnumTshirtGender.MALE,
  female: EnumTshirtGender.FEMALE,
  oversize: EnumTshirtGender.UNISEX,
} as const;

const LOCATION_BY_PLACEMENT = {
  front: EnumPrintLocation.FRONT,
  back: EnumPrintLocation.BACK,
  'front-back': EnumPrintLocation.FRONT_BACK,
} as const;

const READY_PRINT = 'Готовый принт: ';

/** Что печатаем и на чём — в примечание позиции, чтобы не искать в переписке. */
function buildNote(shirt: LeadTshirtFields, order: LeadTshirtOrder): string {
  const parts: string[] = [];
  if (shirt.tshirtFit === 'oversize') parts.push('Крой: оверсайз');
  parts.push(
    shirt.tshirtPrintSlug
      ? `${READY_PRINT}${shirt.tshirtPrintName ?? shirt.tshirtPrintSlug}`
      : 'Принт: макет клиента (ссылка на архив в заказе)',
  );
  const utm = [order.utmSource, order.utmMedium, order.utmCampaign].filter(
    Boolean,
  );
  if (utm.length > 0) parts.push(`Источник: ${utm.join(' / ')}`);
  return parts.join('. ');
}

/**
 * «Футболка чёрная «Кот-самурай»» — название позиции для клиента.
 *
 * В заказе из корзины бывают две чёрные M с разными принтами: без названия
 * рисунка строки в сообщении одинаковые, и проверить заказ нельзя. Артикул
 * в скобках клиенту ни к чему, поэтому его убираем.
 */
export function tshirtTitle(item: {
  color: string;
  designNote?: string | null;
}): string {
  const print = item.designNote?.match(
    /Готовый принт: (.+?)(?: \([^()]*\))?(?:\. Источник: .*)?$/,
  )?.[1];
  return print
    ? `${tshirtName(item.color)} «${print}»`
    : tshirtName(item.color);
}
