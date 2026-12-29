import { createVinConsensus } from '@/lib/vinConsensus';
import { readVinWithClaude } from '@/lib/claudeVinOcr';
import { vinsInText } from '../../supabase/functions/gmail-diagnostics/rules';

export async function readDiagnosticPdfVin(bytes: Uint8Array): Promise<{ vin: string | null; reason?: string }> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const pdf = await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;
  try {
    if (pdf.numPages > 100) return { vin: null, reason: 'This PDF has more than 100 pages. Review its VIN manually.' };
    const found = new Set<string>();
    const scannedPages: number[] = [];
    for (let index = 1; index <= pdf.numPages; index++) {
      const page = await pdf.getPage(index);
      const content = await page.getTextContent();
      const text = content.items.map(item => 'str' in item ? item.str : '').join(' ');
      vinsInText(text).forEach(vin => found.add(vin));
      if (!text.trim()) scannedPages.push(index);
    }
    if (found.size === 1) return { vin: [...found][0] };
    if (found.size > 1) return { vin: null, reason: 'This PDF contains more than one VIN. Choose the correct car manually.' };
    // A page can have headings as text but its report body as an image.
    const pagesToRead = scannedPages.length ? scannedPages : Array.from({ length: pdf.numPages }, (_, i) => i + 1);
    for (const index of pagesToRead) {
      const page = await pdf.getPage(index);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(2, 1800 / Math.max(base.width, base.height)) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Could not prepare the PDF page for reading.');
      await page.render({ canvasContext: context, viewport }).promise;
      const image = canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
      const consensus = createVinConsensus();
      let accepted: string | null = null;
      for (let read = 0; read < 2; read++) {
        const reading = await readVinWithClaude({ base64Image: image, mediaType: 'image/jpeg' });
        accepted = consensus.push(typeof reading === 'string' ? reading : null);
      }
      if (accepted) found.add(accepted);
      canvas.width = 0; canvas.height = 0;
      if (found.size > 1) return { vin: null, reason: 'Different VINs were read in this PDF. Review it manually.' };
    }
    return found.size === 1 ? { vin: [...found][0] } : { vin: null, reason: 'No exact VIN could be confirmed inside this PDF.' };
  } finally { await pdf.destroy(); }
}
