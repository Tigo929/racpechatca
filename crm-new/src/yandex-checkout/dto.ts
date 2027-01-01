import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { DtoCreateLead } from 'src/order-photo/dto/create-lead.dto';

class DtoYandexItem {
  @IsString() @MinLength(1) @MaxLength(120) id!: string;
  @IsInt() @Min(1) @Max(1000) quantity!: number;
}

export class DtoYandexSession {
  // Из номера оформления собирается leadId, а он не длиннее 80 знаков.
  @IsString() @MinLength(1) @MaxLength(70) sessionId!: string;
}

export class DtoYandexCheckout extends DtoYandexSession {
  @ValidateNested() @Type(() => DtoCreateLead) lead!: DtoCreateLead;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => DtoYandexItem)
  items!: DtoYandexItem[];
}

export class DtoYandexOrder {
  @IsString() @MinLength(1) @MaxLength(120) orderId!: string;
}

export class DtoYandexPlaced extends DtoYandexSession {
  @IsString() @MinLength(1) @MaxLength(120) orderId!: string;
  @IsInt() @Min(0) @Max(2_147_483_647) orderNumber!: number;
  @IsIn(['online', 'on_delivery']) paymentMethod!: 'online' | 'on_delivery';
  @IsOptional() @IsString() @MaxLength(40) onlinePaymentMethod?: string;
}

export class DtoYandexPoints {
  // Страница бывает большой: урежем сами — Яндекс пропустит остаток.
  @IsInt() @Min(1) @Max(10_000) limit!: number;
  @IsInt() @Min(0) @Max(10_000_000) offset!: number;
}

export class DtoYandexOptions {
  @IsString() @Matches(/^\d{1,15}$/) pickupPointId!: string;
}
