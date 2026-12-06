/**
 * Сборка сервиса из модулей по настройкам. Единственное место, где решается,
 * какие адаптеры подключены. Новый маркетплейс — новая ветка здесь.
 */
import { loadConfig, type Config } from './config.js';
import { Store } from './core/store.js';
import { OzonAdapter } from './adapters/marketplace/ozon.js';
import type { MarketplacePort } from './adapters/marketplace/types.js';
import { MarkingService } from './app/marking-service.js';

export interface Container {
  config: Config;
  store: Store;
  marketplace: MarketplacePort;
  service: MarkingService;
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
  return { config, store, marketplace, service: new MarkingService(store, marketplace) };
}
