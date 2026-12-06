import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/core/store.js';
import { CrptAdapter } from '../src/adapters/marking/crpt.js';
import { QueueSigner } from '../src/adapters/signer/queue-signer.js';
import { csptestArgs } from '../src/adapters/signer/csptest-signer.js';
import type { SignerPort, SignRequest } from '../src/adapters/signer/types.js';
import { MarkingService, type CodeSource } from '../src/app/marking-service.js';
import type { MarketplacePort, Shipment } from '../src/adapters/marketplace/types.js';
import { GS } from '../src/core/datamatrix.js';
import { labelsHtml } from '../src/labels/label.js';

const GTIN = '04630776007017'; // labrov-nadpis-L
const code = (serial: string) => `01${GTIN}21${serial}${GS}91EE12${GS}92CRYPTO${serial}`;

// ---------- адаптер ЧЗ ----------

function fakeSigner(log: SignRequest[]): SignerPort {
  return { sign: async (r) => (log.push(r), { signature: `SIG(${r.mode})` }) };
}

test('ЧЗ: вход по подписи → заказ кодов с X-Signature → статус → коды', async () => {
  const store = new Store(':memory:');
  const signs: SignRequest[] = [];
  const calls: { method: string; path: string; headers: Record<string, string>; body?: string }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(String(url));
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ method: init.method ?? 'GET', path: u.pathname + u.search, headers, body: init.body as string });
    if (u.pathname.endsWith('/auth/key')) return new Response(JSON.stringify({ uuid: 'U-1', data: 'RANDOMDATA' }));
    if (u.pathname.includes('/auth/simpleSignIn/')) return new Response(JSON.stringify({ token: 'TOKEN-1' }));
    if (u.pathname === '/api/v3/order') return new Response(JSON.stringify({ omsId: 'OMS', orderId: 'ORD-1' }));
    if (u.pathname === '/api/v3/order/status') return new Response(JSON.stringify([{ bufferStatus: 'ACTIVE', availableCodes: 2 }]));
    if (u.pathname === '/api/v3/codes') return new Response(JSON.stringify({ codes: [code('AAAAAAAAAAAAA'), code('BBBBBBBBBBBBB')] }));
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;

  const crpt = new CrptAdapter(
    { trueApiUrl: 'https://t/api/v3/true-api', suzUrl: 'https://suz', omsId: 'OMS', omsConnection: 'CONN',
      productGroup: 'lp', templateId: 10, releaseMethodType: 'PRODUCTION', fetchImpl, pollMs: 1 },
    fakeSigner(signs),
    store,
  );
  const { orderId } = await crpt.orderCodes(GTIN, 2);
  assert.equal(orderId, 'ORD-1');
  const codes = await crpt.waitAndFetch(orderId, GTIN, 2);
  assert.equal(codes.length, 2);

  // Вход: присоединённая подпись случайных данных, токен через simpleSignIn/{omsConnection}
  assert.equal(signs[0]!.mode, 'attached');
  assert.equal(Buffer.from(signs[0]!.data, 'base64').toString(), 'RANDOMDATA');
  assert.ok(calls.some((c) => c.path === '/api/v3/true-api/auth/simpleSignIn/CONN'));

  // Заказ: тело lp, подпись открепленная ровно этого тела, clientToken
  const order = calls.find((c) => c.path.startsWith('/api/v3/order?'))!;
  const body = JSON.parse(order.body!);
  assert.equal(body.productGroup, 'lp');
  assert.deepEqual(body.products[0], { gtin: GTIN, quantity: 2, serialNumberType: 'OPERATOR', templateId: 10, cisType: 'UNIT' });
  assert.equal(body.attributes.releaseMethodType, 'PRODUCTION');
  assert.equal(order.headers.clientToken, 'TOKEN-1');
  assert.equal(order.headers['X-Signature'], 'SIG(detached)');
  const orderSign = signs.find((s) => s.mode === 'detached')!;
  assert.equal(Buffer.from(orderSign.data, 'base64').toString(), order.body);

  // Токен закэширован: второй заказ без повторного входа
  await crpt.orderCodes(GTIN, 1);
  assert.equal(calls.filter((c) => c.path.endsWith('/auth/key')).length, 1);
});

