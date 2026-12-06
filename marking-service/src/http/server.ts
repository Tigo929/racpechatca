/**
 * REST API + страница станции упаковки.
 *
 *   GET  /health
 *   GET  /api/queue                         — очередь отправлений своих складов
 *   GET  /api/shipments/:id
 *   POST /api/shipments/:id/scan            { itemIndex, raw }
 *   POST /api/shipments/:id/unbind          { itemIndex }
 *   POST /api/shipments/:id/attach
 *   GET  /api/catalog/:offerIdOrGtin
 *   POST /api/code-info                     { raw }
 *   GET  /                                  — страница сканера (ui/station.html)
 *
 * Доступ: если задан MARKING_API_TOKEN — заголовок Authorization: Bearer <token>
 * (страница сканера спрашивает токен один раз и хранит в браузере).
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { Container } from '../container.js';
import { labelsHtml } from '../labels/label.js';

const here = dirname(fileURLToPath(import.meta.url));

function stationHtml(): string {
  // Работает и из src (tsx), и из dist: страница лежит в src/ui и копируется рядом.
  for (const p of [join(here, '../ui/station.html'), join(here, '../../src/ui/station.html')]) {
    try {
      return readFileSync(p, 'utf8');
    } catch {
      /* следующий путь */
    }
  }
  return '<h1>station.html не найден</h1>';
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

function send(res: ServerResponse, status: number, body: unknown, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

export function createHttpServer(c: Container) {
  const { service, config } = c;
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://local');
      const path = url.pathname;

      if (req.method === 'GET' && (path === '/' || path === '/station')) {
        return send(res, 200, stationHtml(), 'text/html; charset=utf-8');
      }
      if (path === '/health') {
        return send(res, 200, {
          ok: true,
          mode: config.MARKING_MODE,
          ozonWrite: config.OZON_WRITE_ENABLED,
          warehouses: config.OZON_WAREHOUSE_IDS,
          catalog: c.store.catalogSize(),
          codesOrdering: !!c.crpt,
          signer: config.SIGNER,
        });
      }

      // Помощник подписи (ПК склада): забрать задание / вернуть подпись.
      if (path.startsWith('/agent/')) {
        if (!config.MARKING_AGENT_TOKEN || req.headers.authorization !== `Bearer ${config.MARKING_AGENT_TOKEN}`) {
          return send(res, 401, { error: 'Нужен токен помощника (MARKING_AGENT_TOKEN)' });
        }
        if (req.method === 'GET' && path === '/agent/sign-jobs/next') {
          const job = c.store.takeSignJob();
          if (!job) {
            res.writeHead(204);
            return res.end();
          }
          return send(res, 200, job);
        }
        const mj = path.match(/^\/agent\/sign-jobs\/(\d+)$/);
        if (mj && req.method === 'POST') {
          const b = await readJson(req);
          c.store.finishSignJob(Number(mj[1]), {
            signature: typeof b.signature === 'string' ? b.signature : undefined,
            error: typeof b.error === 'string' ? b.error : undefined,
          });
          return send(res, 200, { ok: true });
        }
        return send(res, 404, { error: 'Нет такого адреса' });
      }

      const apiAuthorized = () =>
        !config.MARKING_API_TOKEN ||
        req.headers.authorization === `Bearer ${config.MARKING_API_TOKEN}` ||
        url.searchParams.get('token') === config.MARKING_API_TOKEN;

      // Этикетки — отдельная страница для печати (токен можно передать в ?token=).
      const ml = path.match(/^\/labels\/([^/]+)$/);
      if (ml && req.method === 'GET') {
        if (!apiAuthorized()) return send(res, 401, { error: 'Нужен токен доступа' });
        const items = await service.labels(decodeURIComponent(ml[1]!), url.searchParams.get('preview') !== '1');
        if (!items.length) return send(res, 404, '<p>Для этого отправления ещё нет своих кодов. Сначала «Заказать коды».</p>', 'text/html; charset=utf-8');
        return send(
          res,
          200,
          labelsHtml(items, { widthMm: config.LABEL_WIDTH_MM, heightMm: config.LABEL_HEIGHT_MM, autoPrint: url.searchParams.get('preview') !== '1' }),
          'text/html; charset=utf-8',
        );
      }

      if (path.startsWith('/api/')) {
        if (!apiAuthorized()) return send(res, 401, { error: 'Нужен токен доступа' });
        let m: RegExpMatchArray | null;
        if ((m = path.match(/^\/api\/shipments\/([^/]+)\/codes$/)) && req.method === 'POST') {
          return send(res, 200, await service.requestCodes(decodeURIComponent(m[1]!)));
        }
        if (req.method === 'GET' && path === '/api/emission-orders') return send(res, 200, c.store.emissionOrders());
        if (req.method === 'GET' && path === '/api/queue') return send(res, 200, await service.queue());
        if ((m = path.match(/^\/api\/shipments\/([^/]+)$/)) && req.method === 'GET') {
          const s = await service.shipment(decodeURIComponent(m[1]!));
          return s ? send(res, 200, s) : send(res, 404, { error: 'Не найдено' });
        }
        if ((m = path.match(/^\/api\/shipments\/([^/]+)\/scan$/)) && req.method === 'POST') {
          const b = await readJson(req);
          return send(res, 200, await service.scan(decodeURIComponent(m[1]!), Number(b.itemIndex), String(b.raw ?? '')));
        }
        if ((m = path.match(/^\/api\/shipments\/([^/]+)\/unbind$/)) && req.method === 'POST') {
          const b = await readJson(req);
          return send(res, 200, { ok: service.unbind(decodeURIComponent(m[1]!), Number(b.itemIndex)) });
        }
        if ((m = path.match(/^\/api\/shipments\/([^/]+)\/attach$/)) && req.method === 'POST') {
          return send(res, 200, await service.attach(decodeURIComponent(m[1]!)));
        }
        if ((m = path.match(/^\/api\/catalog\/(.+)$/)) && req.method === 'GET') {
          return send(res, 200, service.lookup(decodeURIComponent(m[1]!)));
        }
        if (path === '/api/code-info' && req.method === 'POST') {
          const b = await readJson(req);
          return send(res, 200, service.codeInfo(String(b.raw ?? '')));
        }
      }
      return send(res, 404, { error: 'Нет такого адреса' });
    } catch (err) {
      return send(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });
}
