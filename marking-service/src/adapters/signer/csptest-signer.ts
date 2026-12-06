/**
 * Подпись через КриптоПро (csptest.exe) на этом же компьютере.
 *
 * Используется помощником подписи (src/agent) или самим сервисом, если он
 * запущен на ПК с флешкой (SIGNER=csptest).
 *
 *   attached — присоединённая CMS (вход в API: подписываются данные auth/key);
 *   detached — открепленная CMS (X-Signature для СУЗ, документы ГИС МТ).
 *
 * Данные приходят в base64; подписываются их байты как есть.
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SignerPort, SignRequest } from './types.js';

export interface CsptestOptions {
  csptestPath: string;
  /** Отпечаток или имя (DName) сертификата в хранилище «Личное» текущего пользователя. */
  certificate: string;
  pin?: string;
}

export function csptestArgs(o: CsptestOptions, mode: SignRequest['mode'], inFile: string, outFile: string): string[] {
  const args = ['-sfsign', '-sign', '-in', inFile, '-out', outFile, '-my', o.certificate, '-base64', '-add', '-silent'];
  if (mode === 'detached') args.push('-detached');
  if (o.pin) args.push('-password', o.pin);
  return args;
}

export class CsptestSigner implements SignerPort {
  constructor(private readonly o: CsptestOptions) {}

  async sign(req: SignRequest): Promise<{ signature: string }> {
    const dir = mkdtempSync(join(tmpdir(), 'marking-sign-'));
    const inFile = join(dir, 'data.bin');
    const outFile = join(dir, 'sig.b64');
    try {
      writeFileSync(inFile, Buffer.from(req.data, 'base64'));
      await new Promise<void>((resolve, reject) => {
        execFile(this.o.csptestPath, csptestArgs(this.o, req.mode, inFile, outFile), { timeout: 60_000 }, (err, stdout, stderr) => {
          if (err) reject(new Error(`csptest: ${(stderr || stdout || err.message).toString().slice(-500)}`));
          else resolve();
        });
      });
      // -base64 даёт base64 с переносами строк — убираем, СУЗ их не принимает.
      const signature = readFileSync(outFile, 'utf8').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
      if (!signature) throw new Error('csptest вернул пустую подпись');
      return { signature };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
