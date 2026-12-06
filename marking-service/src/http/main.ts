import { buildContainer } from '../container.js';
import { createHttpServer } from './server.js';

const c = buildContainer();
createHttpServer(c).listen(c.config.MARKING_HTTP_PORT, () => {
  console.log(
    `marking-service: http://localhost:${c.config.MARKING_HTTP_PORT} ` +
      `(режим ${c.config.MARKING_MODE}, запись в Ozon ${c.config.OZON_WRITE_ENABLED ? 'ВКЛ' : 'выкл'}, ` +
      `справочник ${c.store.catalogSize()} артикулов)`,
  );
});
