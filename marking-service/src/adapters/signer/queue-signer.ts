/**
 * Подпись через очередь: сервис кладёт задание, «помощник подписи» на ПК с
 * флешкой (src/agent) забирает его, подписывает через КриптоПро и возвращает.
 * Ключ УКЭП не покидает ПК.
 */
import type { Store } from '../../core/store.js';
import type { SignerPort, SignRequest } from './types.js';

export class QueueSigner implements SignerPort {
  constructor(
    private readonly store: Store,
    private readonly timeoutMs = 90_000,
    private readonly pollMs = 500,
  ) {}

  async sign(req: SignRequest): Promise<{ signature: string }> {
    const id = this.store.addSignJob(req.mode, req.purpose, req.data);
    const until = Date.now() + this.timeoutMs;
    while (Date.now() < until) {
      const j = this.store.signJob(id);
      if (j?.status === 'DONE' && j.signature) return { signature: j.signature };
      if (j?.status === 'FAILED') throw new Error(`Помощник подписи вернул ошибку: ${j.error ?? 'без описания'}`);
      await new Promise((r) => setTimeout(r, this.pollMs));
    }
    throw new Error(
      'Помощник подписи не ответил. Проверьте, что ПК склада включён, помощник запущен и флешка с подписью вставлена.',
    );
  }
}
