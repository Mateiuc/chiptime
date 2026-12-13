import type jsPDF from 'jspdf';
import type { Task } from '@/types';
import { mergePdfs } from '@/lib/pdfUtils';
import { resolveDiagnosticPdfUrl } from '@/services/diagnosticPdfService';

export interface BillFile {
  blob: Blob;
  /** The task's diagnostic report pages are at the end of the bill. */
  attached: boolean;
  /** Set when the task has a report that could not be attached: the reason. */
  error?: string;
}

/**
 * Turn a rendered bill into the file to hand out, with the task's diagnostic
 * report appended. A failure is retried once and then reported in `error`;
 * it is never dropped silently.
 */
export async function billWithDiagnostic(
  doc: jsPDF,
  task: Pick<Task, 'diagnosticPdfUrl' | 'diagnosticPdfPath'>,
): Promise<BillFile> {
  const billBlob = doc.output('blob');
  if (!task.diagnosticPdfUrl && !task.diagnosticPdfPath) {
    return { blob: billBlob, attached: false };
  }

  let reason = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const url = await resolveDiagnosticPdfUrl({ path: task.diagnosticPdfPath, url: task.diagnosticPdfUrl });
      if (!url) throw new Error('Could not open the stored diagnostic report');
      return { blob: await mergePdfs(billBlob, url), attached: true };
    } catch (e) {
      reason = e instanceof Error ? e.message : String(e);
      console.warn('[bill] diagnostic report not attached:', e);
    }
  }
  return { blob: billBlob, attached: false, error: reason };
}
