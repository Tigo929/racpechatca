import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCode, isValidGtin, toGtin14, GS } from '../src/core/datamatrix.js';
import { verifyScan } from '../src/core/verify.js';
import { entryFromName } from '../src/core/catalog-import.js';
import { canMove } from '../src/core/lifecycle.js';

// Реальный код из отправления Ozon 0113437356-1221-1 (06.12.2026).
const REAL = `0104674492862031215` + `4Bj=CQhBXsWr${GS}91EE12${GS}92kxCY0XJ5scyEJ3QiW8lViA+JE/rWmtCycnJPTjoMn0o=`;

test('GTIN: контрольная цифра', () => {
  assert.equal(isValidGtin('04674492862031'), true);
  assert.equal(isValidGtin('04674492862032'), false);
  assert.equal(toGtin14('4630776008632'), '04630776008632');
});

test('разбор кода с разделителями GS', () => {
  const r = parseCode(REAL);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.code.gtin, '04674492862031');
  assert.equal(r.code.serial, '54Bj=CQhBXsWr');
  assert.equal(r.code.verificationKey, 'EE12');
  assert.equal(r.code.cis, '01046744928620312154Bj=CQhBXsWr');
  assert.equal(r.code.full, REAL);
});

test('разбор кода, когда сканер потерял GS', () => {
  const r = parseCode(REAL.replaceAll(GS, ''));
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.code.serial, '54Bj=CQhBXsWr');
  assert.equal(r.code.verificationKey, 'EE12');
  assert.equal(r.code.full, REAL); // восстановили разделители
});

test('разделитель в виде <GS> и \\x1d', () => {
  const a = parseCode(REAL.replaceAll(GS, '<GS>'));
  const b = parseCode(REAL.replaceAll(GS, '\\x1d'));
  assert.ok(a.ok && b.ok);
});

test('штрихкод Ozon — не код ЧЗ', () => {
  const r = parseCode('OZN5601064991');
  assert.deepEqual(r, { ok: false, error: 'NOT_GS1' });
});

test('справочник: артикул из названия Нацкаталога', () => {
  const e = entryFromName('4630776008632', 'Футболка, цвет белый, артикул ПАПА-white-S, размер S', 'Опубликована');
  assert.deepEqual(
    { offerId: e?.offerId, gtin: e?.gtin, size: e?.size, color: e?.color },
    { offerId: 'ПАПА-white-S', gtin: '04630776008632', size: 'S', color: 'белый' },
  );
  assert.equal(entryFromName('2900918178601', 'Футболка черная, размер S'), null);
});

const expected = { offerId: 'labrov-nadpis-L', gtin: '04674492862031' };

test('проверка: подходящий код', () => {
  const r = verifyScan({ raw: REAL, shipmentId: 'A', itemIndex: 0, offerId: 'labrov-nadpis-L', expected, known: null });
  assert.equal(r.ok, true);
});

test('проверка: ЧУЖОЙ код — другой GTIN', () => {
  const r = verifyScan({
    raw: REAL,
    shipmentId: 'A',
    itemIndex: 0,
    offerId: 'cat-3-4-black-S',
    expected: { offerId: 'cat-3-4-black-S', gtin: '04630776006089' },
    known: null,
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.error, 'WRONG_GTIN');
});

test('проверка: у артикула нет GTIN', () => {
  const r = verifyScan({ raw: REAL, shipmentId: 'A', itemIndex: 0, offerId: 'x', expected: null, known: null });
  assert.equal(!r.ok && r.error, 'NO_GTIN_FOR_OFFER');
});

test('проверка: код уже привязан к другому отправлению', () => {
  const known = {
    cis: '01046744928620312154Bj=CQhBXsWr', full: REAL, gtin: expected.gtin, status: 'SCANNED' as const,
    shipmentId: 'B', offerId: expected.offerId, sku: '1', itemIndex: 0, updatedAt: '',
  };
  const r = verifyScan({ raw: REAL, shipmentId: 'A', itemIndex: 0, offerId: expected.offerId, expected, known });
  assert.equal(!r.ok && r.error, 'USED_ELSEWHERE');
  // повторный скан на ту же позицию — можно
  const same = verifyScan({ raw: REAL, shipmentId: 'B', itemIndex: 0, offerId: expected.offerId, expected, known });
  assert.equal(same.ok, true);
});

test('проверка: код уже отгружен', () => {
  const known = {
    cis: '01046744928620312154Bj=CQhBXsWr', full: REAL, gtin: expected.gtin, status: 'SHIPPED' as const,
    shipmentId: 'A', offerId: expected.offerId, sku: '1', itemIndex: 0, updatedAt: '',
  };
  const r = verifyScan({ raw: REAL, shipmentId: 'A', itemIndex: 0, offerId: expected.offerId, expected, known });
  assert.equal(!r.ok && r.error, 'ALREADY_FINISHED');
});

test('жизнь кода: нельзя отгрузить несверенный', () => {
  assert.equal(canMove('ORDERED', 'SHIPPED'), false);
  assert.equal(canMove('SCANNED', 'ATTACHED'), true);
  assert.equal(canMove('SPOILED', 'SCANNED'), false);
});
