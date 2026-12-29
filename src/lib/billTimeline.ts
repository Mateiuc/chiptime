/**
 * Workday timeline for bills: one slim strip per day, blocks at the real hours
 * worked, gaps where no work was recorded. It lives inside a bill page, in the
 * space between the last row and the TOTAL.
 */
import type jsPDF from 'jspdf';
import type { Task } from '@/types';
import { LEFT_MARGIN_MM, RIGHT_MARGIN_MM } from '@/lib/billPdfLayout';

export interface TimelineDay {
  date: Date;
  /** Hours of the day (0-24), in time order. */
  blocks: Array<{ start: number; end: number }>;
  seconds: number;
}

export interface HourWindow { start: number; end: number; step: number }

/** Group the recorded work by local calendar day; work past midnight is split between the two days. */
export function buildTimelineDays(task: Pick<Task, 'sessions'>): TimelineDay[] {
  const days = new Map<number, TimelineDay>();
  for (const session of task.sessions || []) {
    for (const p of session.periods || []) {
      let from = new Date(p.startTime).getTime();
      if (isNaN(from) || !(p.duration > 0)) continue;
      // The billed duration sets the block length, so strips always match the bill's TIME column.
      const until = from + p.duration * 1000;
      while (from < until) {
        const d = new Date(from);
        const date = new Date(d.getFullYear(), d.getMonth(), d.getDate());
        const nextDay = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
        const to = Math.min(until, nextDay);
        const start = d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
        const day = days.get(date.getTime()) ?? { date, blocks: [], seconds: 0 };
        day.blocks.push({ start, end: Math.min(24, start + (to - from) / 3600000) });
        day.seconds += (to - from) / 1000;
        days.set(date.getTime(), day);
        from = to;
      }
    }
  }
  const list = [...days.values()].sort((a, b) => a.date.getTime() - b.date.getTime());
  list.forEach((d) => d.blocks.sort((a, b) => a.start - b.start));
  return list;
}

/** Hours shown on the strip: fits all the work, at least 8 hours wide, on whole tick steps. */
export function timelineWindow(days: TimelineDay[]): HourWindow {
  const min = Math.min(...days.flatMap((d) => d.blocks.map((b) => b.start)));
  const max = Math.max(...days.flatMap((d) => d.blocks.map((b) => b.end)));
  const fit = (step: number) => {
    const start = Math.floor(min / step) * step;
    const end = Math.max(start + 8, Math.ceil(max / step) * step);
    return end > 24 ? { start: 16, end: 24, step } : { start, end, step };
  };
  const fine = fit(2);
  return fine.end - fine.start <= 14 ? fine : fit(4);
}

// Vertical sizes (mm).
const TITLE_H = 9;
const FOOTER_H = 10; // hour labels + legend
const ROW_MAX = 8;
const ROW_MIN = 4.4;

/** How many days fit in the given height. */
export const timelineCapacity = (height: number) =>
  Math.max(0, Math.floor((height - TITLE_H - FOOTER_H) / ROW_MIN + 1e-6));

const formatHm = (seconds: number): string => {
  const total = Math.round(seconds / 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
};

const hourLabel = (h: number) => `${h % 12 || 12} ${h % 24 < 12 ? 'AM' : 'PM'}`;

/**
 * Draw `days` from `top` down, never lower than `bottom`. `allDays` gives the
 * totals and the hour scale when a very long job continues on another page.
 */
export function drawTimeline(doc: jsPDF, days: TimelineDay[], allDays: TimelineDay[], top: number, bottom: number): void {
  const pad = (n: number) => String(n).padStart(2, '0');
  const win = timelineWindow(allDays);
  const rowH = Math.min(ROW_MAX, (bottom - top - TITLE_H - FOOTER_H) / days.length);
  const barH = rowH * 0.6;
  const axisX = 48;
  const axisW = 114;
  const x = (hour: number) => axisX + ((hour - win.start) / (win.end - win.start)) * axisW;
  const ticks: number[] = [];
  for (let h = win.start; h <= win.end; h += win.step) ticks.push(h);
  const severalYears = new Set(allDays.map((d) => d.date.getFullYear())).size > 1;

  doc.setDrawColor(128, 0, 128);
  doc.setLineWidth(0.4);
  doc.line(LEFT_MARGIN_MM, top, RIGHT_MARGIN_MM, top);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(128, 0, 128);
  doc.text('Workday Timeline', LEFT_MARGIN_MM, top + 5.5);
  doc.setFontSize(9);
  doc.setTextColor(0, 0, 0);
  const total = allDays.reduce((s, d) => s + d.seconds, 0);
  doc.text(`${formatHm(total)} across ${allDays.length} ${allDays.length === 1 ? 'day' : 'days'}`, RIGHT_MARGIN_MM, top + 5.5, { align: 'right' });

  days.forEach((day, i) => {
    const y = top + TITLE_H + i * rowH;
    const textY = y + barH / 2 + 1.1;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(0, 0, 0);
    const label = `${pad(day.date.getDate())}/${pad(day.date.getMonth() + 1)}${severalYears ? `/${String(day.date.getFullYear()).slice(-2)}` : ''}`;
    doc.text(label, LEFT_MARGIN_MM, textY);
    doc.text(formatHm(day.seconds), RIGHT_MARGIN_MM, textY, { align: 'right' });
    doc.setFillColor(238, 238, 238);
    doc.rect(axisX, y, axisW, barH, 'F');
    doc.setDrawColor(205, 205, 205);
    doc.setLineWidth(0.2);
    ticks.forEach((h) => doc.line(x(h), y, x(h), y + barH));
    doc.setFillColor(128, 0, 128);
    day.blocks.forEach((b) => {
      const w = Math.max(0.5, x(b.end) - x(b.start));
      doc.rect(Math.min(x(b.start), axisX + axisW - w), y, w, barH, 'F');
    });
  });

  const axisY = top + TITLE_H + days.length * rowH + 2;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(70, 70, 70);
  ticks.forEach((h) => doc.text(hourLabel(h), x(h), axisY, { align: 'center' }));
  const legendY = axisY + 5.5;
  doc.setFillColor(128, 0, 128);
  doc.rect(LEFT_MARGIN_MM, legendY - 2.2, 2.5, 2.5, 'F');
  doc.text('Time worked', LEFT_MARGIN_MM + 4, legendY);
  doc.setFillColor(238, 238, 238);
  doc.setDrawColor(160, 160, 160);
  doc.rect(axisX, legendY - 2.2, 2.5, 2.5, 'FD');
  doc.text('Gaps = no work recorded', axisX + 4, legendY);
  doc.setTextColor(0, 0, 0);
}
