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
}

function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

export function labelsHtml(items: LabelItem[], opts: { widthMm?: number; heightMm?: number; autoPrint?: boolean } = {}): string {
  const w = opts.widthMm ?? 58;
  const h = opts.heightMm ?? 40;
  const pages = items
    .map(
      (it) => `
    <div class="label">
      <div class="dm">${dataMatrixSvg(it.fullCode)}</div>
      <div class="txt">
        <div class="art">${esc(it.offerId)}</div>
        <div>${esc([it.color, it.size].filter(Boolean).join(' · '))}</div>
        <div class="mono">${esc(it.gtin)}</div>
        <div class="mono">${esc(it.serial)}</div>
        <div class="small">${esc(it.shipmentId)} · №${it.position}</div>
        <div class="small">Честный знак</div>
      </div>
    </div>`,
    )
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
  .mono { font-family: Consolas, monospace; font-size: 7pt; word-break: break-all; }
  .small { font-size: 6.5pt; }
  @media screen { body { background: #eee; } .label { background: #fff; margin: 6px; outline: 1px dashed #999; } }
</style></head><body>${pages}
${opts.autoPrint === false ? '' : '<script>window.addEventListener("load",()=>setTimeout(()=>window.print(),300));</script>'}
</body></html>`;
}
