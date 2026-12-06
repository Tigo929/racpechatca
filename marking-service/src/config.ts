/**
 * Все настройки сервиса — только из переменных окружения.
 *
 * Сервис переносимый: чтобы подключить его к другому проекту, достаточно
 * заполнить .env (см. .env.example). В коде нет ни ИНН, ни складов, ни ключей.
 */
import { z } from 'zod';

const bool = z
  .string()
  .optional()
  .transform((v) => v === 'true' || v === '1');

const list = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

const schema = z.object({
  /** off — ничего не пишет наружу; sandbox — тестовый стенд ЧЗ; production — боевой. */
  MARKING_MODE: z.enum(['off', 'sandbox', 'production']).default('off'),

  /** Файл базы (SQLite). Журнал кодов и справочник GTIN. */
  MARKING_DB_PATH: z.string().default('./data/marking.sqlite'),

  /** HTTP: порт и токен доступа (заголовок Authorization: Bearer <token>). */
  MARKING_HTTP_PORT: z.coerce.number().int().default(8790),
  MARKING_API_TOKEN: z.string().optional(),

  /** Продавец: ИНН владельца кодов (для сверки «код наш»). */
  SELLER_INN: z.string().optional(),

  /** Ozon Seller API. */
  OZON_CLIENT_ID: z.string().optional(),
  OZON_API_KEY: z.string().optional(),
  OZON_API_URL: z.string().default('https://api-seller.ozon.ru'),
  /** Склады, которые маркирует ЭТОТ сервис (своё производство). Через запятую. */
  OZON_WAREHOUSE_IDS: list,
  /** Разрешить запись кодов в отправления Ozon. По умолчанию выключено — только проверка. */
  OZON_WRITE_ENABLED: bool,

  /** Честный знак (используется на этапах 2–3). */
  CRPT_OMS_ID: z.string().optional(),
  CRPT_CONNECTION_ID: z.string().optional(),
  CRPT_PRODUCT_GROUP: z.string().default('lp'),
  CRPT_NK_API_KEY: z.string().optional(),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Неверные настройки marking-service: ${issues}`);
  }
  return parsed.data;
}
