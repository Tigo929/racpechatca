/**
 * Этикетка кода маркировки для термопринтера (по умолчанию 58×40 мм).
 *
 * Data Matrix строится как GS1: первым символом FNC1, разделители GS между
 * полями тоже кодируются как FNC1 — так требует ЧЗ (иначе код не прочитается
 * как код маркировки). Печать — из браузера: страница сразу открывает диалог
 * печати, одна этикетка на страницу.
 */
import bwipjs from 'bwip-js';
import { GS } from '../core/datamatrix.js';

export function dataMatrixSvg(fullCode: string): string {
  const text = '^FNC1' + fullCode.replace(/\^/g, '^094').split(GS).join('^FNC1');
  return bwipjs.toSVG({ bcid: 'datamatrix', text, parse: true, parsefnc: true, scale: 3, padding: 0 } as never);
}

export interface LabelItem {
  fullCode: string;
  gtin: string;
  serial: string;
  offerId: string;
  size?: string | null;
  color?: string | null;
  shipmentId: string;
  position: number;
  /** ozon — на этикетке крупно последние 4 цифры номера заказа, как на наклейке Ozon. */
  marketplace?: string;
}

function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

/**
 * Короткий номер заказа Ozon: последние 4 цифры номера заказа (без хвоста
 * отправления «-1»). 0113437356-1221-1 → 1221. Так упаковщик сверяет нашу
 * этикетку с наклейкой Ozon одним взглядом.
 */
export function ozonShortNumber(postingNumber: string): string {
  const order = postingNumber.replace(/-\d+$/, '');
  return order.replace(/\D/g, '').slice(-4);
}

/** Номер отправления с выделенными последними 4 цифрами заказа. */
function ozonNumberHtml(postingNumber: string): string {
  const order = postingNumber.replace(/-\d+$/, '');
  const tail = postingNumber.slice(order.length);
  return `${esc(order.slice(0, -4))}<b>${esc(order.slice(-4))}</b>${esc(tail)}`;
}

export function labelsHtml(items: LabelItem[], opts: { widthMm?: number; heightMm?: number; autoPrint?: boolean } = {}): string {
  const w = opts.widthMm ?? 58;
  const h = opts.heightMm ?? 40;
  const pages = items
    .map((it) => {
      const ozon = it.marketplace === 'ozon';
      // Заголовок: у заказа Ozon — крупные 4 цифры номера (как на наклейке Ozon), иначе артикул.
      const head = ozon
        ? `<div class="big">${esc(ozonShortNumber(it.shipmentId))}</div><div class="num">${ozonNumberHtml(it.shipmentId)}</div>`
        : `<div class="art">${esc(it.offerId)}</div>`;
      return `
    <div class="label">
      <div class="dm">${dataMatrixSvg(it.fullCode)}</div>
      <div class="txt">
        ${head}
        <div class="sz">${esc([it.color, it.size].filter(Boolean).join(' · '))}${it.position > 1 || ozon ? ` · №${it.position}` : ''}</div>
        <div class="mono">…${esc(it.serial.slice(-6))}</div>
        <div class="small">Честный знак</div>
      </div>
    </div>`;
    })
    .join('');
  return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>Этикетки ЧЗ</title>
<style>
  @page { size: ${w}mm ${h}mm; margin: 0; }
  html, body { margin: 0; padding: 0; }
  .label { width: ${w}mm; height: ${h}mm; box-sizing: border-box; padding: 2mm; display: flex; gap: 2mm;
           align-items: center; page-break-after: always; break-after: page; overflow: hidden;
           font: 7.5pt/1.25 Arial, sans-serif; color: #000; }
  .dm { width: ${Math.min(h - 4, 26)}mm; height: ${Math.min(h - 4, 26)}mm; flex: none; }
  .dm svg { width: 100%; height: 100%; }
  .txt { min-width: 0; }
  .art { font-weight: 700; font-size: 8.5pt; word-break: break-all; }
  .big { font-weight: 900; font-size: 26pt; line-height: 1; letter-spacing: 0.5pt; }
  .num { font-size: 6.5pt; word-break: break-all; margin-bottom: 1mm; }
  .num b { font-weight: 900; }
  .sz { font-size: 8pt; font-weight: 700; }
  .mono { font-family: Consolas, monospace; font-size: 7pt; word-break: break-all; }
  .small { font-size: 6.5pt; }
  @media screen { body { background: #eee; } .label { background: #fff; margin: 6px; outline: 1px dashed #999; } }
</style></head><body>${pages}
${opts.autoPrint === false ? '' : '<script>window.addEventListener("load",()=>setTimeout(()=>window.print(),300));</script>'}
</body></html>`;
}
