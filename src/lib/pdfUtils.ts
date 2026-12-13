/**
 * Strip diacritical marks from text for jsPDF compatibility.
 * jsPDF's built-in helvetica font lacks extended Latin characters (é, ñ, ü, etc.).
 */
export const stripDiacritics = (text: string): string =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const toBytes = (data: ArrayBuffer | Uint8Array): Uint8Array =>
  data instanceof Uint8Array ? data : new Uint8Array(data);

/**
 * Append every page of a report PDF after the pages of a bill PDF.
 * Throws with a plain-language reason when the report cannot be read, so the
 * caller can tell the user instead of handing out a bill without it.
 */
export const appendPdfPages = async (
  billData: ArrayBuffer | Uint8Array,
  reportData: ArrayBuffer | Uint8Array,
): Promise<Uint8Array> => {
  const { PDFDocument } = await import('pdf-lib');
  const report = toBytes(reportData);

  const head = Array.from(report.subarray(0, 1024), b => String.fromCharCode(b)).join('');
  if (!head.includes('%PDF-')) {
    throw new Error('The diagnostic report file is not a readable PDF');
  }

  const merged = await PDFDocument.load(toBytes(billData));
  let reportPdf: Awaited<ReturnType<typeof PDFDocument.load>>;
  try {
    reportPdf = await PDFDocument.load(report);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw new Error(
      /encrypt/i.test(message)
        ? 'The diagnostic report is password-protected'
        : 'The diagnostic report file is damaged',
    );
  }
  if (reportPdf.getPageCount() === 0) {
    throw new Error('The diagnostic report has no pages');
  }

  const pages = await merged.copyPages(reportPdf, reportPdf.getPageIndices());
  pages.forEach(page => merged.addPage(page));
  return merged.save();
};

/**
 * Merge a diagnostic PDF (fetched from URL) into a jsPDF-generated bill.
 */
export const mergePdfs = async (billBlob: Blob, diagnosticUrl: string): Promise<Blob> => {
  const response = await fetch(diagnosticUrl);
  if (!response.ok) {
    throw new Error(`Could not download the diagnostic report (error ${response.status})`);
  }
  const mergedBytes = await appendPdfPages(await billBlob.arrayBuffer(), await response.arrayBuffer());
  return new Blob([mergedBytes as unknown as BlobPart], { type: 'application/pdf' });
};

/**
 * Save a generated file to the device. The link stays in the page and its
 * address stays valid for a while, because releasing it right after the click
 * can cancel the download in some browsers.
 */
export const downloadBlob = (blob: Blob, fileName: string): void => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 40_000);
};
