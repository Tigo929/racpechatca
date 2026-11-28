import {
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
} from 'class-validator';

/** Сайт → CRM: человек нажал «Написать в мессенджер». Без личных данных. */
export class DtoMessengerIntent {
  @IsString()
  @Matches(/^[23456789ABCEHKMPTX]{5}$/i)
  code!: string;

  @IsIn(['telegram', 'max'])
  channel!: 'telegram' | 'max';

  /** photo | canvas | tshirt | другое — с какой страницы нажали. */
  @IsOptional() @IsString() @MaxLength(40) product?: string;

  @IsOptional() @IsString() @MaxLength(240) yclid?: string;
  @IsOptional() @IsString() @MaxLength(80) yandexClientId?: string;
  @IsOptional() @IsString() @MaxLength(150) utmSource?: string;
  @IsOptional() @IsString() @MaxLength(150) utmMedium?: string;
  @IsOptional() @IsString() @MaxLength(200) utmCampaign?: string;
  @IsOptional() @IsString() @MaxLength(200) utmContent?: string;
  @IsOptional() @IsString() @MaxLength(200) utmTerm?: string;

  @IsOptional()
  @IsUrl({ require_protocol: true })
  @MaxLength(600)
  pageUrl?: string;

  @IsOptional()
  @IsUrl({ require_protocol: true })
  @MaxLength(600)
  firstTouchUrl?: string;
}

/** Менеджер → CRM: код из сообщения клиента (или всё сообщение). */
export class DtoLinkSiteCode {
  @IsString()
  @MaxLength(2000)
  value!: string;
}
