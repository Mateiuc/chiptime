import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { appendPdfPages } from '@/lib/pdfUtils';

const pdfWithPages = async (count: number) => {
  const doc = await PDFDocument.create();
  for (let i = 0; i < count; i++) doc.addPage([612, 792]);
  return doc.save();
};

describe('bill with diagnostic report', () => {
  it('puts every page of the diagnostic report after the bill pages', async () => {
    const merged = await appendPdfPages(await pdfWithPages(2), await pdfWithPages(3));
    const result = await PDFDocument.load(merged);
    expect(result.getPageCount()).toBe(5);
  });

  it('refuses a report file that is not a PDF instead of returning a bill without it', async () => {
    const notPdf = new TextEncoder().encode('{"error":"Object not found"}');
    await expect(appendPdfPages(await pdfWithPages(1), notPdf)).rejects.toThrow('not a readable PDF');
  });
});
