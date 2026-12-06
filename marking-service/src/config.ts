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

  /** Честный знак. Адреса по умолчанию берутся по MARKING_MODE (sandbox/production). */
  CRPT_OMS_ID: z.string().optional(),
  CRPT_CONNECTION_ID: z.string().optional(),
  CRPT_PRODUCT_GROUP: z.string().default('lp'),
  CRPT_NK_API_KEY: z.string().optional(),
  CRPT_TRUE_API_URL: z.string().optional(),
  CRPT_SUZ_URL: z.string().optional(),
  /** Шаблон кода в СУЗ: 10 — лёгкая промышленность, единица товара. */
  CRPT_TEMPLATE_ID: z.coerce.number().int().default(10),
  /** Способ ввода в оборот для заказа кодов: PRODUCTION — сделано в РФ. */
  CRPT_RELEASE_METHOD: z.string().default('PRODUCTION'),
  CRPT_CONTACT_PERSON: z.string().optional(),
  /** Сколько кодов заказывать сверх нужного (запас на испорченную этикетку). */
  CRPT_ORDER_EXTRA: z.coerce.number().int().min(0).default(0),

  /** Подпись: queue — через помощника на ПК склада; csptest — КриптоПро на этом же ПК. */
  SIGNER: z.enum(['queue', 'csptest']).default('queue'),
  /** Токен помощника подписи (заголовок Authorization: Bearer). */
  MARKING_AGENT_TOKEN: z.string().optional(),
  CSPTEST_PATH: z.string().default('C:\\Program Files\\Crypto Pro\\CSP\\csptest.exe'),
  SIGN_CERT: z.string().optional(),
  SIGN_PIN: z.string().optional(),

  /** Размер этикетки, мм. */
  LABEL_WIDTH_MM: z.coerce.number().default(58),
  LABEL_HEIGHT_MM: z.coerce.number().default(40),
});

export const CRPT_URLS = {
  sandbox: { trueApi: 'https://markirovka.sandbox.crptech.ru/api/v3/true-api', suz: 'https://suz.sandbox.crptech.ru' },
  production: { trueApi: 'https://markirovka.crpt.ru/api/v3/true-api', suz: 'https://suzgrid.crpt.ru' },
} as const;

export type Config = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Неверные настройки marking-service: ${issues}`);
  }
  return parsed.data;
}
