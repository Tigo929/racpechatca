import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/core/store.js';
import { MarkingService } from '../src/app/marking-service.js';
import { OzonAdapter } from '../src/adapters/marketplace/ozon.js';
import type { MarketplacePort, Shipment } from '../src/adapters/marketplace/types.js';
import { GS } from '../src/core/datamatrix.js';

const CODE_A = `0104674492862031215` + `4Bj=CQhBXsWr${GS}91EE12${GS}92AAAA`;
const CODE_B = `0104674492862031215` + `9ZZZZZZZZZZZZ${GS}91EE12${GS}92BBBB`;

function fakeMarketplace(shipments: Shipment[], attachOk = true): MarketplacePort & { attached: unknown[] } {
  const attached: unknown[] = [];
  return {
    name: 'fake',
    attached,
    listPending: async () => shipments,
    getShipment: async (id) => shipments.find((s) => s.id === id) ?? null,
    validateMarks: async () => ({ ok: true, dryRun: false, errors: [] }),
    attachMarks: async (id, marks) => {
      attached.push({ id, marks });
      return { ok: attachOk, dryRun: false, errors: attachOk ? [] : ['bad'] };
    },
  };
}

const shipment = (id: string, units: number): Shipment => ({
  id,
  marketplace: 'fake',
  warehouseId: 'W1',
  status: 'awaiting_packaging',
  markRequiredSkus: [],
  units: Array.from({ length: units }, (_, i) => ({ index: i, sku: '6388684692', offerId: 'labrov-nadpis-L', name: 'Футболка' })),
});

function setup(ships: Shipment[]) {
  const store = new Store(':memory:');
  store.upsertCatalog([{ offerId: 'labrov-nadpis-L', gtin: '04674492862031' }]);
  const mp = fakeMarketplace(ships);
  return { store, mp, svc: new MarkingService(store, mp) };
}

test('скан → привязка → передача в маркетплейс', async () => {
  const { mp, svc, store } = setup([shipment('P1', 2)]);
  let q = (await svc.queue())[0]!;
  assert.equal(q.readyToAttach, false);

  assert.equal((await svc.scan('P1', 0, CODE_A)).ok, true);
  // тот же код на вторую футболку — нельзя
  const dup = await svc.scan('P1', 1, CODE_A);
  assert.equal(dup.ok, false);
  assert.equal(!dup.ok && dup.error, 'USED_ELSEWHERE');

  assert.equal((await svc.scan('P1', 1, CODE_B)).ok, true);
  q = (await svc.shipment('P1'))!;
  assert.equal(q.readyToAttach, true);

  const r = await svc.attach('P1');
  assert.equal(r.ok, true);
  assert.equal(mp.attached.length, 1);
  assert.equal(store.codesForShipment('P1').every((c) => c.status === 'ATTACHED'), true);
});

test('код из одного отправления не уйдёт в другое', async () => {
  const { svc } = setup([shipment('P1', 1), shipment('P2', 1)]);
  assert.equal((await svc.scan('P1', 0, CODE_A)).ok, true);
  const r = await svc.scan('P2', 0, CODE_A);
  assert.equal(!r.ok && r.error, 'USED_ELSEWHERE');
});

test('нельзя передать, пока не всё отсканировано', async () => {
  const { svc, mp } = setup([shipment('P1', 2)]);
  await svc.scan('P1', 0, CODE_A);
  const r = await svc.attach('P1');
  assert.equal(r.ok, false);
  assert.equal(mp.attached.length, 0);
});

test('переклеили наклейку: новый скан заменяет код позиции', async () => {
  const { svc, store } = setup([shipment('P1', 1)]);
  await svc.scan('P1', 0, CODE_A);
  await svc.scan('P1', 0, CODE_B);
  const codes = store.codesForShipment('P1');
  assert.equal(codes.length, 1);
  assert.equal(codes[0]!.full, CODE_B);
});

test('Ozon: запись выключена — dry-run, без запросов на запись', async () => {
  const calls: string[] = [];
  const fetchImpl = (async (url: string) => {
    calls.push(String(url));
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;
  const oz = new OzonAdapter({ clientId: '1', apiKey: 'k', baseUrl: 'https://x', warehouseIds: [], writeEnabled: false, fetchImpl });
  const r = await oz.attachMarks('P1', [{ sku: '1', mark: CODE_A }]);
  assert.equal(r.dryRun, true);
  assert.equal(calls.length, 0);
});

test('Ozon: отправления разворачиваются по штукам и фильтруются по складу', async () => {
  const fetchImpl = (async () =>
    new Response(
      JSON.stringify({
        result: {
          has_next: false,
          postings: [
            { posting_number: 'A', status: 'awaiting_packaging', delivery_method: { warehouse_id: 111 },
              products: [{ sku: 5, offer_id: 'x-L', name: 'Ф', quantity: 2 }],
              requirements: { products_requiring_mandatory_mark: [5] } },
            { posting_number: 'B', status: 'awaiting_packaging', delivery_method: { warehouse_id: 222 },
              products: [{ sku: 6, offer_id: 'y-M', name: 'Ф', quantity: 1 }] },
          ],
        },
      }),
      { status: 200 },
    )) as unknown as typeof fetch;
  const oz = new OzonAdapter({ clientId: '1', apiKey: 'k', baseUrl: 'https://x', warehouseIds: ['111'], writeEnabled: false, fetchImpl });
  const list = await oz.listPending();
  assert.equal(list.length, 1);
  assert.equal(list[0]!.units.length, 2);
  assert.deepEqual(list[0]!.markRequiredSkus, ['5']);
});

test('Ozon: запись включена — create-or-get → set → status', async () => {
  const calls: string[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const path = new URL(String(url)).pathname;
    calls.push(path);
    if (path.endsWith('create-or-get')) {
      return new Response(JSON.stringify({ multi_box_qty: 1, products: [{ product_id: 1, quantity: 1, exemplars: [{ exemplar_id: 77 }] }] }));
    }
    if (path.endsWith('/set')) {
      const body = JSON.parse(String(init.body));
      assert.equal(body.products[0].exemplars[0].marks[0].mark, CODE_A);
      assert.equal(body.products[0].exemplars[0].exemplar_id, 77);
      return new Response('{}');
    }
    return new Response(JSON.stringify({ status: 'ship_available', products: [] }));
  }) as unknown as typeof fetch;
  const oz = new OzonAdapter({ clientId: '1', apiKey: 'k', baseUrl: 'https://x', warehouseIds: [], writeEnabled: true, fetchImpl, statusPollMs: 1 });
  const r = await oz.attachMarks('P1', [{ sku: '1', mark: CODE_A }]);
  assert.equal(r.ok, true);
  assert.deepEqual(calls, [
    '/v6/fbs/posting/product/exemplar/create-or-get',
    '/v6/fbs/posting/product/exemplar/set',
    '/v5/fbs/posting/product/exemplar/status',
  ]);
});
