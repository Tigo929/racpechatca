/**
 * Сборка сервиса из модулей по настройкам. Единственное место, где решается,
 * какие адаптеры подключены. Новый маркетплейс или способ подписи — ветка здесь.
 */
import { CRPT_URLS, loadConfig, type Config } from './config.js';
import { Store } from './core/store.js';
import { OzonAdapter } from './adapters/marketplace/ozon.js';
import type { MarketplacePort } from './adapters/marketplace/types.js';
import { CrptAdapter } from './adapters/marking/crpt.js';
import type { SignerPort } from './adapters/signer/types.js';
import { QueueSigner } from './adapters/signer/queue-signer.js';
import { CsptestSigner } from './adapters/signer/csptest-signer.js';
import { MarkingService } from './app/marking-service.js';

export interface Container {
  config: Config;
  store: Store;
  marketplace: MarketplacePort;
  signer: SignerPort;
  crpt: CrptAdapter | null;
  service: MarkingService;
}

export function buildSigner(config: Config, store: Store): SignerPort {
  if (config.SIGNER === 'csptest') {
    if (!config.SIGN_CERT) throw new Error('SIGNER=csptest: нужен SIGN_CERT (отпечаток сертификата)');
    return new CsptestSigner({ csptestPath: config.CSPTEST_PATH, certificate: config.SIGN_CERT, pin: config.SIGN_PIN });
  }
  return new QueueSigner(store);
}

/** Адаптер ЧЗ включается только в режиме sandbox/production и при заданных OMS ID и идентификаторе соединения. */
export function buildCrpt(config: Config, store: Store, signer: SignerPort): CrptAdapter | null {
  if (config.MARKING_MODE === 'off' || !config.CRPT_OMS_ID || !config.CRPT_CONNECTION_ID) return null;
  const urls = CRPT_URLS[config.MARKING_MODE];
  return new CrptAdapter(
    {
      trueApiUrl: config.CRPT_TRUE_API_URL ?? urls.trueApi,
      suzUrl: config.CRPT_SUZ_URL ?? urls.suz,
      omsId: config.CRPT_OMS_ID,
      omsConnection: config.CRPT_CONNECTION_ID,
      productGroup: config.CRPT_PRODUCT_GROUP,
      templateId: config.CRPT_TEMPLATE_ID,
      releaseMethodType: config.CRPT_RELEASE_METHOD,
      contactPerson: config.CRPT_CONTACT_PERSON,
    },
    signer,
    store,
  );
}

export function buildContainer(env: Record<string, string | undefined> = process.env): Container {
  const config = loadConfig(env);
  const store = new Store(config.MARKING_DB_PATH);
  if (!config.OZON_CLIENT_ID || !config.OZON_API_KEY) {
    throw new Error('Нужны OZON_CLIENT_ID и OZON_API_KEY (см. .env.example)');
  }
  const marketplace = new OzonAdapter({
    clientId: config.OZON_CLIENT_ID,
    apiKey: config.OZON_API_KEY,
    baseUrl: config.OZON_API_URL,
    warehouseIds: config.OZON_WAREHOUSE_IDS,
    writeEnabled: config.OZON_WRITE_ENABLED && config.MARKING_MODE !== 'off',
  });
  const signer = buildSigner(config, store);
  const crpt = buildCrpt(config, store, signer);
  return {
    config,
    store,
    marketplace,
    signer,
    crpt,
    service: new MarkingService(store, marketplace, crpt, config.CRPT_ORDER_EXTRA),
  };
}
