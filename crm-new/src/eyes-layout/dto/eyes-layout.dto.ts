import { IsIn, IsObject, IsOptional, IsUUID } from 'class-validator';

/** «Глаза», «Папа» и принт клиента: у него одно фото и размер печати. */
export const LAYOUT_KINDS = ['eyes', 'papa', 'custom'] as const;
export type LayoutKind = (typeof LAYOUT_KINDS)[number];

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

  @IsIn(LAYOUT_KINDS)
  kind!: LayoutKind;
}

export class DtoUpdateEyesLayout {
  /** Раскладка целиком: редактор всегда присылает её всю, а не правками. */
  @IsObject()
  state!: Record<string, unknown>;
}
