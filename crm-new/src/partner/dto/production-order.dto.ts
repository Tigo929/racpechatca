import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  PRODUCTION_ACTIONS,
  type ProductionStatusCode,
} from '../production-order';

export class DtoProductionOrders {
  /** Дата или дата со временем; разбирает сервис. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  updatedSince?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  /** next_cursor из прошлого ответа. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  cursor?: string;
}

export class DtoProductionStatus {
  @IsIn(Object.keys(PRODUCTION_ACTIONS), {
    message: `status: одно из ${Object.keys(PRODUCTION_ACTIONS).join(', ')}`,
  })
  status!: ProductionStatusCode;
}
