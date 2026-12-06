/**
 * Адаптер Честного знака: вход в API и заказ кодов в СУЗ (лёгкая промышленность).
 *
 * По официальной спецификации «API СУЗ 3.0» (ЦРПТ):
 *  - токен СУЗ: GET {trueApi}/auth/key → подписать data (присоединённая CMS,
 *    base64) → POST {trueApi}/auth/simpleSignIn/{omsConnection} {uuid, data};
 *    токен живёт до 10 часов, передаётся в заголовке clientToken;
 *  - заказ: POST {suz}/api/v3/order?omsId=… + X-Signature (открепленная CMS
 *    тела запроса как есть, base64); тело для lp: productGroup "lp",
 *    products[{gtin, quantity, serialNumberType, templateId 10, cisType UNIT}],
 *    attributes.releaseMethodType (PRODUCTION — сделано в РФ);
 *  - статус: GET /api/v3/order/status?omsId&orderId&gtin → bufferStatus
 *    (PENDING / ACTIVE / EXHAUSTED / REJECTED / CLOSED), availableCodes;
 *  - коды: GET /api/v3/codes?omsId&orderId&gtin&quantity → codes[] (с GS);
 *  - закрыть заказ: POST /api/v3/order/close {orderId} + X-Signature.
 *  - отчёт о нанесении для лёгкой промышленности ЧЗ формирует сам.
 */
import type { Store } from '../../core/store.js';
import type { SignerPort } from '../signer/types.js';

export interface CrptOptions {
  trueApiUrl: string; // https://markirovka.crpt.ru/api/v3/true-api | sandbox
  suzUrl: string; // https://suzgrid.crpt.ru | https://suz.sandbox.crptech.ru
  omsId: string;
  omsConnection: string;
  productGroup: string; // lp
  templateId: number; // 10 для lp
  releaseMethodType: string; // PRODUCTION
  contactPerson?: string;
  fetchImpl?: typeof fetch;
  pollMs?: number;
  pollTries?: number;
}

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const TOKEN_KEY = 'crpt_suz_token';
const TOKEN_TTL = 9 * 3600_000; // меньше 10 часов, чтобы не упереться в край

export class CrptAdapter {
  readonly name = 'crpt';
  constructor(
    private readonly o: CrptOptions,
    private readonly signer: SignerPort,
    private readonly store: Store,
  ) {}

  private get f() {
    return this.o.fetchImpl ?? fetch;
  }

  /** Токен СУЗ: из кэша или новый (подпись через помощника). */
  async suzToken(force = false): Promise<string> {
    if (!force) {
      const cached = this.store.kvGet(TOKEN_KEY);
      if (cached) return cached;
    }
    const keyRes = await this.f(`${this.o.trueApiUrl}/auth/key`, { headers: { Accept: 'application/json' } });
    if (!keyRes.ok) throw new Error(`ЧЗ auth/key: ${keyRes.status} ${await keyRes.text()}`);
    const { uuid, data } = (await keyRes.json()) as { uuid: string; data: string };
    const { signature } = await this.signer.sign({
      data: Buffer.from(data, 'utf8').toString('base64'),
      mode: 'attached',
      purpose: 'Вход в Честный знак (токен СУЗ)',
    });
    const res = await this.f(`${this.o.trueApiUrl}/auth/simpleSignIn/${this.o.omsConnection}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ uuid, data: signature }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`ЧЗ simpleSignIn: ${res.status} ${text}`);
    const token = (JSON.parse(text) as { token?: string }).token;
    if (!token) throw new Error('ЧЗ не вернул токен');
    this.store.kvSet(TOKEN_KEY, token, TOKEN_TTL);
    return token;
  }

  private async suz(method: 'GET' | 'POST', path: string, body?: Json, retry = true): Promise<Json> {
    const token = await this.suzToken();
    const headers: Record<string, string> = { Accept: 'application/json', clientToken: token };
    let payload: string | undefined;
    if (body !== undefined) {
      // Подписываем ровно ту строку, которую отправляем.
      payload = JSON.stringify(body);
      const { signature } = await this.signer.sign({
        data: Buffer.from(payload, 'utf8').toString('base64'),
        mode: 'detached',
        purpose: `СУЗ ${path.split('?')[0]}`,
      });
      headers['Content-Type'] = 'application/json';
      headers['X-Signature'] = signature;
    }
    const res = await this.f(`${this.o.suzUrl}${path}`, { method, headers, body: payload });
    const text = await res.text();
    if (res.status === 401 && retry) {
      this.store.kvSet(TOKEN_KEY, '', 1); // токен протух — получить новый и повторить один раз
      await this.suzToken(true);
      return this.suz(method, path, body, false);
    }
    let json: Json = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text };
    }
    if (!res.ok) {
      const msg = json.globalErrors?.map((e: Json) => e.error ?? e).join('; ') ?? json.message ?? text;
      throw new Error(`СУЗ ${res.status} ${path.split('?')[0]}: ${msg}`);
    }
    return json;
  }

  async orderCodes(gtin: string, quantity: number): Promise<{ orderId: string }> {
    const attributes: Json = { releaseMethodType: this.o.releaseMethodType };
    if (this.o.contactPerson) attributes.contactPerson = this.o.contactPerson;
    const r = await this.suz('POST', `/api/v3/order?omsId=${this.o.omsId}`, {
      productGroup: this.o.productGroup,
      products: [{ gtin, quantity, serialNumberType: 'OPERATOR', templateId: this.o.templateId, cisType: 'UNIT' }],
      attributes,
    });
    if (!r.orderId) throw new Error(`СУЗ не вернул номер заказа: ${JSON.stringify(r)}`);
    return { orderId: String(r.orderId) };
  }

  async orderStatus(orderId: string, gtin: string): Promise<{ bufferStatus: string; available: number; rejectionReason?: string }> {
    const r = await this.suz('GET', `/api/v3/order/status?omsId=${this.o.omsId}&orderId=${orderId}&gtin=${gtin}`);
    const b = (Array.isArray(r) ? r[0] : r) as Json;
    return { bufferStatus: String(b?.bufferStatus ?? ''), available: Number(b?.availableCodes ?? 0), rejectionReason: b?.rejectionReason };
  }

  /** Дождаться, пока СУЗ сгенерирует коды, и забрать их. */
  async waitAndFetch(orderId: string, gtin: string, quantity: number): Promise<string[]> {
    const tries = this.o.pollTries ?? 60;
    const pause = this.o.pollMs ?? 2000;
    for (let i = 0; i < tries; i++) {
      const s = await this.orderStatus(orderId, gtin);
      if (s.bufferStatus === 'REJECTED') throw new Error(`СУЗ отклонил заказ: ${s.rejectionReason ?? 'без причины'}`);
      if (s.bufferStatus === 'ACTIVE' && s.available >= quantity) break;
      if (s.bufferStatus === 'EXHAUSTED' || s.bufferStatus === 'CLOSED') break;
      await new Promise((r) => setTimeout(r, pause));
    }
    const r = await this.suz('GET', `/api/v3/codes?omsId=${this.o.omsId}&orderId=${orderId}&gtin=${gtin}&quantity=${quantity}`);
    return ((r.codes ?? []) as unknown[]).map(String);
  }

  async closeOrder(orderId: string): Promise<void> {
    await this.suz('POST', `/api/v3/order/close?omsId=${this.o.omsId}`, { orderId });
  }
}
