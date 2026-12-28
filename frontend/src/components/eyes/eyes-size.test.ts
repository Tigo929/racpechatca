// @vitest-environment node
import { PDFDocument } from 'pdf-lib';
import { expect, it } from 'vitest';
import { renderPdf } from './eyes-export';
import { PRINT_SCALE, SHEET, SHEET_MM } from './eyes-state';

// Указание владельца от 28.12.2026: «Глаза» печатают на 28,5 см в ширину.
it('макет выходит шириной 28,5 см, пропорции прежние', () => {
  expect(SHEET_MM).toEqual({ widthMm: 285, heightMm: 245.5 });
  // Столько точек в PNG при 300 на дюйм — это и есть 28,5 см.
  expect(Math.round((SHEET.width * PRINT_SCALE * 300) / 72)).toBe(3366);
});

it('страница PDF того же размера, что и PNG', async () => {
  const blob = await renderPdf({
    scene: { shapes: [{ d: 'M0 0L815 0L815 702Z' }], texts: {}, missing: [] },
    ink: 'white',
    photo: null,
    image: null,
  } as unknown as Parameters<typeof renderPdf>[0]);
  const doc = await PDFDocument.load(await blob.arrayBuffer());
  const { width, height } = doc.getPage(0).getSize();
  expect((width / 72) * 25.4).toBeCloseTo(285, 2);
  expect(height / width).toBeCloseTo(SHEET.height / SHEET.width, 5);
});