test('ЧЗ: СУЗ отклонил заказ — понятная ошибка', async () => {
  const store = new Store(':memory:');
  store.kvSet('crpt_suz_token', 'T', 60_000);
  const fetchImpl = (async (url: string) => {
    const p = new URL(String(url)).pathname;
    if (p === '/api/v3/order/status') {
      return new Response(JSON.stringify([{ bufferStatus: 'REJECTED', rejectionReason: 'GTIN не найден в реестре' }]));
    }
    return new Response('{}');
  }) as unknown as typeof fetch;
  const crpt = new CrptAdapter(
    { trueApiUrl: 'https://t', suzUrl: 'https://suz', omsId: 'O', omsConnection: 'C', productGroup: 'lp', templateId: 10,
      releaseMethodType: 'PRODUCTION', fetchImpl, pollMs: 1 },
    fakeSigner([]),
    store,
  );
  await assert.rejects(crpt.waitAndFetch('X', GTIN, 1), /GTIN не найден в реестре/);
});

// ---------- сценарий: коды под отправление ----------

const shipment = (id: string, n: number): Shipment => ({
  id, marketplace: 'fake', warehouseId: 'W', status: 'awaiting_packaging', markRequiredSkus: [],
  units: Array.from({ length: n }, (_, i) => ({ index: i, sku: '6388684692', offerId: 'labrov-nadpis-L', name: 'Ф' })),
});

function fakeMarketplace(list: Shipment[]): MarketplacePort {
  return {
    name: 'fake',
    listPending: async () => list,
    getShipment: async (id) => list.find((s) => s.id === id) ?? null,
    validateMarks: async () => ({ ok: true, dryRun: false, errors: [] }),
    attachMarks: async () => ({ ok: true, dryRun: false, errors: [] }),
  };
}

function fakeSource(serials: string[]): CodeSource & { orders: number[] } {
  const orders: number[] = [];
  let i = 0;
  return {
    orders,
    orderCodes: async (_g, q) => (orders.push(q), { orderId: `ORD-${orders.length}` }),
    waitAndFetch: async (_o, _g, q) => serials.slice(i, (i += q)).map(code),
  };
}

function setup(list: Shipment[], serials: string[]) {
  const store = new Store(':memory:');
  store.upsertCatalog([{ offerId: 'labrov-nadpis-L', gtin: GTIN, size: 'L', color: 'черный' }]);
  const src = fakeSource(serials);
  return { store, src, svc: new MarkingService(store, fakeMarketplace(list), src) };
}

test('коды под отправление: заказ → закрепление → этикетки → строгий скан', async () => {
  const { svc, src } = setup([shipment('P1', 2)], ['A000000000001', 'A000000000002']);
  const r = await svc.requestCodes('P1');
  assert.equal(r.ok, true);
  assert.deepEqual(src.orders, [2]);

  // повторный вызов ничего не заказывает
  await svc.requestCodes('P1');
  assert.deepEqual(src.orders, [2]);

  const labels = await svc.labels('P1');
  assert.equal(labels.length, 2);
  assert.equal(labels[0]!.offerId, 'labrov-nadpis-L');

  // Скан чужой наклейки с тем же GTIN, но не той, что напечатана для позиции №1
  const wrong = await svc.scan('P1', 0, code('A000000000002'));
  assert.equal(!wrong.ok && wrong.error, 'NOT_RESERVED_CODE');
  // Правильная наклейка
  assert.equal((await svc.scan('P1', 0, code('A000000000001'))).ok, true);
  assert.equal((await svc.scan('P1', 1, code('A000000000002'))).ok, true);
  const q = await svc.shipment('P1');
  assert.equal(q!.readyToAttach, true);
});

