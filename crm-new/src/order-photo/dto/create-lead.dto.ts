import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsObject,
  IsArray,
  ArrayMaxSize,
  ValidateNested,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  Max,
  MinLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { EnumProductCategory } from 'src/generated/prisma/enums';

/** Оставлен ли удалённый контакт — Telegram, MAX или почта. */
function hasRemoteContact(o: DtoCreateLead): boolean {
  return Boolean(o.contactValue && o.contactValue.trim());
}

/** Оставлен ли телефон. */
function hasPhone(o: DtoCreateLead): boolean {
  return Boolean(o.phone && o.phone.trim());
}

/**
 * Заявка с лендинга (публичная, без авторизации).
 * Превращается в заказ со статусом LEAD, который видит администратор в CRM.
 *
 * Контакт обязателен ровно один: телефон ИЛИ мессенджер. Раньше телефон был
 * обязателен всегда, и заявка от человека, который оставил только Telegram,
 * отбивалась с 400 — сайт показывал «принято», а в CRM ничего не появлялось.
 */
/**
 * Строка заказа из заявки: что печатать, сколько и почём.
 *
 * Цена в рублях целыми: копеек в прайсе нет, а дробные значения в деньгах
 * однажды разойдутся с отчётом.
 */
export class DtoLeadItem {
  @IsString()
  @MaxLength(160)
  productSlug: string;

  @IsString()
  @MaxLength(240)
  productName: string;

  @IsInt()
  @Min(1)
  @Max(100000)
  quantity: number;

  @IsInt()
  @Min(0)
  @Max(1000000)
  unitPrice: number;

  @IsInt()
  @Min(0)
  @Max(100000000)
  total: number;

  // Футболка из корзины: у каждой строки свой принт, цвет и размер.
  @IsOptional()
  @IsIn(['black', 'white'])
  tshirtColor?: 'black' | 'white';

  @IsOptional()
  @IsIn(['S', 'M', 'L', 'XL', 'XXL'])
  tshirtSize?: 'S' | 'M' | 'L' | 'XL' | 'XXL';

  @IsOptional()
  @IsIn(['front', 'back', 'front-back'])
  tshirtPlacement?: 'front' | 'back' | 'front-back';

  @IsOptional()
  @IsString()
  @MaxLength(64)
  tshirtPrintSlug?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  tshirtPrintName?: string;
}

export class DtoCreateLead {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  leadId?: string;

  @IsString()
  @MinLength(2, { message: 'Укажите имя' })
  @MaxLength(120)
  name!: string;

  @ValidateIf((o: DtoCreateLead) => hasPhone(o) || !hasRemoteContact(o))
  @IsString({ message: 'Укажите телефон или контакт в мессенджере' })
  @MinLength(5, { message: 'Укажите телефон' })
  @MaxLength(40)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  telegram?: string;

  @IsOptional()
  @IsIn(['telegram', 'max', 'email'])
  contactMethod?: 'telegram' | 'max' | 'email';

  @IsOptional()
  @IsString()
  @MaxLength(200)
  contactValue?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  productSlug?: string;

  /**
   * Позиции заказа, когда их несколько.
   *
   * Так приходит заказ фотопечати 10×15, где часть снимков печатается
   * с полями, а часть без: это одна заявка, но печатнику нужны две
   * строки. Пусто — обычная заявка на один товар.
   *
   * Цены считает сайт по тому же прайсу, из которого показывал их
   * клиенту, — здесь мы их принимаем, а не пересчитываем.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => DtoLeadItem)
  items?: DtoLeadItem[];

  @IsOptional()
  @IsString()
  @MaxLength(240)
  productName?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100000)
  quantity?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000000)
  unitPrice?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000000)
  total?: number;

  @IsOptional()
  // courier_msk — холст до двери по Москве (сайт, с 15.10.2026).
  // ozon_pvz — пункт Ozon, выбранный на карте (с 22.11.2026).
  @IsIn(['yandex_pvz', 'pickup', 'courier_msk', 'ozon_pvz'])
  delivery?: 'yandex_pvz' | 'pickup' | 'courier_msk' | 'ozon_pvz';

  /**
   * Доставка холста до двери: адрес, точка на карте и километры от МКАД.
   * Цену сайт не присылает — CRM считает её сама (canvasCourierPrice).
   */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  deliveryAddress?: string;

  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  deliveryLat?: number;

  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  deliveryLng?: number;

  /** 0 — внутри МКАД; не прислали — точки нет, километры уточнит менеджер. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(300)
  deliveryMkadKm?: number;

  /** Пункт Ozon с карты сайта: delivery_point_id и то, что видел клиент. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  pickupPointId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  pickupPointNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  pickupPointAddress?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  pickupPointSchedule?: string;

  /**
   * Бумага, выбранная клиентом на сайте.
   *
   * Поле необязательное: заявки со старой версии сайта его не присылают,
   * а валидатор настроен на forbidNonWhitelisted — обязательное поле
   * отбило бы их целиком. Ничего не пришло — остаётся глянец, как было.
   */
  @IsOptional()
  @IsIn(['GLOSS', 'MATTE'])
  paperType?: 'GLOSS' | 'MATTE';

