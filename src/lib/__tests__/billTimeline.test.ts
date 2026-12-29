import { describe, it, expect, vi } from 'vitest';
import type { Task, Client, Vehicle } from '@/types';

vi.mock('@/services/photoStorageService', () => ({ photoStorageService: {} }));
vi.mock('@/lib/billPdfLayout', async (original) => ({
  ...(await original<typeof import('@/lib/billPdfLayout')>()),
  paintBillBackground: () => {},
}));

import { renderBillPdf } from '@/lib/billPdfRenderer';
import { buildTimelineDays, timelineWindow } from '@/lib/billTimeline';

const period = (start: Date, minutes: number) => ({
  id: 'p', startTime: start, endTime: new Date(start.getTime() + minutes * 60000), duration: minutes * 60,
});
const task = (dayCount: number, rows = 1): Task => ({
  id: 't', clientId: 'c', vehicleId: 'v', customerName: 'X', carVin: 'VIN', status: 'completed', totalTime: 0,
  needsFollowUp: false, createdAt: new Date(),
  sessions: Array.from({ length: Math.max(rows, dayCount) }, (_, i) => ({
    id: `s${i}`, createdAt: new Date(), description: `Repair ${i + 1}`, parts: [],
    periods: i < dayCount ? [period(new Date(2026, 11, 1 + i, 9), 90), period(new Date(2026, 11, 1 + i, 11, 30), 102)] : [],
  })),
});

const pages = async (t: Task, deposit = 0) => {
  const doc = await renderBillPdf({
    task: t, client: { id: 'c', name: 'Sample Client' } as Client,
    vehicle: { id: 'v', vin: '1HGCM82633A004352', make: 'Honda', model: 'Accord', year: 2018 } as unknown as Vehicle,
    settings: { defaultHourlyRate: 90 }, deposit,
  });
  return doc.getNumberOfPages();
};

describe('bill workday timeline', () => {
  it('never adds a page of its own to a normal bill', async () => {
    expect(await pages(task(1))).toBe(1);
    expect(await pages(task(3), 50)).toBe(1);
    expect(await pages(task(8))).toBe(1);
    expect(await pages(task(0))).toBe(1);
  }, 30000);

  it('keeps every day of a long job', async () => {
    expect(await pages(task(3, 20))).toBe(2);
    // One work entry spread over 40 days: more than one page can show.
    const t = task(40);
    t.sessions = [{ ...t.sessions[0], periods: t.sessions.flatMap((s) => s.periods) }];
    expect(buildTimelineDays(t)).toHaveLength(40);
    expect(await pages(t)).toBe(2);
  }, 30000);

  it('puts work at its real hours with the pause left open', () => {
    const [day] = buildTimelineDays(task(1));
    expect(day.blocks).toEqual([{ start: 9, end: 10.5 }, { start: 11.5, end: 13.2 }]);
    expect(day.seconds).toBe(192 * 60);
    expect(timelineWindow([day])).toEqual({ start: 8, end: 16, step: 2 });
  });

  it('splits work past midnight between the two days', () => {
    const t = task(1);
    t.sessions[0].periods = [period(new Date(2026, 11, 28, 23), 150)];
    const days = buildTimelineDays(t);
    expect(days.map((d) => [d.date.getDate(), d.seconds / 60])).toEqual([[28, 60], [29, 90]]);
    expect(timelineWindow(days)).toEqual({ start: 0, end: 24, step: 4 });
  });
});
