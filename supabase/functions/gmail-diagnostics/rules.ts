// Pure rules shared by the Gmail handler and the desktop PDF reader.
export const VIN_PATTERN = /^[A-HJ-NPR-Z0-9]{17}$/;
export function normalizeVin(value: string): string { return value.trim().toUpperCase(); }
export function vinsInText(text: string): string[] {
  // Never repair or guess characters. PDF text is authoritative when readable.
  return [...new Set((text.toUpperCase().match(/\b[A-HJ-NPR-Z0-9]{17}\b/g) || []))];
}
export interface InboxTask {
  id: string; vehicleId: string; carVin?: string; createdAt: string | Date;
  diagnosticInboxId?: string; diagnosticEmailReceivedAt?: string;
  diagnosticEmailSourceKey?: string;
}
export interface InboxVehicle { id: string; vin: string }
export function latestJobForVin(tasks: InboxTask[], vehicles: InboxVehicle[], vin: string): { task?: InboxTask; reason?: string } {
  if (!VIN_PATTERN.test(vin)) return { reason: 'A complete, exact 17-character VIN is required.' };
  const cars = vehicles.filter(v => normalizeVin(v.vin || '') === vin);
  if (cars.length > 1) return { reason: 'More than one saved car has this VIN. Review the car records first.' };
  if (!cars.length) return { reason: 'No saved car has this VIN.' };
  const jobs = tasks.filter(t => t.vehicleId === cars[0].id);
  jobs.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() || b.id.localeCompare(a.id));
  return jobs[0] ? { task: jobs[0] } : { reason: 'This car has no job yet.' };
}
export function shouldReplace(task: InboxTask, receivedAt: string, sourceKey: string): boolean {
  if (!task.diagnosticEmailReceivedAt) return true;
  const delta = new Date(receivedAt).getTime() - new Date(task.diagnosticEmailReceivedAt).getTime();
  return delta > 0 || (delta === 0 && sourceKey.localeCompare(task.diagnosticEmailSourceKey || '') > 0);
}
export interface GmailPart { partId?: string; mimeType?: string; filename?: string; body?: { data?: string; attachmentId?: string; size?: number }; parts?: GmailPart[] }
export function pdfParts(part: GmailPart): GmailPart[] {
  const result: GmailPart[] = [];
  if (part.mimeType === 'application/pdf' || /\.pdf$/i.test(part.filename || '')) result.push(part);
  for (const child of part.parts || []) result.push(...pdfParts(child));
  return result;
}
// Parse embedded HTTP results, not JSON fragments, so failed batch parts cannot disappear.
export function parseGmailBatch(contentType: string, body: string): Record<string, unknown>[] {
  const boundary = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  if (!/^multipart\/mixed/i.test(contentType) || !boundary) throw new Error('Gmail returned an invalid batch response.');
  const results: Record<string, unknown>[] = [];
  for (const part of body.split(`--${boundary[1] || boundary[2]}`)) {
    const http = part.search(/HTTP\/1\.[01] \d{3}/);
    if (http < 0) continue;
    const embedded = part.slice(http);
    const code = Number(/HTTP\/1\.[01] (\d{3})/.exec(embedded)?.[1]);
    const split = /\r?\n\r?\n/.exec(embedded);
    if (!split) throw new Error('Gmail returned an incomplete batch response.');
    const payload = embedded.slice(split.index + split[0].length).trim();
    if (code < 200 || code >= 300) throw new Error(`Gmail message read failed (${code}): ${payload.slice(0, 500)}`);
    results.push(JSON.parse(payload));
  }
  return results;
}
