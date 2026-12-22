import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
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

  /** Приложить ссылку на папку заказа с Яндекс.Диска. */
  @IsOptional() @IsBoolean() withFolder?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => DtoContractorDetails)
  details?: DtoContractorDetails;
}
