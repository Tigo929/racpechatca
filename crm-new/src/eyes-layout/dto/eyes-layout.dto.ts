import { IsIn, IsObject, IsOptional, IsUUID } from 'class-validator';

/** Макеты, которые собирает редактор. */
export const LAYOUT_KINDS = ['eyes', 'papa'] as const;
export type LayoutKind = (typeof LAYOUT_KINDS)[number];

/** О чём просим клиента. У кастома редактора нет: печатаем фото как есть. */
export const ASK_KINDS = [...LAYOUT_KINDS, 'custom'] as const;
export type AskKind = (typeof ASK_KINDS)[number];

export class DtoCreateEyesLayout {
  @IsUUID()
  orderId!: string;

  @IsOptional()
  @IsUUID()
  itemId?: string;

  @IsOptional()
  @IsIn(LAYOUT_KINDS)
  kind?: LayoutKind;
}

export class DtoLayoutAsk {
  @IsUUID()
  orderId!: string;

  @IsIn(ASK_KINDS)
  kind!: AskKind;
}

export class DtoUpdateEyesLayout {
  /** Раскладка целиком: редактор всегда присылает её всю, а не правками. */
  @IsObject()
  state!: Record<string, unknown>;
}
