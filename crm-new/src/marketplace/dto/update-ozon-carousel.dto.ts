import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** Правила «Карусели» цен Ozon — на весь кабинет. */
export class DtoUpdateOzonCarousel {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  /** Применять план сам, без кнопки. По умолчанию выключено. */
  @IsOptional()
  @IsBoolean()
  autoApply?: boolean;

  /** Ниже этой цены продавца товар не встаёт ни в одну акцию, ₽. */
  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(100_000)
  @Type(() => Number)
  floorPrice?: number;

  /** Цена товара вне акции, ₽. */
  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(100_000)
  @Type(() => Number)
  restPrice?: number;

  /** Сколько хотим чистыми с продажи, ₽. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  @Type(() => Number)
  targetNet?: number;

  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(6)
  @Type(() => Number)
  groupCount?: number;

  /** Минимальный бустинг, ради которого стоит входить в акцию, %. */
  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(55)
  @Type(() => Number)
  minEntryBoost?: number;

  /** Комиссия, эквайринг, возвраты и налог — % от цены. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(95)
  @Type(() => Number)
  variablePercent?: number;

  /** Логистика, себестоимость и прочее на одну продажу, ₽. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  @Type(() => Number)
  fixedCost?: number;

  /** Начала артикулов через запятую — их карусель не трогает. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  excludedPrefixes?: string;

  /** Поставить в акцию другую группу вручную. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(6)
  @Type(() => Number)
  activeGroup?: number;
}
