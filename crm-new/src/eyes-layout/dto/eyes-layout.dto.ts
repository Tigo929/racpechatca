import { IsObject, IsOptional, IsUUID } from 'class-validator';

export class DtoCreateEyesLayout {
  @IsUUID()
  orderId!: string;

  @IsOptional()
  @IsUUID()
  itemId?: string;
}

export class DtoUpdateEyesLayout {
  /** Раскладка целиком: редактор всегда присылает её всю, а не правками. */
  @IsObject()
  state!: Record<string, unknown>;
}
