import { describe, it, expect } from "vitest";
import { computeTaskCost, computeVehicleTotal, makeBillingLock } from "@/lib/billing";
import { computeBillTotals } from "@/lib/billPdfRenderer";
import type { Task, Vehicle, Client, Settings } from "@/types";

const client: Client = { id: "c1", name: "X", createdAt: new Date() } as Client;
const hour = (n: number) => ({ id: "p" + Math.random(), startTime: new Date(), endTime: new Date(), duration: n * 3600 });
const mk = (id: string, hours: number, status: Task["status"] = "completed"): Task => ({
  id, clientId: "c1", vehicleId: "v1", customerName: "X", carVin: "VIN", status, totalTime: 0,
  needsFollowUp: false, createdAt: new Date(),
  sessions: [{ id: "s" + id, startTime: new Date(), periods: [hour(hours)], parts: [] } as any],
});

describe("billing lock", () => {
  it("Billed job keeps its price after the rate changes", () => {
    const s100 = { defaultHourlyRate: 100 } as Settings;
    const t = mk("a", 2);
    const lock = makeBillingLock(t, [], [t], client, s100);
    const billed: Task = { ...t, status: "billed", billingLock: lock };
    const s150 = { defaultHourlyRate: 150 } as Settings;
    expect(computeTaskCost(billed, [], [billed], client, s150)).toBe(200);
    // Paid keeps it too
    expect(computeTaskCost({ ...billed, status: "paid" }, [], [billed], client, s150)).toBe(200);
    // Reopened (lock ignored) uses today's rate
    expect(computeTaskCost({ ...billed, status: "in-progress" }, [], [billed], client, s150)).toBe(300);
  });

  it("fixed car discount: locked job keeps its share, new job gets only what is left", () => {
    const s = { defaultHourlyRate: 100 } as Settings;
    const car = { id: "v1", clientId: "c1", vin: "VIN", discountType: "fixed", discountValue: 150 } as Vehicle;
    const a = mk("a", 2);
    const lockA = makeBillingLock(a, [car], [a], client, s);
    expect(lockA.discount).toBe(150);
    const aPaid: Task = { ...a, status: "paid", billingLock: lockA };
    const b = mk("b", 1);
    const all = [aPaid, b];
    expect(computeTaskCost(aPaid, [car], all, client, s)).toBe(50);
    expect(computeTaskCost(b, [car], all, client, s)).toBe(100);
    expect(computeVehicleTotal(car, all, client, s).discount).toBe(150);
    // Changing the car discount later does not change the Paid job
    const car2 = { ...car, discountValue: 500 } as Vehicle;
    expect(computeTaskCost(aPaid, [car2], all, client, s)).toBe(50);
  });

  it("bill PDF uses the imported price on History jobs", () => {
    const t: Task = { ...mk("h", 7.5, "completed"), importedSalary: 358.4, isHistory: true };
    const totals = computeBillTotals(t, client, undefined, { defaultHourlyRate: 80 } as any);
    expect(totals.totalCost).toBe(359);
    expect(totals.partsCost).toBe(0);
  });
});

import { computeSessionLabor, previewSessionLabor } from "@/lib/billing";
describe("Min 1 hour never more than 1 hour", () => {
  const s100 = { defaultHourlyRate: 100 } as Settings;
  const sess = (secs: number[], sessionFlag: boolean) => ({ id: "s", startTime: new Date(), parts: [], chargeMinimumHour: sessionFlag,
    periods: secs.map(d => ({ id: "p" + d, startTime: new Date(), endTime: new Date(), duration: d })) } as any);
  it("session flag under 1h = exactly 1 hour", () => {
    expect(computeSessionLabor(sess([1830], true), client, s100).labor).toBe(100);
    expect(computeSessionLabor(sess([600, 1250], true), client, s100).labor).toBe(100);
    expect(previewSessionLabor(1830, 100, { sessionMinHour: true })).toBe(100);
  });
  it("over 1h: flag does nothing", () => {
    expect(computeSessionLabor(sess([4500], true), client, s100).labor).toBe(125);
  });
});
