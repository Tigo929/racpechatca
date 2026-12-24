import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

/** Поля окна «Отправить подрядчику»: кому, куда, когда и сколько взять. */
export class DtoContractorDetails {
  @IsOptional() @IsString() @MaxLength(200) name?: string;
  @IsOptional() @IsString() @MaxLength(100) phone?: string;
  @IsOptional() @IsString() @MaxLength(500) address?: string;
  @IsOptional() @IsString() @MaxLength(200) wish?: string;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000) collect?: number;
}

export class DtoCreatePrinterTask {
  @IsOptional() @IsString() text?: string;

  /** Куда: в личку подрядчику, в рабочую беседу или в беседу для проверки. */
  @IsOptional()
  @IsIn(['direct', 'chat', 'test'])
  channel?: 'direct' | 'chat' | 'test';

  /** Приложить ссылку на папку заказа с Яндекс.Диска. */
  @IsOptional() @IsBoolean() withFolder?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => DtoContractorDetails)
  details?: DtoContractorDetails;
}

/** Правки владельца по заказу, который уже у подрядчика в беседе. */
export class DtoContractorDeal {
  /** Сколько взять с клиента, ₽. */
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000) collect?: number;
  /** Клиент заплатил нам всё: подрядчику брать нечего. */
  @IsOptional() @IsBoolean() paidInFull?: boolean;
  /** Доставка подрядчику, ₽. null — по его обычному тарифу. */
  @ValidateIf((o: DtoContractorDeal) => o.deliveryCost != null)
  @IsInt()
  @Min(0)
  @Max(100_000)
  deliveryCost?: number | null;
}
