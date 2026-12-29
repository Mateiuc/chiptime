import { describe, expect, it } from 'vitest';
import { latestJobForVin, shouldReplace, vinsInText, pdfParts, parseGmailBatch } from '../../../supabase/functions/gmail-diagnostics/rules';
const VIN = 'WVWZZZ1JZXW000001';
const cars = [{ id: 'car1', vin: VIN }, { id: 'car2', vin: 'JM1BL1V78C1530001' }];
describe('Gmail diagnostic rules', () => {
  it('reads the exact full VIN from the PDF text and never repairs a partial VIN', () => {
    expect(vinsInText(`Vehicle VIN: ${VIN} ${VIN}`)).toEqual([VIN]);
    expect(vinsInText('VIN: WVWZZZ1JZXW00000')).toEqual([]);
    expect(vinsInText('VIN: WVWZZZ1JZXW00000I')).toEqual([]);
  });
  it('keeps different VINs separate so ambiguous reports need review', () => {
    expect(vinsInText(`${VIN}\nJM1BL1V78C1530001`)).toHaveLength(2);
  });
  it('matches the saved car and its most recent job regardless of paid or history status', () => {
    const tasks = [
      { id: 'older', vehicleId: 'car1', createdAt: '2026-12-01' },
      { id: 'newest', vehicleId: 'car1', createdAt: '2026-12-29' },
      { id: 'other', vehicleId: 'car2', createdAt: '2026-12-30' },
    ];
    expect(latestJobForVin(tasks, cars, VIN).task?.id).toBe('newest');
    expect(latestJobForVin(tasks, cars, 'WVWZZZ1JZXW000002').task).toBeUndefined();
    expect(latestJobForVin(tasks, cars, VIN.slice(1)).task).toBeUndefined();
  });
  it('does not guess when duplicate saved cars have the same VIN or no job exists', () => {
    expect(latestJobForVin([], cars, VIN).reason).toBe('This car has no job yet.');
    expect(latestJobForVin([], [...cars, { id: 'duplicate', vin: VIN }], VIN).reason).toContain('More than one');
  });
  it('replaces an existing report but never lets an older email overwrite a newer import', () => {
    const task = { id: 'job', vehicleId: 'car1', createdAt: '2026-12-01', diagnosticEmailReceivedAt: '2026-12-29T10:00:00Z', diagnosticEmailSourceKey: 'b' };
    expect(shouldReplace(task, '2026-12-29T11:00:00Z', 'a')).toBe(true);
    expect(shouldReplace(task, '2026-12-28T11:00:00Z', 'z')).toBe(false);
    expect(shouldReplace(task, '2026-12-29T10:00:00Z', 'b')).toBe(false);
    expect(shouldReplace({ id: 'job', vehicleId: 'car1', createdAt: '2026-12-01' }, '2026-12-29T10:00:00Z', 'a')).toBe(true);
  });
  it('finds PDFs in nested email attachments, not images', () => {
    expect(pdfParts({ parts: [{ mimeType: 'multipart/mixed', parts: [{ filename: 'report.PDF', body: { attachmentId: 'pdf' } }, { filename: 'logo.jpg' }] }] }).map(p => p.filename)).toEqual(['report.PDF']);
  });
  it('parses complete Gmail MIME results and surfaces failed message reads', () => {
    const body = '--batch\r\nContent-Type: application/http\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"id":"mail1"}\r\n--batch--';
    expect(parseGmailBatch('multipart/mixed; boundary="batch"', body)).toEqual([{ id: 'mail1' }]);
    expect(() => parseGmailBatch('multipart/mixed; boundary=batch', body.replace('200 OK', '403 Forbidden'))).toThrow('403');
    expect(() => parseGmailBatch('application/json', '{}')).toThrow('invalid');
  });
});
