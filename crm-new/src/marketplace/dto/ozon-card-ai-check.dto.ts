import { IsBoolean, IsString, MaxLength, MinLength } from 'class-validator';

/** Поставить или снять галочку «карточка обработана ИИ». */
export class DtoOzonCardAiCheck {
  /** Код карточки: артикул без размера и цвета, как в «Моих товарах». */
  @IsString()
  @MinLength(1, { message: 'Не указана карточка.' })
  @MaxLength(120)
  code!: string;

  @IsBoolean()
  done!: boolean;
}
