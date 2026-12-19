import { useState, useMemo } from 'react';
import { format } from 'date-fns';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, AreaChart, Area, Legend, ReferenceLine,
} from 'recharts';
import { CalendarIcon, RotateCcw, ArrowUp, ArrowDown, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { Task, Client, Vehicle, Settings } from '@/types';
import { formatDuration, formatCurrency, calcPeriodCost } from '@/lib/formatTime';
import { computeTaskTotalAllocated } from '@/lib/billing';
import { depositForTask } from '@/lib/deposit';
import { useWorkers } from '@/lib/workers';
import { WorkerChip } from '@/components/WorkerChip';

const CHART_COLORS = [
  '#3b82f6', '#10b981', '#8b5cf6', '#f59e0b',
  '#ef4444', '#06b6d4', '#ec4899', '#6366f1',
  '#14b8a6', '#f97316', '#84cc16', '#a855f7',
];

// Mirror bill PDF palette so colors stay consistent across the app.
const PERIOD_COLORS = [
  '#800080', '#2563eb', '#16a34a', '#ea580c',
  '#dc2626', '#ca8a04', '#0d9488', '#db2777',
];

const formatHm = (seconds: number): string => {
  const totalMin = Math.round(seconds / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h <= 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
};

const STATUS_COLORS: Record<string, string> = {
  completed: '#22c55e',
  billed: '#a855f7',
  paid: '#10b981',
  pending: '#eab308',
  'in-progress': '#3b82f6',
  paused: '#f97316',
};

const statusBadgeColors: Record<string, string> = {
  'pending': 'bg-yellow-500/20 text-yellow-700 border-yellow-500/40',
  'in-progress': 'bg-blue-500/20 text-blue-700 border-blue-500/40',
  'paused': 'bg-orange-500/20 text-orange-700 border-orange-500/40',
  'completed': 'bg-green-500/20 text-green-700 border-green-500/40',
  'billed': 'bg-purple-500/20 text-purple-700 border-purple-500/40',
  'paid': 'bg-emerald-500/20 text-emerald-700 border-emerald-500/40',
};

interface DrillRow {
  id: string;
  date: Date;
  client: string;
  vehicle: string;
  description: string;
  status: string;
  timeWorked: number;
  cost: number;
  parts: number;
  workerIds: string[];
}

function getTaskWorkerIds(t: Task): string[] {
  const set = new Set<string>();
  if (t.createdBy) set.add(t.createdBy);
  (t.sessions || []).forEach(s => {
    if (s.createdBy) set.add(s.createdBy);
    (s.periods || []).forEach(p => { if (p.createdBy) set.add(p.createdBy); });
  });
  return Array.from(set);
}

interface DrillState {
  label: string;
  rows: DrillRow[];
  vehicleId?: string;
}

interface DesktopReportsViewProps {
  tasks: Task[];
  clients: Client[];
  vehicles: Vehicle[];
  settings: Settings;
}

const DrillTable = ({ drill, onClose }: { drill: DrillState; onClose: () => void }) => (
  <div className="mt-3 border-t pt-3">
    <div className="flex items-center justify-between mb-2">
      <span className="text-sm font-medium">↳ {drill.label} ({drill.rows.length} tasks)</span>
      <Button variant="ghost" size="sm" onClick={onClose} className="h-6 w-6 p-0">
        <X className="h-3 w-3" />
      </Button>
    </div>
    <div className="max-h-[220px] overflow-y-auto text-xs">
      <table className="w-full">
        <thead className="sticky top-0 bg-card">
          <tr className="border-b text-muted-foreground">
            <th className="text-left py-1">Date</th>
            <th className="text-left py-1">Client</th>
            <th className="text-left py-1">Vehicle</th>
            <th className="text-left py-1">Status</th>
            <th className="text-right py-1">Time</th>
            <th className="text-right py-1" title="Parts (pass-through, not counted as revenue)">Parts</th>
            <th className="text-right py-1" title="Labor + services − discount. Parts excluded.">Revenue</th>
          </tr>
        </thead>
        <tbody>
          {drill.rows.map(r => (
            <tr key={r.id} className="border-b border-border/50 hover:bg-muted/30">
              <td className="py-1 whitespace-nowrap">{format(r.date, 'MMM d, yy')}</td>
              <td className="py-1">{r.client}</td>
              <td className="py-1 max-w-[150px] truncate">{r.vehicle}</td>
              <td className="py-1">
                <span className={cn('px-1.5 py-0.5 rounded text-[10px] capitalize font-medium border',
                  statusBadgeColors[r.status] || '')}>
                  {r.status}
                </span>
              </td>
              <td className="py-1 text-right font-mono">{formatDuration(r.timeWorked)}</td>
              <td className="py-1 text-right font-mono text-muted-foreground">{r.parts > 0 ? formatCurrency(r.parts) : '—'}</td>
              <td className="py-1 text-right font-mono font-semibold">{formatCurrency(r.cost)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t font-semibold">
            <td colSpan={4} className="py-1 text-muted-foreground">Total</td>
            <td className="py-1 text-right font-mono">{formatDuration(drill.rows.reduce((s, r) => s + r.timeWorked, 0))}</td>
            <td className="py-1 text-right font-mono text-muted-foreground">{formatCurrency(drill.rows.reduce((s, r) => s + r.parts, 0))}</td>
            <td className="py-1 text-right font-mono">{formatCurrency(drill.rows.reduce((s, r) => s + r.cost, 0))}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  </div>
);

export const DesktopReportsView = ({ tasks, clients, vehicles, settings }: DesktopReportsViewProps) => {
  const { getWorker, allWorkers } = useWorkers();
  const [rptClient, setRptClient] = useState<string>('all');
  const [rptVehicle, setRptVehicle] = useState<string>('all');
  const [rptWorker, setRptWorker] = useState<string>('all');
  const [rptDateFrom, setRptDateFrom] = useState<Date | undefined>();
  const [rptDateTo, setRptDateTo] = useState<Date | undefined>();
  const [rptShowCompleted, setRptShowCompleted] = useState(true);
  const [rptShowBilled, setRptShowBilled] = useState(true);
  const [rptShowPaid, setRptShowPaid] = useState(true);
  const [rptShowActive, setRptShowActive] = useState(true);
  const [sortField, setSortField] = useState<'date' | 'cost' | 'client' | 'status'>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const [showAllRows, setShowAllRows] = useState(false);

  const [drillRevTime, setDrillRevTime] = useState<DrillState | null>(null);
  const [drillClient, setDrillClient] = useState<DrillState | null>(null);
  const [drillVehicle, setDrillVehicle] = useState<DrillState | null>(null);
  const [drillStatus, setDrillStatus] = useState<DrillState | null>(null);
  const [drillHours, setDrillHours] = useState<DrillState | null>(null);
  const [drillCars, setDrillCars] = useState<DrillState | null>(null);

  const resetFilters = () => {
    setRptClient('all'); setRptVehicle('all'); setRptWorker('all');
    setRptDateFrom(undefined); setRptDateTo(undefined);
    setRptShowCompleted(true); setRptShowBilled(true); setRptShowPaid(true); setRptShowActive(true);
    setDrillRevTime(null); setDrillClient(null); setDrillVehicle(null);
    setDrillStatus(null); setDrillHours(null); setDrillCars(null);
    setShowAllRows(false);
  };

  // --- Lookup maps (built once per data change) ---
  const clientsById = useMemo(() => {
    const m = new Map<string, Client>();
    clients.forEach(c => m.set(c.id, c));
    return m;
  }, [clients]);

  const vehiclesById = useMemo(() => {
    const m = new Map<string, Vehicle>();
    vehicles.forEach(v => m.set(v.id, v));
    return m;
  }, [vehicles]);

  const tasksByVehicleId = useMemo(() => {
    const m = new Map<string, Task[]>();
    tasks.forEach(t => {
      const list = m.get(t.vehicleId);
      if (list) list.push(t); else m.set(t.vehicleId, [t]);
    });
    return m;
  }, [tasks]);

  const vehicleLabel = (vehicleId: string) => {
    const v = vehiclesById.get(vehicleId);
    return v ? ([v.year, v.make, v.model].filter(Boolean).join(' ') || v.vin) : 'Unknown';
  };

  // Reports-only revenue: labor + services − vehicleDiscount.
  // Parts are EXCLUDED (pass-through cost — $0 shop revenue). Services stays
  // IN (cloning, programming, add-key, all-keys-lost). Vehicle discount is
  // allocated per-task via computeTaskTotalAllocated so vehicle rollups
  // reconcile.
  //
  // Each task is billed exactly ONCE here; every chart/KPI/drill-down below
  // reads from this cache instead of recomputing the billing math.
  const taskMetrics = useMemo(() => {
    const cache = new Map<string, { cost: number; parts: number; seconds: number; workerIds: string[] }>();
    for (const task of tasks) {
      const client = clientsById.get(task.clientId) || null;
      const vehicle = vehiclesById.get(task.vehicleId) || null;
      const vehicleTasks = tasksByVehicleId.get(task.vehicleId) || [task];
      const a = computeTaskTotalAllocated(task, vehicle, vehicleTasks, client, settings);
      const seconds = (task.sessions || []).reduce((total, session) =>
        total + (session.periods || []).reduce((sum, p) => sum + p.duration, 0), 0);
      cache.set(task.id, {
        cost: Math.max(0, a.labor + a.services - a.discount),
        parts: a.parts,
        seconds,
        workerIds: getTaskWorkerIds(task),
      });
    }
    return cache;
  }, [tasks, clientsById, vehiclesById, tasksByVehicleId, settings]);

  const EMPTY_METRICS = { cost: 0, parts: 0, seconds: 0, workerIds: [] as string[] };
  const metricsOf = (task: Task) => taskMetrics.get(task.id) || EMPTY_METRICS;
  const getTaskCost = (task: Task) => metricsOf(task).cost;
  const getTaskSeconds = (task: Task) => metricsOf(task).seconds;
  const getTaskParts = (task: Task) => metricsOf(task).parts;

  const toDrillRow = (t: Task): DrillRow => {
    const m = metricsOf(t);
    return {
      id: t.id,
      date: new Date(t.createdAt),
      client: clientsById.get(t.clientId)?.name || 'Unknown',
      vehicle: vehicleLabel(t.vehicleId),
      description: t.sessions?.find(s => s.description)?.description || '—',
      status: t.status,
      timeWorked: m.seconds,
      cost: m.cost,
      parts: m.parts,
      workerIds: m.workerIds,
    };
  };


  const availableVehicles = useMemo(() => {
    if (rptClient === 'all') return vehicles;
    return vehicles.filter(v => v.clientId === rptClient);
  }, [vehicles, rptClient]);

  const filteredTasks = useMemo(() => {
    return tasks.filter(t => {
      if (rptClient !== 'all' && t.clientId !== rptClient) return false;
      if (rptVehicle !== 'all' && t.vehicleId !== rptVehicle) return false;
      if (rptWorker !== 'all' && !getTaskWorkerIds(t).includes(rptWorker)) return false;
      const d = new Date(t.createdAt);
      if (rptDateFrom && d < rptDateFrom) return false;
      if (rptDateTo) {
        const endOfDay = new Date(rptDateTo);
        endOfDay.setHours(23, 59, 59, 999);
        if (d > endOfDay) return false;
      }
      if (t.status === 'completed' && !rptShowCompleted) return false;
      if (t.status === 'billed' && !rptShowBilled) return false;
      if (t.status === 'paid' && !rptShowPaid) return false;
      if (['pending', 'in-progress', 'paused'].includes(t.status) && !rptShowActive) return false;
      return true;
    });
  }, [tasks, rptClient, rptVehicle, rptWorker, rptDateFrom, rptDateTo, rptShowCompleted, rptShowBilled, rptShowPaid, rptShowActive]);

  // Per-worker totals for the summary chip row.
  const workerTotals = useMemo(() => {
    const map: Record<string, { seconds: number; cost: number }> = {};
    filteredTasks.forEach(t => {
      const ids = getTaskWorkerIds(t);
      const fallback = ids.length === 0 ? [''] : ids;
      const seconds = getTaskSeconds(t);
      const cost = getTaskCost(t);
      // Equal split across involved workers — keeps totals additive.
      const share = 1 / fallback.length;
      fallback.forEach(uid => {
        if (!map[uid]) map[uid] = { seconds: 0, cost: 0 };
        map[uid].seconds += seconds * share;
        map[uid].cost += cost * share;
      });
    });
    return Object.entries(map)
      .map(([uid, v]) => ({ uid, ...v }))
      .sort((a, b) => b.cost - a.cost);
  }, [filteredTasks, taskMetrics]);

  const revenueOverTime = useMemo(() => {
    const monthMap: Record<string, number> = {};
    filteredTasks.forEach(t => {
      const d = new Date(t.createdAt);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      monthMap[key] = (monthMap[key] || 0) + getTaskCost(t);
    });
    return Object.entries(monthMap)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, revenue]) => ({ month, revenue: Math.round(revenue * 100) / 100 }));
  }, [filteredTasks, taskMetrics]);

  // Mirror chart: merge overTime (positive) + received (negative) by month
  const revenueMirror = useMemo(() => {
    const overTimeMap: Record<string, number> = {};
    filteredTasks.forEach(t => {
      const d = new Date(t.createdAt);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      overTimeMap[key] = (overTimeMap[key] || 0) + getTaskCost(t);
    });
    const receivedMap: Record<string, number> = {};
    filteredTasks.filter(t => t.status === 'paid' && t.paidAt).forEach(t => {
      const paidDate = new Date(t.paidAt as unknown as string | Date);
      const key = `${paidDate.getFullYear()}-${String(paidDate.getMonth() + 1).padStart(2, '0')}`;
      const depAmt = t.depositApplied ? (t.depositApplied.vehicle || 0) + (t.depositApplied.client || 0) : 0;
      receivedMap[key] = (receivedMap[key] || 0) + Math.max(0, getTaskCost(t) - depAmt);
    });
    // Deposit draw counts as "received" on the date it was applied.
    filteredTasks.forEach(t => {
      const da = t.depositApplied;
      if (!da || !da.at) return;
      const amt = (da.vehicle || 0) + (da.client || 0);
      if (amt <= 0) return;
      const d = new Date(da.at);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      receivedMap[key] = (receivedMap[key] || 0) + amt;
    });
    const allMonths = [...new Set([...Object.keys(overTimeMap), ...Object.keys(receivedMap)])].sort();
    return allMonths.map(month => ({
      month,
      billed: Math.round((overTimeMap[month] || 0) * 100) / 100,
      received: -Math.round((receivedMap[month] || 0) * 100) / 100,
    }));
  }, [filteredTasks, taskMetrics]);

  const revenueByClient = useMemo(() => {
    const map: Record<string, { clientId: string; name: string; revenue: number }> = {};
    filteredTasks.forEach(t => {
      const client = clientsById.get(t.clientId);
      const key = t.clientId || 'unknown';
      if (!map[key]) map[key] = { clientId: key, name: client?.name || 'Unknown', revenue: 0 };
      map[key].revenue += getTaskCost(t);
    });
    return Object.values(map)
      .map(d => ({ ...d, revenue: Math.round(d.revenue * 100) / 100 }))
      .sort((a, b) => b.revenue - a.revenue);
  }, [filteredTasks, taskMetrics, clientsById]);

  const revenueByVehicle = useMemo(() => {
    const map: Record<string, { vehicleId: string; label: string; revenue: number }> = {};
    filteredTasks.forEach(t => {
      const label = vehicleLabel(t.vehicleId);
      if (!map[t.vehicleId]) map[t.vehicleId] = { vehicleId: t.vehicleId, label, revenue: 0 };
      map[t.vehicleId].revenue += getTaskCost(t);
    });
    return Object.values(map)
      .map(d => ({ ...d, revenue: Math.round(d.revenue * 100) / 100 }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 20);
  }, [filteredTasks, taskMetrics, vehiclesById]);

  // Stable color per vehicleId so Revenue by Vehicle + Time per day share a palette.
  const vehicleColorMap = useMemo(() => {
    const map: Record<string, string> = {};
    revenueByVehicle.forEach((v, i) => {
      map[v.vehicleId] = CHART_COLORS[(i + 3) % CHART_COLORS.length];
    });
    return map;
  }, [revenueByVehicle]);


  const tasksByStatus = useMemo(() => {
    const map: Record<string, number> = {};
    filteredTasks.forEach(t => { map[t.status] = (map[t.status] || 0) + 1; });
    return Object.entries(map).map(([status, count]) => ({
      name: status.charAt(0).toUpperCase() + status.slice(1),
      rawStatus: status,
      value: count,
      color: STATUS_COLORS[status] || '#94a3b8',
    }));
  }, [filteredTasks, taskMetrics]);

  const hoursOverTime = useMemo(() => {
    const monthMap: Record<string, number> = {};
    filteredTasks.forEach(t => {
      const d = new Date(t.createdAt);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      monthMap[key] = (monthMap[key] || 0) + getTaskSeconds(t);
    });
    return Object.entries(monthMap)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, seconds]) => ({ month, hours: Math.round((seconds / 3600) * 100) / 100 }));
  }, [filteredTasks, taskMetrics]);

  const carsOverTime = useMemo(() => {
    const monthMap: Record<string, Set<string>> = {};
    filteredTasks.forEach(t => {
      const d = new Date(t.createdAt);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      if (!monthMap[key]) monthMap[key] = new Set();
      monthMap[key].add(t.vehicleId);
    });
    return Object.entries(monthMap)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, set]) => ({ month, cars: set.size }));
  }, [filteredTasks, taskMetrics]);

  const detailData = useMemo(() => {
    const data = filteredTasks.map(toDrillRow);
    data.sort((a, b) => {
      const dir = sortDir === 'asc' ? 1 : -1;
      switch (sortField) {
        case 'date': return (a.date.getTime() - b.date.getTime()) * dir;
        case 'cost': return (a.cost - b.cost) * dir;
        case 'client': return a.client.localeCompare(b.client) * dir;
        case 'status': return a.status.localeCompare(b.status) * dir;
        default: return 0;
      }
    });
    return data;
  }, [filteredTasks, taskMetrics, clientsById, vehiclesById, sortField, sortDir]);

  const totalRevenue = useMemo(() => filteredTasks.filter(t => t.status === 'paid').reduce((s, t) => s + getTaskCost(t), 0), [filteredTasks, taskMetrics]);
  const totalHours = useMemo(() => filteredTasks.reduce((s, t) => s + getTaskSeconds(t), 0) / 3600, [filteredTasks, taskMetrics]);
  // Billed jobs still owed: labor + services − discount + parts, minus the
  // deposit left (billed-first rule, same as the client header).
  const unpaidBalance = useMemo(() => {
    const fullCost = (t: Task) => getTaskCost(t) + getTaskParts(t);
    return filteredTasks.filter(t => t.status === 'billed').reduce((s, t) => {
      const dep = depositForTask(t, vehicles, tasks, clientsById.get(t.clientId), fullCost);
      return s + Math.max(0, fullCost(t) - dep);
    }, 0);
  }, [filteredTasks, taskMetrics, vehicles, tasks, clientsById]);
  const totalParts = useMemo(() => filteredTasks.reduce((s, t) => s + getTaskParts(t), 0), [filteredTasks, taskMetrics]);
  // Money still to receive, by group (deposit left pays Billed first, then the rest).
  const owed = useMemo(() => {
    const fullCost = (t: Task) => getTaskCost(t) + getTaskParts(t);
    const due = (t: Task) => Math.max(0, fullCost(t) - depositForTask(t, vehicles, tasks, clientsById.get(t.clientId), fullCost));
    const isOpen = (t: Task) => ['pending', 'in-progress', 'paused', 'completed'].includes(t.status);
    const active = filteredTasks.filter(t => !t.isHistory && isOpen(t)).reduce((s, t) => s + due(t), 0);
    const history = filteredTasks.filter(t => t.isHistory && t.status !== 'paid').reduce((s, t) => s + due(t), 0);
    return { active, history, total: active + unpaidBalance + history };
  }, [filteredTasks, taskMetrics, vehicles, tasks, clientsById, unpaidBalance]);
  // Every job this year, any status: labor + services − discount + parts.
  const thisYear = new Date().getFullYear();
  const totalYear = useMemo(() => filteredTasks
    .filter(t => new Date(t.createdAt).getFullYear() === thisYear)
    .reduce((s, t) => s + getTaskCost(t) + getTaskParts(t), 0), [filteredTasks, taskMetrics, thisYear]);
  const ROW_WINDOW = 200;
  const visibleDetailData = useMemo(
    () => (showAllRows ? detailData : detailData.slice(0, ROW_WINDOW)),
    [detailData, showAllRows]
  );

  const detailRevenue = useMemo(() => detailData.reduce((s, r) => s + r.cost, 0), [detailData]);
  const detailParts = useMemo(() => detailData.reduce((s, r) => s + r.parts, 0), [detailData]);

  // Build per-day stacked dataset.
  // When a vehicle is drilled: each stack segment = one work period.
  // When no vehicle drilled: each stack segment = one vehicle's total that day.
  const vehicleDaily = useMemo(() => {
    const source = drillVehicle?.vehicleId
      ? filteredTasks.filter(t => t.vehicleId === drillVehicle.vehicleId)
      : filteredTasks;

    if (source.length === 0) return { data: [] as any[], vehKeys: [] as string[], perKeys: [] as string[], labels: {} as Record<string, string> };

    type Day = { date: Date; segs: Map<string, number> };
    const buckets = new Map<string, Day>();
    const vehKeys: string[] = [];
    const perKeys: string[] = [];
    const labels: Record<string, string> = {};
    const ensureKey = (arr: string[], key: string, label: string) => {
      if (!arr.includes(key)) arr.push(key);
      if (!labels[key]) labels[key] = label;
    };
    const putSeg = (dayKey: string, dayDate: Date, segKey: string, seconds: number) => {
      let day = buckets.get(dayKey);
      if (!day) { day = { date: dayDate, segs: new Map() }; buckets.set(dayKey, day); }
      day.segs.set(segKey, (day.segs.get(segKey) || 0) + seconds);
    };

    if (drillVehicle?.vehicleId) {
      const tasks = source.slice().sort((a, b) =>
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
      let g = 0;
      for (const t of tasks) {
        const sessions = (t.sessions || []).slice().sort((a, b) =>
          new Date(a.createdAt as any).getTime() - new Date(b.createdAt as any).getTime());
        for (const s of sessions) {
          const periods = (s.periods || []).slice().sort((a, b) =>
            new Date(a.startTime as any).getTime() - new Date(b.startTime as any).getTime());
          for (const p of periods) {
            if (!p.duration || p.duration <= 0) continue;
            const d = new Date(p.startTime as any);
            const dayKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            g++;
            const key = `p${g}`;
            ensureKey(perKeys, key, `Period ${g}`);
            putSeg(dayKey, new Date(d.getFullYear(), d.getMonth(), d.getDate()), key, p.duration);
          }
        }
      }
    } else {
      let g = 0;
      for (const t of source) {
        const vehKey = `v_${t.vehicleId || 'none'}`;
        const vLabel = vehicleLabel(t.vehicleId) || 'Unknown vehicle';
        ensureKey(vehKeys, vehKey, vLabel);
        for (const s of (t.sessions || [])) {
          for (const p of (s.periods || [])) {
            if (!p.duration || p.duration <= 0) continue;
            const d = new Date(p.startTime as any);
            const dayKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            const dayDate = new Date(d.getFullYear(), d.getMonth(), d.getDate());
            putSeg(dayKey, dayDate, vehKey, p.duration);
            g++;
            const perKey = `p_${g}`;
            ensureKey(perKeys, perKey, `Period ${g} — ${vLabel}`);
            putSeg(dayKey, dayDate, perKey, p.duration);
          }
        }
      }
    }

    const data = Array.from(buckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, b]) => {
        const row: any = {
          day: `${String(b.date.getDate()).padStart(2, '0')}/${String(b.date.getMonth() + 1).padStart(2, '0')}`,
          dayKey: key,
        };
        let total = 0;
        for (const [k, v] of b.segs.entries()) {
          row[k] = v;
          if (k.startsWith('v_') || k.startsWith('p') && !k.startsWith('p_')) total += v;
          // For drilled-vehicle mode, periods use 'p<n>' (no underscore) and sum to day total.
          // For all-vehicles mode, vehicle segments ('v_*') sum to day total; 'p_*' duplicate.
        }
        // Recompute total properly: prefer vehicle sum if any, else period sum.
        const vehTotal = Array.from(b.segs.entries()).filter(([k]) => k.startsWith('v_')).reduce((s, [, v]) => s + v, 0);
        const perTotalDrill = Array.from(b.segs.entries()).filter(([k]) => /^p\d/.test(k)).reduce((s, [, v]) => s + v, 0);
        row.total = vehTotal || perTotalDrill;
        return row;
      });

    return { data, vehKeys, perKeys, labels };
  }, [drillVehicle, filteredTasks, vehicles]);

  // Recharts draws every series on every day, so one series per vehicle and per
  // period (hundreds) froze the page. Reuse a few per-day "slots" instead and
  // carry each segment's own label + color on the row, so the chart looks the same.
  const dailySlots = useMemo(() => {
    const { data, vehKeys, perKeys, labels } = vehicleDaily;
    const drilled = !!drillVehicle?.vehicleId;
    let vehSlots = 0;
    let perSlots = 0;
    const rows = data.map((src: any) => {
      const row: any = { day: src.day, dayKey: src.dayKey, total: src.total, meta: {} };
      let j = 0;
      vehKeys.forEach((key, i) => {
        if (src[key] == null) return;
        const slot = `v_s${j++}`;
        row[slot] = src[key];
        row.meta[slot] = { label: labels[key] || key, fill: vehicleColorMap[key.slice(2)] || CHART_COLORS[i % CHART_COLORS.length] };
      });
      vehSlots = Math.max(vehSlots, j);
      j = 0;
      perKeys.forEach((key, i) => {
        if (src[key] == null) return;
        const slot = drilled ? `p${j++}` : `p_s${j++}`;
        row[slot] = src[key];
        row.meta[slot] = { label: labels[key] || key, fill: PERIOD_COLORS[i % PERIOD_COLORS.length] };
      });
      perSlots = Math.max(perSlots, j);
      return row;
    });
    const vehSlotKeys = Array.from({ length: vehSlots }, (_, k) => `v_s${k}`);
    const perSlotKeys = Array.from({ length: perSlots }, (_, k) => (drilled ? `p${k}` : `p_s${k}`));
    return { data: rows, vehSlotKeys, perSlotKeys };
  }, [vehicleDaily, vehicleColorMap, drillVehicle]);





  const drillRowsForMonth = (month: string) =>
    filteredTasks.filter(t => {
      const d = new Date(t.createdAt);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` === month;
    }).map(toDrillRow);

  const handleRevTimeClick = (e: any) => {
    const month = e?.activeLabel; if (!month) return;
    setDrillRevTime({ label: `Revenue — ${month}`, rows: drillRowsForMonth(month) });
  };
  const handleClientClick = (e: any) => {
    const p = e?.activePayload?.[0]?.payload;
    if (!p?.clientId) return;
    setDrillClient({ label: `Client — ${p.name}`, rows: filteredTasks.filter(t => t.clientId === p.clientId).map(toDrillRow) });
  };
  const handleVehicleClick = (e: any) => {
    const p = e?.activePayload?.[0]?.payload;
    if (!p?.vehicleId) return;
    setDrillVehicle({ label: `Vehicle — ${p.label}`, vehicleId: p.vehicleId, rows: filteredTasks.filter(t => t.vehicleId === p.vehicleId).map(toDrillRow) });
  };
  const handleStatusClick = (e: any) => {
    if (!e?.rawStatus) return;
    setDrillStatus({ label: `Status — ${e.name}`, rows: filteredTasks.filter(t => t.status === e.rawStatus).map(toDrillRow) });
  };
  const handleHoursClick = (e: any) => {
    const month = e?.activeLabel; if (!month) return;
    setDrillHours({ label: `Hours — ${month}`, rows: drillRowsForMonth(month) });
  };
  const handleCarsClick = (e: any) => {
    const month = e?.activeLabel; if (!month) return;
    setDrillCars({ label: `Cars — ${month}`, rows: drillRowsForMonth(month) });
  };

  const toggleSort = (field: typeof sortField) => {
    if (sortField === field) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortField(field); setSortDir('desc'); }
  };
  const SortIcon = ({ field }: { field: typeof sortField }) => {
    if (sortField !== field) return null;
    return sortDir === 'asc' ? <ArrowUp className="h-3 w-3 inline ml-1" /> : <ArrowDown className="h-3 w-3 inline ml-1" />;
  };
  const DatePicker = ({ value, onChange, label }: { value?: Date; onChange: (d?: Date) => void; label: string }) => (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className={cn("w-[140px] justify-start text-left font-normal h-8", !value && "text-muted-foreground")}>
          <CalendarIcon className="mr-1 h-3 w-3" />
          {value ? format(value, 'MMM d, yyyy') : label}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar mode="single" selected={value} onSelect={onChange} className="p-3 pointer-events-auto" />
      </PopoverContent>
    </Popover>
  );

  const clientChartHeight = Math.max(120, revenueByClient.length * 22);
  const vehicleChartHeight = Math.max(120, revenueByVehicle.length * 22);

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="bg-card border-b px-6 py-3 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={rptClient} onValueChange={v => { setRptClient(v); setRptVehicle('all'); }}>
            <SelectTrigger className="w-[160px] h-8 text-sm"><SelectValue placeholder="All Clients" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Clients</SelectItem>
              {clients.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={rptVehicle} onValueChange={setRptVehicle}>
            <SelectTrigger className="w-[180px] h-8 text-sm"><SelectValue placeholder="All Vehicles" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Vehicles</SelectItem>
              {availableVehicles.map(v => (
                <SelectItem key={v.id} value={v.id}>{[v.year, v.make, v.model].filter(Boolean).join(' ') || v.vin}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={rptWorker} onValueChange={setRptWorker}>
            <SelectTrigger className="w-[150px] h-8 text-sm"><SelectValue placeholder="All Workers" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Workers</SelectItem>
              {allWorkers().map(w => (
                <SelectItem key={w.id} value={w.id}>{w.firstName}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex items-center gap-1">
            <Button size="sm" variant={rptShowActive ? 'default' : 'outline'} onClick={() => setRptShowActive(!rptShowActive)}
              className={cn("h-8 text-xs", rptShowActive && "bg-blue-600 hover:bg-blue-700")}>Active</Button>
            <Button size="sm" variant={rptShowCompleted ? 'default' : 'outline'} onClick={() => setRptShowCompleted(!rptShowCompleted)}
              className={cn("h-8 text-xs", rptShowCompleted && "bg-green-600 hover:bg-green-700")}>Completed</Button>
            <Button size="sm" variant={rptShowBilled ? 'default' : 'outline'} onClick={() => setRptShowBilled(!rptShowBilled)}
              className={cn("h-8 text-xs", rptShowBilled && "bg-purple-600 hover:bg-purple-700")}>Billed</Button>
            <Button size="sm" variant={rptShowPaid ? 'default' : 'outline'} onClick={() => setRptShowPaid(!rptShowPaid)}
              className={cn("h-8 text-xs", rptShowPaid && "bg-emerald-600 hover:bg-emerald-700")}>Paid</Button>
          </div>
          <DatePicker value={rptDateFrom} onChange={setRptDateFrom} label="From" />
          <DatePicker value={rptDateTo} onChange={setRptDateTo} label="To" />
          <Button variant="ghost" size="sm" onClick={resetFilters} className="h-8">
            <RotateCcw className="h-3 w-3 mr-1" /> Reset
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-lg border bg-green-50 text-green-700 border-green-200 dark:bg-green-950/40 dark:text-green-400 dark:border-green-700" title="Work not billed yet (in progress + completed): labor + services − discount + parts, minus deposit left after Billed.">
              <span className="text-xs font-medium">Active:</span>
              <span className="text-xs font-bold">{formatCurrency(owed.active)}</span>
            </div>
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-lg border bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-400 dark:border-amber-700" title="Billed jobs still owed: labor + services − discount + parts, minus deposit left (deposit pays Billed first).">
              <span className="text-xs font-medium">Billed, to get paid:</span>
              <span className="text-xs font-bold">{formatCurrency(unpaidBalance)}</span>
            </div>
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-lg border bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-400 dark:border-sky-700" title="Imported History jobs not paid yet.">
              <span className="text-xs font-medium">History not paid:</span>
              <span className="text-xs font-bold">{formatCurrency(owed.history)}</span>
            </div>
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-lg border bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-400 dark:border-red-700" title="Active + Billed, to get paid + History not paid.">
              <span className="text-xs font-medium">Total to receive:</span>
              <span className="text-xs font-bold">{formatCurrency(owed.total)}</span>
            </div>
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-lg border bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/40 dark:text-violet-400 dark:border-violet-700" title="Every job this year, any status: labor + services − discount + parts.">
              <span className="text-xs font-medium">Total year {thisYear}:</span>
              <span className="text-xs font-bold">{formatCurrency(totalYear)}</span>
            </div>
          </div>
          <div className="ml-auto flex items-center gap-3 text-sm text-muted-foreground">
            <span><strong className="text-foreground">{filteredTasks.length}</strong> tasks</span>
            <span title="Paid tasks. Labor + services − discount. Parts excluded (pass-through)."><strong className="text-foreground">{formatCurrency(totalRevenue)}</strong> revenue</span>
            {totalParts > 0 && (
              <span title="Parts billed to client — pass-through cost, not counted as revenue.">
                <strong className="text-muted-foreground">{formatCurrency(totalParts)}</strong> parts
              </span>
            )}
            <span><strong className="text-foreground">{totalHours.toFixed(1)}</strong> hrs</span>
          </div>
        </div>
        {workerTotals.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 mt-2">
            <span className="text-[11px] uppercase tracking-wide text-muted-foreground font-semibold">By worker:</span>
            {workerTotals.map(({ uid, seconds, cost }) => (
              <div key={uid || 'unknown'} className="flex items-center gap-1.5 text-xs">
                <WorkerChip worker={getWorker(uid)} size="xs" />
                <span className="font-mono text-muted-foreground">{(seconds / 3600).toFixed(1)}h</span>
                <span className="font-mono font-semibold">{formatCurrency(cost)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

          {/* 1. Revenue Mirror — billed (up) + received (down) */}
          <Card className="border-2 border-green-500/30 lg:col-span-2">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-medium text-green-700 dark:text-green-400">
                  Revenue Over Time <span className="text-[10px] font-normal text-muted-foreground ml-1">(click bar to drill)</span>
                </CardTitle>
                <div className="flex items-center gap-4 text-[11px] text-muted-foreground">
                  <span className="flex items-center gap-1" title="Labor + services − discount, bucketed by work date. Parts excluded."><span className="inline-block w-3 h-3 rounded-sm bg-green-500 mr-1"></span>Earned (work date)</span>
                  <span className="flex items-center gap-1" title="Cash received on paid date + deposits on the date applied."><span className="inline-block w-3 h-3 rounded-sm bg-emerald-400 mr-1"></span>Received (paid date)</span>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="h-[380px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={revenueMirror} onClick={handleRevTimeClick} style={{ cursor: 'pointer' }} margin={{ top: 10, right: 10, left: 10, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                    <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" tickFormatter={v => `$${Math.abs(v)}`} />
                    <Tooltip formatter={(v: number, name: string) => [formatCurrency(Math.abs(v as number)), name === 'billed' ? 'Earned' : 'Received']} contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))' }} />
                    <ReferenceLine y={0} stroke="hsl(var(--border))" strokeWidth={2} />
                    <Bar dataKey="billed" fill="#22c55e" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="received" fill="#10b981" radius={[0, 0, 4, 4]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              {drillRevTime && <DrillTable drill={drillRevTime} onClose={() => setDrillRevTime(null)} />}
            </CardContent>
          </Card>

          {/* 2. Vehicle revenue + time worked — linked, one card */}
          <Card className="border-2 border-purple-500/30 lg:col-span-2">
            <CardContent className="pt-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Left: Revenue by Vehicle */}
                <div>
                  <div className="text-sm font-medium text-purple-700 dark:text-purple-400 mb-2">
                    Revenue by Vehicle (Top 20)
                    <span className="text-[10px] font-normal text-muted-foreground ml-1">(click bar to drill)</span>
                  </div>
                  <div className="h-[380px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={revenueByVehicle} layout="vertical" onClick={handleVehicleClick} style={{ cursor: 'pointer' }} margin={{ top: 10, right: 10, left: 10, bottom: 5 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                        <XAxis type="number" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" tickFormatter={v => `$${v}`} />
                        <YAxis dataKey="label" type="category" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" width={140} />
                        <Tooltip formatter={(v: number) => formatCurrency(v)} contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))' }} />
                        <Bar dataKey="revenue" radius={[0, 4, 4, 0]} barSize={14}>
                          {revenueByVehicle.map((_, i) => <Cell key={i} fill={CHART_COLORS[(i + 3) % CHART_COLORS.length]} />)}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Right: Time worked per day */}
                <div>
                  <div className="text-sm font-medium text-purple-700 dark:text-purple-400 mb-2">
                    Time worked per day
                    <span className="text-[10px] font-normal text-muted-foreground ml-1">
                      {drillVehicle?.vehicleId
                        ? `— ${drillVehicle.label.replace(/^Vehicle — /, '')}`
                        : '— all vehicles (click a vehicle bar to filter)'}
                    </span>
                  </div>
                  <div className="h-[380px]">
                    {vehicleDaily.data.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-sm text-muted-foreground">
                        No time data for current filters.
                      </div>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={dailySlots.data} margin={{ top: 10, right: 10, left: 10, bottom: 5 }} barGap={0}>
                          <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                          <XAxis dataKey="day" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                          <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" tickFormatter={(v) => formatHm(Number(v))} />
                          <Tooltip
                            formatter={(v: any, name: any, item: any) => [formatHm(Number(v)), item?.payload?.meta?.[item?.dataKey]?.label || name]}
                            labelFormatter={(l, payload) => {
                              // Avoid double-counting: sum only vehicle bars when present, else period bars.
                              const vehSum = payload?.filter((p: any) => String(p?.dataKey || '').startsWith('v_'))
                                .reduce((s: number, p: any) => s + Number(p?.value || 0), 0) || 0;
                              const perSum = payload?.filter((p: any) => /^p\d|^p_/.test(String(p?.dataKey || '')))
                                .reduce((s: number, p: any) => s + Number(p?.value || 0), 0) || 0;
                              return `${l} — total ${formatHm(vehSum || perSum)}`;
                            }}
                            contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))' }}
                          />
                          {dailySlots.vehSlotKeys.map(key => (
                            <Bar key={key} dataKey={key} stackId="veh">
                              {dailySlots.data.map((row: any, i: number) => (
                                <Cell key={i} fill={row.meta[key]?.fill || CHART_COLORS[0]} />
                              ))}
                            </Bar>
                          ))}
                          {dailySlots.perSlotKeys.map(key => (
                            <Bar key={key} dataKey={key} stackId="per">
                              {dailySlots.data.map((row: any, i: number) => (
                                <Cell key={i} fill={row.meta[key]?.fill || PERIOD_COLORS[0]} />
                              ))}
                            </Bar>
                          ))}

                        </BarChart>
                      </ResponsiveContainer>
                    )}
                  </div>
                </div>
              </div>
              {drillVehicle && <DrillTable drill={drillVehicle} onClose={() => setDrillVehicle(null)} />}
            </CardContent>
          </Card>


          {/* 3. Revenue by Client */}
          <Card className="border-2 border-blue-500/30">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-blue-700 dark:text-blue-400">
                Revenue by Client <span className="text-[10px] font-normal text-muted-foreground ml-1">(click bar to drill)</span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-[380px]">

                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={revenueByClient} layout="vertical" onClick={handleClientClick} style={{ cursor: 'pointer' }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis type="number" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" tickFormatter={v => `$${v}`} />
                    <YAxis dataKey="name" type="category" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" width={120} />
                    <Tooltip formatter={(v: number) => formatCurrency(v)} contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))' }} />
                    <Bar dataKey="revenue" radius={[0, 4, 4, 0]} barSize={14}>
                      {revenueByClient.map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              {drillClient && <DrillTable drill={drillClient} onClose={() => setDrillClient(null)} />}
            </CardContent>
          </Card>



          {/* 4. Tasks by Status */}
          <Card className="border-2 border-amber-500/30">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-amber-700 dark:text-amber-400">
                Tasks by Status <span className="text-[10px] font-normal text-muted-foreground ml-1">(click slice to drill)</span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-[250px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={tasksByStatus} cx="50%" cy="50%" innerRadius={50} outerRadius={90}
                      dataKey="value" nameKey="name"
                      label={({ name, value }) => `${name}: ${value}`}
                      onClick={handleStatusClick} style={{ cursor: 'pointer' }}>
                      {tasksByStatus.map((entry, i) => <Cell key={i} fill={entry.color} />)}
                    </Pie>
                    <Tooltip contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))' }} />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              {drillStatus && <DrillTable drill={drillStatus} onClose={() => setDrillStatus(null)} />}
            </CardContent>
          </Card>

          {/* 5. Work Hours Over Time */}
          <Card className="border-2 border-cyan-500/30">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-cyan-700 dark:text-cyan-400">
                Work Hours Over Time <span className="text-[10px] font-normal text-muted-foreground ml-1">(click to drill)</span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-[250px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={hoursOverTime} onClick={handleHoursClick} style={{ cursor: 'pointer' }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                    <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                    <Tooltip formatter={(v: number) => `${v} hrs`} contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))' }} />
                    <Area type="monotone" dataKey="hours" stroke="#06b6d4" fill="#06b6d4" fillOpacity={0.2} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              {drillHours && <DrillTable drill={drillHours} onClose={() => setDrillHours(null)} />}
            </CardContent>
          </Card>

          {/* 6. Cars Serviced Over Time */}
          <Card className="border-2 border-indigo-500/30">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-indigo-700 dark:text-indigo-400">
                Cars Serviced Over Time <span className="text-[10px] font-normal text-muted-foreground ml-1">(click bar to drill)</span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-[250px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={carsOverTime} onClick={handleCarsClick} style={{ cursor: 'pointer' }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                    <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" allowDecimals={false} />
                    <Tooltip contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))' }} />
                    <Bar dataKey="cars" fill="#6366f1" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              {drillCars && <DrillTable drill={drillCars} onClose={() => setDrillCars(null)} />}
            </CardContent>
          </Card>

        </div>

        {/* Detail Table */}
        <Card className="border-2 border-border">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">All Tasks ({detailData.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th className="text-left py-2 cursor-pointer hover:text-foreground" onClick={() => toggleSort('date')}>Date <SortIcon field="date" /></th>
                    <th className="text-left py-2 cursor-pointer hover:text-foreground" onClick={() => toggleSort('client')}>Client <SortIcon field="client" /></th>
                    <th className="text-left py-2">Vehicle</th>
                    <th className="text-left py-2">Worker</th>
                    <th className="text-left py-2">Description</th>
                    <th className="text-left py-2 cursor-pointer hover:text-foreground" onClick={() => toggleSort('status')}>Status <SortIcon field="status" /></th>
                    <th className="text-right py-2">Time</th>
                    <th className="text-right py-2" title="Parts billed to client — pass-through cost, not counted as revenue.">Parts</th>
                    <th className="text-right py-2 cursor-pointer hover:text-foreground" onClick={() => toggleSort('cost')} title="Labor + services − discount. Parts excluded.">Revenue <SortIcon field="cost" /></th>
                  </tr>
                </thead>
                <tbody>
                  {visibleDetailData.map(r => (
                    <tr key={r.id} className="border-b border-border/50 hover:bg-muted/50">
                      <td className="py-2">{format(r.date, 'MMM d, yyyy')}</td>
                      <td className="py-2">{r.client}</td>
                      <td className="py-2">{r.vehicle}</td>
                      <td className="py-2">
                        <div className="flex flex-wrap gap-1">
                          {r.workerIds.length === 0 ? <span className="text-muted-foreground text-xs">—</span> :
                            r.workerIds.map(uid => <WorkerChip key={uid} worker={getWorker(uid)} size="xs" />)}
                        </div>
                      </td>
                      <td className="py-2 max-w-[250px] truncate text-muted-foreground" title={r.description}>{r.description}</td>
                      <td className="py-2"><Badge className={cn('text-[10px] capitalize', statusBadgeColors[r.status] || '')}>{r.status}</Badge></td>
                      <td className="py-2 text-right font-mono text-xs">{formatDuration(r.timeWorked)}</td>
                      <td className="py-2 text-right font-mono text-muted-foreground text-xs">{r.parts > 0 ? formatCurrency(r.parts) : '—'}</td>
                      <td className="py-2 text-right font-mono">{formatCurrency(r.cost)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 font-semibold">
                    <td colSpan={6} className="py-2">Totals</td>
                    <td className="py-2 text-right font-mono text-xs">{formatDuration(detailData.reduce((s, r) => s + r.timeWorked, 0))}</td>
                    <td className="py-2 text-right font-mono text-muted-foreground text-xs">{formatCurrency(detailParts)}</td>
                    <td className="py-2 text-right font-mono">{formatCurrency(detailRevenue)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {!showAllRows && detailData.length > visibleDetailData.length && (
              <div className="pt-3 text-center">
                <Button variant="outline" size="sm" onClick={() => setShowAllRows(true)}>
                  Show all {detailData.length} rows
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
};