  /**
   * Срочная печать, выбранная на сайте. Надбавку сайт не присылает:
   * CRM считает её сама из проверенной суммы позиций (urgent-lead.ts).
   */
  @IsOptional()
  @IsBoolean()
  urgent?: boolean;

  @IsOptional()
  @IsUrl({ require_protocol: true })
  @MaxLength(600)
  photosArchiveUrl?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  photosCount?: number;

  @IsOptional()
  @IsBoolean()
  photosFailed?: boolean;

  @IsOptional()
  @IsUrl({ require_protocol: true })
  @MaxLength(600)
  cloudLink?: string;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  yclid?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  yandexClientId?: string;

  @IsOptional()
  @IsUrl({ require_protocol: true })
  @MaxLength(600)
  pageUrl?: string;

  // Первая страница визита (вкладки). Не путать с pageUrl — страницей,
  // на которой отправлена заявка; между ними обычно переходы по каталогу.
  @IsOptional()
  @IsUrl({ require_protocol: true })
  @MaxLength(600)
  firstTouchUrl?: string;

  @IsOptional()
  @IsISO8601()
  submittedAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  /**
   * Комментарий клиента с формы сайта. Сайт шлёт именно `comment`, и пока
   * этого поля тут не было, ValidationPipe с whitelist молча его выбрасывал —
   * пожелания клиента («нужно к пятнице») до CRM не доходили.
   */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;

  @IsOptional()
  @IsEnum(EnumProductCategory)
  productCategory?: EnumProductCategory;

  // --- Заявка на холст с сайта (productCategory = CANVAS) ---

  /** Ключ размера из прайса: «30x40». */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  canvasSizeKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  canvasSizeLabel?: string;

  /** Основа: MATTE или GLOSS. Хранится в примечании, отдельного поля у позиции нет. */
  @IsOptional()
  @IsIn(['MATTE', 'GLOSS'])
  canvasMaterial?: 'MATTE' | 'GLOSS';

  /** Багет; NONE — галерейная натяжка без рамы. */
  @IsOptional()
  @IsIn(['NONE', 'BLACK', 'WHITE', 'WOOD', 'GOLD'])
  canvasFrame?: 'NONE' | 'BLACK' | 'WHITE' | 'WOOD' | 'GOLD';

  /**
   * Что делать с краями фотографии при натяжке.
   *
   * GALLERY — изображение продолжается на торцах, края кадра уходят на
   * боковые стороны. WHITE — кадр остаётся на лицевой стороне целиком,
   * торцы белые.
   *
   * Печатнику это меняет подготовку файла, а клиенту — что он увидит на
   * стене, поэтому выбор обязан доехать до примечания. Доплаты нет:
   * производство одно и то же, разница только в раскладке файла.
   */
  @IsOptional()
  @IsIn(['GALLERY', 'WHITE'])
  canvasEdge?: 'GALLERY' | 'WHITE';

  /**
   * Кадрирование из конструктора, в пикселях оригинала. Идёт в примечание:
   * печатнику это готовое задание, менеджеру — замена переписке.
   */
  @IsOptional()
  @IsObject()
  canvasCrop?: { x: number; y: number; width: number; height: number };

  /** Вердикт конструктора по разрешению — клиент видел его до отправки. */
  @IsOptional()
  @IsIn(['ok', 'tight', 'low'])
  canvasResolution?: 'ok' | 'tight' | 'low';

  // --- Заявка на футболку с сайта (productCategory = TSHIRT) ---
  //
  // Поля приходят отдельными колонками, а не одной строкой в комментарии:
  // из них создаётся позиция ItemTshirt, по которой дальше считается
  // расчёт с партнёром. Разбирать текст ради этого нельзя.

  /** Крой: male | female | oversize. */
  @IsOptional()
  @IsIn(['male', 'female', 'oversize'])
  tshirtFit?: 'male' | 'female' | 'oversize';

  @IsOptional()
  @IsIn(['black', 'white'])
  tshirtColor?: 'black' | 'white';

  @IsOptional()
  @IsIn(['S', 'M', 'L', 'XL', 'XXL'])
  tshirtSize?: 'S' | 'M' | 'L' | 'XL' | 'XXL';

  @IsOptional()
  @IsIn(['front', 'back', 'front-back'])
  tshirtPlacement?: 'front' | 'back' | 'front-back';

  /** Слаг готового принта из каталога сайта; пусто — макет клиента. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  tshirtPrintSlug?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  tshirtPrintName?: string;

  // --- Метки рекламной кампании ---
  //
  // До сих пор источник был виден только по yclid, то есть только по
  // Яндекс.Директу. UTM закрывают остальные каналы. С 11.09.2026 ложатся
  // в колонки OrderPhoto (utmSource … utmTerm), а не только в примечание.

  @IsOptional()
  @IsString()
  @MaxLength(150)
  utmSource?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  utmMedium?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  utmCampaign?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  utmContent?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  utmTerm?: string;
}
