/**
 * Помощник подписи — запускается на ПК склада, где вставлена флешка с УКЭП
 * сотрудника (подписывает по МЧД) и стоит КриптоПро.
 *
 * Раз в секунду спрашивает у сервиса «есть что подписать?», подписывает через
 * csptest и отдаёт подпись. Ключ никуда не передаётся — только подпись.
 *
 * Настройки (agent .env):
 *   MARKING_SERVICE_URL   — адрес сервиса, напр. https://marking.example.ru
 *   MARKING_AGENT_TOKEN   — токен помощника (тот же, что в .env сервиса)
 *   CSPTEST_PATH          — C:\Program Files\Crypto Pro\CSP\csptest.exe
 *   SIGN_CERT             — отпечаток сертификата сотрудника
 *   SIGN_PIN              — PIN контейнера (если задан)
 *
 * Запуск: npm run agent
 */
import { CsptestSigner } from '../adapters/signer/csptest-signer.js';

const url = (process.env.MARKING_SERVICE_URL ?? 'http://localhost:8790').replace(/\/$/, '');
const token = process.env.MARKING_AGENT_TOKEN ?? '';
const signer = new CsptestSigner({
  csptestPath: process.env.CSPTEST_PATH ?? 'C:\\Program Files\\Crypto Pro\\CSP\\csptest.exe',
  certificate: process.env.SIGN_CERT ?? '',
  pin: process.env.SIGN_PIN || undefined,
});

if (!process.env.SIGN_CERT) {
  console.error('Не задан SIGN_CERT — отпечаток сертификата для подписи.');
  process.exit(1);
}

const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

async function tick(): Promise<boolean> {
  const res = await fetch(`${url}/agent/sign-jobs/next`, { headers });
  if (res.status === 204) return false;
  if (!res.ok) throw new Error(`Сервис ответил ${res.status}: ${await res.text()}`);
  const job = (await res.json()) as { id: number; mode: 'attached' | 'detached'; purpose: string; data: string };
  let body: Record<string, string>;
  try {
    const { signature } = await signer.sign({ data: job.data, mode: job.mode, purpose: job.purpose });
    body = { signature };
    console.log(new Date().toLocaleTimeString('ru'), `подписано: ${job.purpose}`);
  } catch (err) {
    body = { error: err instanceof Error ? err.message : String(err) };
    console.error(new Date().toLocaleTimeString('ru'), `ошибка подписи: ${job.purpose}: ${body.error}`);
  }
  await fetch(`${url}/agent/sign-jobs/${job.id}`, { method: 'POST', headers, body: JSON.stringify(body) });
  return true;
}

console.log(`Помощник подписи запущен. Сервис: ${url}`);
for (;;) {
  try {
    const worked = await tick();
    if (!worked) await new Promise((r) => setTimeout(r, 1000));
  } catch (err) {
    console.error('Нет связи с сервисом:', err instanceof Error ? err.message : err);
    await new Promise((r) => setTimeout(r, 5000));
  }
}
