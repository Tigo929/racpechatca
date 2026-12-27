import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

/** Поставить или снять отметку «главное фото заменено» у артикулов. */
export class DtoOzonMainPhotoMark {
  @IsArray()
  @ArrayMinSize(1, { message: 'Не указаны артикулы.' })
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(120, { each: true })
  offerIds!: string[];

  @IsBoolean()
  done!: boolean;
}