test('снятый свой код возвращается в запас и уходит в следующий заказ без нового заказа в СУЗ', async () => {
  const { svc, src, store } = setup([shipment('P1', 1), shipment('P2', 1)], ['B000000000001']);
  await svc.requestCodes('P1');
  assert.equal(svc.unbind('P1', 0), true);
  assert.equal(store.freeCodes(GTIN, 5).length, 1);
  const r = await svc.requestCodes('P2');
  assert.equal(r.ok, true);
  assert.deepEqual(src.orders, [1]); // второй раз в СУЗ не ходили
});

test('без источника кодов — понятный отказ', async () => {
  const store = new Store(':memory:');
  const svc = new MarkingService(store, fakeMarketplace([shipment('P1', 1)]));
  const r = await svc.requestCodes('P1');
  assert.equal(r.ok, false);
  assert.match(r.message, /выключен/);
});

// ---------- подпись ----------

test('очередь подписи: задание → помощник подписал → сервис получил подпись', async () => {
  const store = new Store(':memory:');
  const signer = new QueueSigner(store, 5_000, 5);
  const pending = signer.sign({ data: 'QUJD', mode: 'detached', purpose: 'тест' });
  await new Promise((r) => setTimeout(r, 20));
  const job = store.takeSignJob()!;
  assert.equal(job.data, 'QUJD');
  store.finishSignJob(job.id, { signature: 'SIGNED' });
  assert.deepEqual(await pending, { signature: 'SIGNED' });
});

test('очередь подписи: ошибка помощника доходит до сервиса', async () => {
  const store = new Store(':memory:');
  const signer = new QueueSigner(store, 5_000, 5);
  const pending = signer.sign({ data: 'QQ==', mode: 'attached', purpose: 'тест' });
  await new Promise((r) => setTimeout(r, 20));
  const job = store.takeSignJob()!;
  store.finishSignJob(job.id, { error: 'флешка не вставлена' });
  await assert.rejects(pending, /флешка не вставлена/);
});

test('csptest: открепленная подпись — флаг -detached, присоединённая — без', () => {
  const o = { csptestPath: 'csptest.exe', certificate: 'ABCDEF', pin: '1234' };
  const d = csptestArgs(o, 'detached', 'in', 'out');
  const a = csptestArgs(o, 'attached', 'in', 'out');
  assert.ok(d.includes('-detached'));
  assert.ok(!a.includes('-detached'));
  assert.deepEqual(d.slice(0, 8), ['-sfsign', '-sign', '-in', 'in', '-out', 'out', '-my', 'ABCDEF']);
  assert.ok(d.includes('-password'));
});

// ---------- этикетка ----------

test('этикетка: Data Matrix в SVG, артикул и размер, формат 58×40', () => {
  const html = labelsHtml(
    [{ fullCode: code('A000000000001'), gtin: GTIN, serial: 'A000000000001', offerId: 'labrov-nadpis-L', size: 'L', color: 'черный', shipmentId: 'P1', position: 1 }],
    { autoPrint: false },
  );
  assert.match(html, /<svg/);
  assert.match(html, /labrov-nadpis-L/);
  assert.match(html, /size: 58mm 40mm/);
});

test('этикетка заказа Ozon: крупно последние 4 цифры номера заказа', async () => {
  const { ozonShortNumber } = await import('../src/labels/label.js');
  assert.equal(ozonShortNumber('0113437356-1221-1'), '1221');
  assert.equal(ozonShortNumber('58184913-0243-1'), '0243');
  const html = labelsHtml(
    [{ fullCode: code('A000000000001'), gtin: GTIN, serial: 'A000000000001', offerId: 'labrov-nadpis-L', size: 'L',
       color: 'черный', shipmentId: '0113437356-1221-1', position: 1, marketplace: 'ozon' }],
    { autoPrint: false },
  );
  assert.match(html, /<div class="big">1221<\/div>/);
  assert.match(html, /0113437356-<b>1221<\/b>-1/);
  assert.doesNotMatch(html, /labrov-nadpis-L/); // вместо артикула — номер заказа
});
