import { useCanMarkPaid } from '@/lib/permissions';
import { useState, useMemo, useEffect, useRef } from 'react';
import { Settings as SettingsIcon, Search, Upload, Download, Pencil, Trash2, Receipt, DollarSign, ChevronDown, ChevronRight, ImageOff, Car, Mail, Phone, CreditCard, ArrowRightLeft, TrendingUp, Plus, FileText, ExternalLink, Save, X, UserPlus, ArrowUp, ArrowDown, BarChart3, Printer, KeyRound, Link2, Eye, Users, FileUp, Square, Play, Pause, ArrowLeft } from 'lucide-react';
import { CompleteWorkDialog } from '@/components/CompleteWorkDialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { TaskInlineEditor } from '@/components/TaskInlineEditor';
import { ImportedBadge } from '@/components/ImportedBadge';
import { DesktopSettingsView } from '@/components/DesktopSettingsView';
import { GmailDiagnostics } from '@/components/GmailDiagnostics';
import { DesktopReportsView } from '@/components/DesktopReportsView';
import { DesktopInvoiceView } from '@/components/DesktopInvoiceView';
import { DesktopClientsView } from '@/components/DesktopClientsView';
import { AddClientDialog } from '@/components/AddClientDialog';
import { AddClientPage } from '@/components/AddClientPage';
import { AddVehiclePage } from '@/components/AddVehiclePage';
import { AddVehicleDialog } from '@/components/AddVehicleDialog';

import { useClients, useVehicles, useTasks, useSettings, useCloudSync, setCloudPushEnabled, pushNow, useSchedule } from '@/hooks/useStorage';
import { ScheduleView } from '@/components/ScheduleView';
import { DesktopScheduleView } from '@/components/DesktopScheduleView';
import { Calendar as CalendarIcon } from 'lucide-react';
import { capacitorStorage } from '@/lib/capacitorStorage';
import { Task, Client, Vehicle, WorkSession, WorkPeriod, Part, DepositEntry } from '@/types';
import { DepositLedger } from '@/components/DepositLedger';
import { normalizeDeposits, depositTotal, allocateDepositUsage } from '@/lib/depositLedger';
import { useNotifications } from '@/hooks/useNotifications';
import { formatDuration, formatCurrency, formatTime, calcPeriodCost, formatSessionRange } from '@/lib/formatTime';
import { computeTaskTotal, computeVehicleTotal, computeTaskCost, makeBillingLock, computeTaskTotalAllocated } from '@/lib/billing';
import { getClientFinancials as sharedGetClientFinancials, getVehicleFinancials as sharedGetVehicleFinancials } from '@/lib/clientFinancials';
import { photoStorageService } from '@/services/photoStorageService';
import { syncPortalToCloud, generateAccessCode, calculateClientCosts, encodeClientData, generatePortalHtmlFile, PORTAL_BASE_URL, openShopPortal } from '@/lib/clientPortalUtils';
import { parseWorkHistoryXls } from '@/lib/xlsImporter';
import { SyncData } from '@/services/appSyncService';
import { getVehicleColorScheme } from '@/lib/vehicleColors';
import { getSessionColorScheme } from '@/lib/sessionColors';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { PhoneContact } from '@/services/contactsService';
import jsPDF from 'jspdf';
import { stripDiacritics, downloadBlob } from '@/lib/pdfUtils';
import { supabase } from '@/integrations/supabase/client';
import { appSyncService } from '@/services/appSyncService';
import { billWithDiagnostic } from '@/lib/billDiagnostic';
// Shown even when on-screen messages are turned off in Settings.
import { toast as alwaysToast } from '@/hooks/use-toast';
import { renderBillPdf } from '@/lib/billPdfRenderer';
import { useAuth } from '@/contexts/AuthContext';
import { useWorkers } from '@/lib/workers';
import { WorkerChip } from '@/components/WorkerChip';
import { applyDepositOnPaid, remainingClientDeposit, remainingVehicleDeposit, sumDepositAppliedToClient, sumDepositAppliedToVehicle, splitDepositLeft, computeOpenBalance, depositForTask, isCompletedMoney } from '@/lib/deposit';
import { buildPauseUpdatesForRunningTasks, buildSingleRunnerHealUpdates } from '@/lib/timerControl';


type FilterType = 'all' | 'active' | 'completed' | 'billed' | 'paid' | 'history';

const statusMatches = (status: string, filter: FilterType): boolean => {
  switch (filter) {
    case 'all': return status !== 'paid';
    case 'active': return ['pending', 'in-progress', 'paused'].includes(status);
    case 'completed': return status === 'completed';
    case 'billed': return status === 'billed';
    case 'paid': return status === 'paid';
    default: return true;
  }
};

// Lists: History shows only imported old jobs; the other tabs never list them.
const taskMatches = (task: Task, filter: FilterType): boolean =>
  filter === 'history' ? !!task.isHistory : !task.isHistory && statusMatches(task.status, filter);

// Money: History jobs still count by their status (paid / not paid) on the other tabs.
// Money: History jobs count on All (open work) and Paid. Billed shows unpaid
// History on its own line; Completed and Active never include History.
const historyMoneyTasks = (tasks: Task[], clientId: string, filter: FilterType): Task[] =>
  filter === 'all' || filter === 'paid'
    ? tasks.filter(t => t.isHistory && t.clientId === clientId && statusMatches(t.status === 'paid' ? 'paid' : 'billed', filter))
    : [];

const statusColors: Record<string, string> = {
  'pending': 'bg-yellow-500/20 text-yellow-700 dark:text-yellow-400 border-yellow-500/40',
  'in-progress': 'bg-blue-500/20 text-blue-700 dark:text-blue-400 border-blue-500/40',
  'paused': 'bg-orange-500/20 text-orange-700 dark:text-orange-400 border-orange-500/40',
  'completed': 'bg-green-500/20 text-green-700 dark:text-green-400 border-green-500/40',
  'billed': 'bg-purple-500/20 text-purple-700 dark:text-purple-400 border-purple-500/40',
  'paid': 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border-emerald-500/40',
};

const DesktopDashboard = () => {
  const clientsHook = useClients();
  const vehiclesHook = useVehicles();
  const tasksHook = useTasks();
  const settingsHook = useSettings();
  const scheduleHook = useSchedule();

  const { clients, addClient, updateClient, deleteClient } = clientsHook;
  const { vehicles, addVehicle, updateVehicle, deleteVehicle } = vehiclesHook;
  const { tasks, setTasks, addTask, updateTask, deleteTask, batchUpdateTasks } = tasksHook;
  const { settings, setSettings } = settingsHook;
  const { schedule, addEntry: addScheduleEntry, updateEntry: updateScheduleEntry, deleteEntry: deleteScheduleEntry } = scheduleHook;

  const { user } = useAuth();
  const currentUserId = user?.id;
  const mayMarkPaid = useCanMarkPaid();
  const { getWorker, allWorkers } = useWorkers();

  const { syncing, lastSyncAt, refresh } = useCloudSync({
    clients: clientsHook,
    vehicles: vehiclesHook,
    tasks: tasksHook,
    settings: settingsHook,
    schedule: scheduleHook,
  });
  const [saving, setSaving] = useState(false);
  const [showInbox, setShowInbox] = useState(false);
  const [inboxBusy, setInboxBusy] = useState(false);
  const [inboxRefreshFailed, setInboxRefreshFailed] = useState(false);
  const editingNowRef = useRef(false);


  // Desktop is FULLY MANUAL with the cloud:
  //  - cloud push is disabled on mount (local writes stay local)
  //  - no auto-pull on focus/visibility/interval
  //  - user clicks "Reload" to pull, "Save" to push
  useEffect(() => {
    setCloudPushEnabled(false);
    return () => { setCloudPushEnabled(true); };
  }, []);

  // First-load pull so the page isn't empty on initial mount.
  const didFirstLoadRef = useRef(false);
  useEffect(() => {
    if (didFirstLoadRef.current) return;
    didFirstLoadRef.current = true;
    // Baseline is captured by the dirty-tracking effect once the pulled
    // data is in React state (see lastSyncAt below).
    refresh().catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // --- Dirty tracking (local changes not yet pushed to cloud) ---
  const baselineRef = useRef<string>('');
  // Set when the next state change should become the new baseline
  // (e.g. after a backup import replaces everything).
  const rebaselineRef = useRef(false);
  const baselineSyncAtRef = useRef<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [dirtyCount, setDirtyCount] = useState(0);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [lastLoadedAt, setLastLoadedAt] = useState<Date | null>(null);

  // Portal PIN and portal id come from the portal server on every portal sync
  // (the PIN is never uploaded), so writing them back is not an unsaved change.
  // Same data with fields in a different order (e.g. parsed from a backup file)
  // must compare equal, so keys are sorted before comparing.
  const stable = (v: any) => JSON.stringify(v, (_k, val) =>
    val && typeof val === 'object' && !Array.isArray(val)
      ? Object.fromEntries(Object.keys(val).sort().map(k => [k, val[k]]))
      : val);
  const withoutPortalFields = () => clients.map(({ accessCode: _pin, portalId: _portal, ...c }) => c);
  const computeSnapshotKey = () => stable({
    c: withoutPortalFields(), v: vehicles, t: tasks, s: settings, sc: schedule,
  });
  const snapshotBaseline = () => {
    baselineRef.current = computeSnapshotKey();
    setIsDirty(false);
    setDirtyCount(0);
  };

  // Recompute dirty whenever any tracked slice changes.
  useEffect(() => {
    // A fresh cloud pull (lastSyncAt changes in the same render as the
    // pulled data) or an import resets the baseline to what is on screen now.
    if ((lastSyncAt && lastSyncAt !== baselineSyncAtRef.current) || rebaselineRef.current) {
      baselineSyncAtRef.current = lastSyncAt;
      rebaselineRef.current = false;
      snapshotBaseline();
      return;
    }
    if (!baselineRef.current) return; // baseline not captured yet
    const current = computeSnapshotKey();
    if (current === baselineRef.current) {
      setIsDirty(false);
      setDirtyCount(0);
      return;
    }
    // Count changed items (added, edited, deleted) across everything that Save pushes.
    try {
      const base = JSON.parse(baselineRef.current);
      const countChanged = (now: any[], before: any[]) => {
        const beforeById = new Map<string, string>((before || []).map((x: any) => [x.id, stable(x)]));
        let n = 0;
        for (const x of now || []) {
          const was = beforeById.get(x.id);
          if (!was || was !== stable(x)) n++;
          beforeById.delete(x.id);
        }
        return n + beforeById.size; // deletions
      };
      let changed = countChanged(tasks, base.t) + countChanged(withoutPortalFields(), base.c)
        + countChanged(vehicles, base.v) + countChanged(schedule, base.sc);
      if (stable(settings) !== stable(base.s)) changed++;
      setDirtyCount(changed);
    } catch { setDirtyCount(0); }
    setIsDirty(true);
  }, [clients, vehicles, tasks, settings, schedule, lastSyncAt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Warn before navigating away with unsaved changes.
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (!isDirty) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);


  // After a backup import, re-read all data from storage and update React state directly
  useEffect(() => {
    const handleImportComplete = async (e?: Event) => {
      const [freshClients, freshVehicles, freshTasks, freshSettings, freshSchedule] = await Promise.all([
        capacitorStorage.getClients(),
        capacitorStorage.getVehicles(),
        capacitorStorage.getTasks(),
        capacitorStorage.getSettings(),
        capacitorStorage.getSchedule(),
      ]);
      clientsHook.replaceAll(freshClients);
      vehiclesHook.replaceAll(freshVehicles);
      tasksHook.replaceAll(freshTasks);
      settingsHook.replaceAll(freshSettings);
      // If the restore already reached the cloud there is nothing to save; if not,
      // keep the old baseline so Save shows the restore as unsaved changes.
      if ((e as CustomEvent | undefined)?.detail?.pushed) rebaselineRef.current = true;
      scheduleHook.replaceAll(freshSchedule);
    };
    window.addEventListener('chiptime:import-complete', handleImportComplete);
    return () => window.removeEventListener('chiptime:import-complete', handleImportComplete);
  }, [clientsHook, vehiclesHook, tasksHook, settingsHook, scheduleHook]);

  // Manual Reload: pull cloud snapshot into local state. Warns if dirty.
  const handleReloadFromCloud = async () => {
    if (isDirty) {
      const ok = window.confirm(
        `You have ${dirtyCount} unsaved change${dirtyCount === 1 ? '' : 's'}. Reload will DISCARD them. Continue?`
      );
      if (!ok) return;
    }
    // The dirty-tracking effect re-baselines when lastSyncAt changes. If the
    // cloud is unchanged since the last pull, the old baseline already matches.
    if (await refresh()) setInboxRefreshFailed(false);
    setLastLoadedAt(new Date());
    toast({ title: 'Reloaded from Cloud' });
  };

  // Manual Save: push current desktop state to cloud as a full snapshot.
  const handleSaveToCloud = async () => {
    setSaving(true);
    try {
      // Clients whose portal shows changed data (their own record, cars or jobs;
      // a settings change can move every client's rates), worked out before
      // the baseline is reset.
      const portalClients = (() => {
        const withPortal = clients.filter(c => c.portalId);
        try {
          const base = JSON.parse(baselineRef.current || '');
          if (stable(settings) !== stable(base.s)) return withPortal;
          // Client ids touched by an added, edited or deleted item (before and after, in case it moved client).
          const changedClientIds = new Set<string>();
          const collect = (now: any[], before: any[], clientOf: (x: any) => string) => {
            const beforeById = new Map<string, any>((before || []).map((x: any) => [x.id, x]));
            for (const x of now || []) {
              const was = beforeById.get(x.id);
              if (!was || stable(was) !== stable(x)) {
                changedClientIds.add(clientOf(x));
                if (was) changedClientIds.add(clientOf(was));
              }
              beforeById.delete(x.id);
            }
            beforeById.forEach(x => changedClientIds.add(clientOf(x)));
          };
          collect(withoutPortalFields(), base.c, c => c.id);
          collect(vehicles, base.v, v => v.clientId);
          collect(tasks, base.t, t => t.clientId);
          return withPortal.filter(c => changedClientIds.has(c.id));
        } catch { return withPortal; }
      })();
      await pushNow({ clients, vehicles, tasks, settings, schedule });
      setLastSavedAt(new Date());
      snapshotBaseline();
      // Keep each changed client's portal up to date with what was just saved.
      portalClients.forEach(client => {
        syncPortalToCloud(client, vehicles, tasks, settings.defaultHourlyRate, settings.defaultCloningRate, settings.defaultProgrammingRate, settings.defaultAddKeyRate, settings.defaultAllKeysLostRate, settings.paymentLink, settings.paymentLabel, settings.paymentMethods, client.portalLogoUrl || settings.portalLogoUrl, client.portalBgColor || settings.portalBgColor, client.portalBusinessName || settings.portalBusinessName, client.portalBgImageUrl || settings.portalBgImageUrl)
          .catch(err => console.warn('[CloudSync] Portal sync failed:', err));
      });
      toast({ title: 'Saved to Cloud', description: `${dirtyCount || 'All'} change${dirtyCount === 1 ? '' : 's'} pushed.` });
    } catch (err: any) {
      console.error('[Desktop] Save failed:', err);
      toast({ title: 'Save failed', description: err?.message || 'Try again.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };




  const { toast } = useNotifications();

  const handleInboxImported = async () => {
    if (!(await refresh())) {
      setInboxRefreshFailed(true);
      throw new Error('Reports may be saved, but the desktop could not reload them. Press Reload before saving other changes.');
    }
    setInboxRefreshFailed(false);
    const fresh = await appSyncService.pullFromCloud();
    if (!fresh) return;
    const { clients: savedClients, vehicles: savedVehicles, tasks: savedTasks, settings: savedSettings } = fresh.data;
    // The client page holds its own snapshot; update it with the committed reports too.
    for (const client of savedClients.filter(c => c.portalId)) {
      await syncPortalToCloud(client, savedVehicles, savedTasks, savedSettings.defaultHourlyRate,
        savedSettings.defaultCloningRate, savedSettings.defaultProgrammingRate, savedSettings.defaultAddKeyRate,
        savedSettings.defaultAllKeysLostRate, savedSettings.paymentLink, savedSettings.paymentLabel,
        savedSettings.paymentMethods, client.portalLogoUrl || savedSettings.portalLogoUrl,
        client.portalBgColor || savedSettings.portalBgColor, client.portalBusinessName || savedSettings.portalBusinessName,
        client.portalBgImageUrl || savedSettings.portalBgImageUrl);
    }
  };

  // Self-heal: only one timer may run at a time.
  const timerHealedRef = useRef(false);
  useEffect(() => {
    if (timerHealedRef.current || tasks.length === 0) return;
    const { updates, pausedTasks } = buildSingleRunnerHealUpdates(tasks);
    if (updates.length === 0) return;
    timerHealedRef.current = true;
    batchUpdateTasks(updates);
    toast({
      title: 'Extra timers paused',
      description: `${pausedTasks.length} timer${pausedTasks.length > 1 ? 's were' : ' was'} running at the same time — time was saved and paused.`,
    });
  }, [tasks, batchUpdateTasks, toast]);

  // Scheduled job start — pause any running timers before the new task starts.
  const handleStartScheduledTask = (newTask: Task) => {
    const { updates } = buildPauseUpdatesForRunningTasks(tasks);
    if (updates.length > 0) batchUpdateTasks(updates);
    addTask(newTask);
  };



  const [desktopView, setDesktopView] = useState<'tree' | 'settings' | 'reports' | 'invoices' | 'clients' | 'addClient' | 'addVehicle' | 'schedule'>('tree');
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<FilterType>('all');
  const [expandedClients, setExpandedClients] = useState<Set<string>>(new Set());
  const [expandedVehicles, setExpandedVehicles] = useState<Set<string>>(new Set());
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  // On phones the list and the client page share one scroll area: start each at the top.
  const treeScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    treeScrollRef.current?.scrollTo({ top: 0 });
  }, [selectedClientId]);

  // Dialog state
  const [showAddClient, setShowAddClient] = useState(false);
  const [showAddVehicle, setShowAddVehicle] = useState(false);
  const [addVehicleClientId, setAddVehicleClientId] = useState<string | null>(null);
  const [editingClientId, setEditingClientId] = useState<string | null>(null);
  const [editFormData, setEditFormData] = useState<Partial<Client>>({});
  const [editingVehicleId, setEditingVehicleId] = useState<string | null>(null);
  const [vehicleEditData, setVehicleEditData] = useState<{ vin: string; make: string; model: string; year: string; color: string; prepaidAmount: string; discountType: 'fixed' | 'percent'; discountValue: string }>({ vin: '', make: '', model: '', year: '', color: '', prepaidAmount: '', discountType: 'fixed', discountValue: '' });
  const [depositDialog, setDepositDialog] = useState<{ type: 'client' | 'vehicle'; id: string; name: string } | null>(null);
  const [importingClientId, setImportingClientId] = useState<string | null>(null);
  // Delete confirmation dialogs
  const [deleteVehicleDialog, setDeleteVehicleDialog] = useState<{ open: boolean; vehicleId: string | null }>({ open: false, vehicleId: null });
  const [deleteTaskDialog, setDeleteTaskDialog] = useState<{ open: boolean; taskId: string | null }>({ open: false, taskId: null });
  const [showCompleteWork, setShowCompleteWork] = useState(false);
  const [stoppingTaskId, setStoppingTaskId] = useState<string | null>(null);

  const handleStopTimer = (taskId: string) => {
    const activeTask = tasks.find(t => t.id === taskId);
    if (!activeTask) return;
    setStoppingTaskId(taskId);

    if (activeTask.status === 'in-progress' && activeTask.startTime) {
      const startMs = activeTask.startTime instanceof Date ? activeTask.startTime.getTime() : new Date(activeTask.startTime).getTime();
      const elapsed = Math.floor((Date.now() - startMs) / 1000);
      const finalPeriod: WorkPeriod = {
        id: crypto.randomUUID(),
        startTime: activeTask.startTime instanceof Date ? activeTask.startTime : new Date(activeTask.startTime),
        endTime: new Date(),
        duration: elapsed,
        createdBy: currentUserId || undefined,
      };
      let updatedSessions = [...(activeTask.sessions || [])];
      let activeSessionId = activeTask.activeSessionId;
      if (!activeSessionId) {
        const newSession: WorkSession = {
          id: crypto.randomUUID(),
          createdAt: new Date(),
          periods: [],
          parts: [],
          createdBy: currentUserId || undefined,
        };
        updatedSessions.push(newSession);
        activeSessionId = newSession.id;
      }
      const activeSession = updatedSessions.find(s => s.id === activeSessionId);
      if (activeSession) {
        activeSession.periods = [...(activeSession.periods || []), finalPeriod];
      }
      updateTask(activeTask.id, {
        status: 'paused',
        sessions: updatedSessions,
        totalTime: activeTask.totalTime + elapsed,
        startTime: undefined,
        activeSessionId,
      });
    }
    setShowCompleteWork(true);
  };

  // Start / Resume — same as the mobile card (Index.tsx handleRestartTimer)
  const handleStartTimer = (taskId: string) => {
    const task = tasks.find(t => t.id === taskId);
    if (!task) return;

    // Auto-pause every other running task
    const { updates: pauseUpdates, pausedTasks } = buildPauseUpdatesForRunningTasks(tasks, taskId);
    const taskUpdates: Array<{ id: string; updates: Partial<Task> }> = [...pauseUpdates];

    if (pausedTasks.length > 0) {
      const pausedVehicle = vehicles.find(v => v.id === pausedTasks[0].vehicleId);
      toast({
        title: 'Timer Auto-Paused',
        description: pausedTasks.length > 1
          ? `${pausedTasks.length} timers paused automatically`
          : `${pausedVehicle?.make} ${pausedVehicle?.model} paused automatically`
      });
    }

    let updatedSessions = [...(task.sessions || [])];
    let activeSessionId = task.activeSessionId;
    if (!activeSessionId) {
      const newSession: WorkSession = {
        id: crypto.randomUUID(),
        createdAt: new Date(),
        periods: [],
        parts: [],
        createdBy: currentUserId || undefined,
      };
      updatedSessions.push(newSession);
      activeSessionId = newSession.id;
    }

    taskUpdates.push({
      id: taskId,
      updates: {
        status: 'in-progress',
        startTime: new Date(),
        sessions: updatedSessions,
        activeSessionId,
      }
    });
    batchUpdateTasks(taskUpdates);
    toast({ title: task.status === 'paused' ? 'Timer Resumed' : 'Timer Started' });
  };

  // Pause — same as the mobile card (Index.tsx handlePauseTimer)
  const handlePauseTimer = (taskId: string) => {
    const activeTask = tasks.find(t => t.id === taskId);
    if (!activeTask || activeTask.status !== 'in-progress' || !activeTask.startTime) return;

    const start = activeTask.startTime instanceof Date ? activeTask.startTime : new Date(activeTask.startTime);
    const elapsed = Math.floor((Date.now() - start.getTime()) / 1000);
    const period: WorkPeriod = {
      id: crypto.randomUUID(),
      startTime: start,
      endTime: new Date(),
      duration: elapsed,
      createdBy: currentUserId || undefined,
    };

    let updatedSessions = [...(activeTask.sessions || [])];
    let activeSessionId = activeTask.activeSessionId;
    if (!activeSessionId) {
      const newSession: WorkSession = {
        id: crypto.randomUUID(),
        createdAt: new Date(),
        periods: [],
        parts: [],
        createdBy: currentUserId || undefined,
      };
      updatedSessions.push(newSession);
      activeSessionId = newSession.id;
    }
    updatedSessions = updatedSessions.map(s =>
      s.id === activeSessionId ? { ...s, periods: [...(s.periods || []), period] } : s
    );

    updateTask(activeTask.id, {
      status: 'paused',
      sessions: updatedSessions,
      totalTime: activeTask.totalTime + elapsed,
      startTime: undefined,
      activeSessionId,
    });
    toast({ title: 'Timer Paused' });
  };

  const handleCompleteWork = (description: string, parts: Part[], needsFollowUp: boolean, periodMinHourFlags: boolean[] = [], isCloning: boolean = false, isProgramming: boolean = false, isAddKey: boolean = false, isAllKeysLost: boolean = false, extraCharge: number = 0) => {
    const activeTask = stoppingTaskId ? tasks.find(t => t.id === stoppingTaskId) : tasks.find(t => t.status === 'in-progress' || t.status === 'paused');
    if (!activeTask) return;

    const updatedSessions = [...(activeTask.sessions || [])];
    let targetSession = activeTask.activeSessionId
      ? updatedSessions.find(s => s.id === activeTask.activeSessionId)
      : updatedSessions.find(s => s.periods && s.periods.length > 0);

    if (targetSession) {
      targetSession.description = description;
      targetSession.parts = parts.map(p => p.createdBy ? p : { ...p, createdBy: currentUserId || undefined });
      targetSession.completedAt = new Date();
      targetSession.periods = targetSession.periods.map((p, i) => ({
        ...p,
        chargeMinimumHour: periodMinHourFlags[i] || false,
      }));
      targetSession.chargeMinimumHour = periodMinHourFlags.some(Boolean);
      targetSession.isCloning = isCloning;
      targetSession.isProgramming = isProgramming;
      targetSession.isAddKey = isAddKey;
      targetSession.isAllKeysLost = isAllKeysLost;
      targetSession.extraCharge = extraCharge > 0 ? extraCharge : undefined;
    }

    updateTask(activeTask.id, {
      status: 'completed',
      sessions: updatedSessions,
      startTime: undefined,
      activeSessionId: undefined,
      needsFollowUp,
    });

    setShowCompleteWork(false);
    setStoppingTaskId(null);
    toast({
      title: 'Work Completed',
      description: needsFollowUp ? 'Task completed - more work needed' : 'Work session finished successfully',
    });

    const client = clients.find(c => c.id === activeTask.clientId);
    if (client) {
      const updatedTasks = tasks.map(t =>
        t.id === activeTask.id
          ? { ...t, status: 'completed' as const, sessions: updatedSessions, needsFollowUp, startTime: undefined, activeSessionId: undefined }
          : t
      );
      syncPortalToCloud(client, vehicles, updatedTasks, settings.defaultHourlyRate, settings.defaultCloningRate, settings.defaultProgrammingRate, settings.defaultAddKeyRate, settings.defaultAllKeysLostRate, settings.paymentLink, settings.paymentLabel, settings.paymentMethods, client.portalLogoUrl || settings.portalLogoUrl, client.portalBgColor || settings.portalBgColor, client.portalBusinessName || settings.portalBusinessName, client.portalBgImageUrl || settings.portalBgImageUrl)
        .then(result => {
          if (!client.portalId) {
            updateClient(client.id, { portalId: result.portalId, accessCode: result.accessCode });
          }
        })
        .catch(err => console.warn('[CloudSync] Portal sync failed:', err));
    }
  };
  const [chartClient, setChartClient] = useState<string>('all');
  const [drillMonth, setDrillMonth] = useState<string | null>(null);
  const [drillSortField, setDrillSortField] = useState<'date' | 'cost'>('date');
  const [drillSortDir, setDrillSortDir] = useState<'asc' | 'desc'>('desc');
  const [drillShowCompleted, setDrillShowCompleted] = useState(true);
  const [drillShowBilled, setDrillShowBilled] = useState(true);
  const [drillShowPaid, setDrillShowPaid] = useState(true);
  const [chartShowActive, setChartShowActive] = useState(true);
  const [chartShowCompleted, setChartShowCompleted] = useState(true);
  const [chartShowBilled, setChartShowBilled] = useState(true);
  const [chartShowPaid, setChartShowPaid] = useState(true);
  const [photoSignedUrls, setPhotoSignedUrls] = useState<Record<string, string>>({});

  // Mint short-lived signed URLs for all cloud session photos so they can be
  // displayed from the private bucket. Refresh periodically (signed URLs expire).
  useEffect(() => {
    const paths = new Set<string>();
    for (const t of tasks) {
      for (const s of t.sessions || []) {
        for (const p of s.photos || []) {
          const path = p.cloudPath || photoStorageService.derivePathFromCloudUrl(p.cloudUrl);
          if (path) paths.add(path);
        }
      }
    }
    if (paths.size === 0) {
      setPhotoSignedUrls({});
      return;
    }
    let cancelled = false;
    const refresh = async () => {
      const arr = Array.from(paths);
      const chunks: string[][] = [];
      for (let i = 0; i < arr.length; i += 200) chunks.push(arr.slice(i, i + 200));
      const merged: Record<string, string> = {};
      for (const c of chunks) {
        const map = await photoStorageService.signPhotoUrls(c);
        Object.assign(merged, map);
      }
      if (!cancelled) setPhotoSignedUrls(merged);
    };
    refresh();
    const id = setInterval(refresh, 50 * 60 * 1000);
    return () => { cancelled = true; clearInterval(id); };
  }, [tasks]);

  // --- XLS Import handler ---
  const handleImportXls = async (file: File, clientId: string) => {
    try {
      const sessions = await parseWorkHistoryXls(file);
      if (sessions.length === 0) {
        toast({ title: 'No data found', description: 'The file contained no valid work rows.', variant: 'destructive' });
        return;
      }

      const client = clients.find(c => c.id === clientId);
      const clientName = client?.name || 'Unknown';

      // Vehicle cache for deduplication by tag
      const vehicleCache = new Map<string, Vehicle>();
      const newVehicles: Vehicle[] = [];
      const newTasks: Task[] = [];

      for (const s of sessions) {
        const tag = s.tag || '';
        const vinSlug = tag ? `IMPORT-${tag.toUpperCase().replace(/\s+/g, '-')}` : 'IMPORT-UNKNOWN';

        // Find or create vehicle for this tag
        let vehicle = vehicleCache.get(vinSlug) || vehicles.find(v => v.clientId === clientId && v.vin === vinSlug);
        if (!vehicle) {
          vehicle = {
            id: crypto.randomUUID(),
            clientId,
            vin: vinSlug,
            make: tag || 'Unknown',
            model: '',
          };
          newVehicles.push(vehicle);
        }
        vehicleCache.set(vinSlug, vehicle);

        // One task per row with a single work session
        const workSession: WorkSession = {
          id: crypto.randomUUID(),
          createdAt: s.startTime,
          completedAt: s.endTime,
          description: s.description || undefined,
          periods: s.periods.map(p => ({
            id: crypto.randomUUID(),
            startTime: p.startTime,
            endTime: p.endTime,
            duration: p.duration,
            createdBy: currentUserId || undefined,
          })),
          parts: [],
          createdBy: currentUserId || undefined,
        };

        const task: Task = {
          id: crypto.randomUUID(),
          clientId,
          vehicleId: vehicle.id,
          customerName: clientName,
          carVin: vehicle.vin,
          // Only owners and admins record payments: a worker's import keeps paid rows as completed.
          status: s.paid && mayMarkPaid ? 'paid' : 'completed',
          totalTime: s.relDurationSeconds,
          needsFollowUp: false,
          createdAt: s.date,
          importedSalary: s.relSalary,
          isHistory: true,
          sessions: [workSession],
          createdBy: currentUserId || undefined,
        };

        newTasks.push(task);
      }

      // Batch save all vehicles and tasks at once
      if (newVehicles.length > 0) {
        await vehiclesHook.setVehicles([...vehicles, ...newVehicles]);
      }
      await setTasks([...tasks, ...newTasks]);

      toast({ title: `Imported ${newTasks.length} tasks (${newVehicles.length} new vehicles)`, description: `Added to ${clientName} → History` });
    } catch (err: any) {
      console.error('XLS import failed:', err);
      toast({ title: 'Import failed', description: err.message, variant: 'destructive' });
    } finally {
      setImportingClientId(null);
    }
  };

  // Expand all clients by default
  useEffect(() => {
    setExpandedClients(new Set(clients.map(c => c.id)));
  }, [clients.length]);

  // --- Client inline edit ---
  const startEditClient = (client: Client) => {
    setEditingClientId(client.id);
    setEditFormData({ name: client.name, email: client.email, phone: client.phone, hourlyRate: client.hourlyRate, cloningRate: client.cloningRate, programmingRate: client.programmingRate, addKeyRate: client.addKeyRate, allKeysLostRate: client.allKeysLostRate, prepaidAmount: client.prepaidAmount });
  };
  const saveEditClient = () => {
    if (!editingClientId || !editFormData.name?.trim()) return;
    updateClient(editingClientId, editFormData);
    setEditingClientId(null);
    toast({ title: 'Client Updated' });
  };
  const cancelEditClient = () => setEditingClientId(null);

  // --- Add vehicle for specific client ---
  const openAddVehicleForClient = (clientId: string) => {
    setAddVehicleClientId(clientId);
    setDesktopView('addVehicle');
  };

  // --- Bill PDF generation (delegates to shared renderer) ---
  const generateBillPdf = async (task: Task, client: Client, vehicle: Vehicle) => {
    const doc = await renderBillPdf({ task, client, vehicle, settings, deposit: depositForTask(task, vehicles, tasks, client, getTaskCost), discount: computeTaskTotalAllocated(task, vehicle, tasks.filter(t => t.vehicleId === task.vehicleId), client, settings).discount });

    const fileName = `invoice-${stripDiacritics(client.name)}-${vehicle.vin}.pdf`;
    const bill = await billWithDiagnostic(doc, task);
    downloadBlob(bill.blob, fileName);
    if (bill.error) {
      alwaysToast({
        title: 'Bill saved WITHOUT the diagnostic report',
        description: `${bill.error}. Press Bill again to retry.`,
        variant: 'destructive',
      });
    } else {
      toast({ title: 'Bill PDF Generated', description: bill.attached ? 'Includes diagnostic report' : undefined });
    }
  };


  // --- Upload diagnostic PDF for a task ---
  const handleUploadDiagnosticPdf = async (taskId: string) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.pdf';
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        toast({ title: 'Uploading...', description: 'Uploading diagnostic PDF' });
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => {
            const result = reader.result as string;
            resolve(result.split(',')[1]);
          };
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });

        const { data, error } = await supabase.functions.invoke('upload-diagnostic', {
          body: { base64, taskId, fileName: file.name },
        });

        if (error) throw error;
        updateTask(taskId, { diagnosticPdfUrl: data.url, diagnosticPdfPath: data.path });
        toast({ title: 'Uploaded', description: 'Diagnostic PDF attached to this task' });
      } catch (err) {
        console.error('Upload diagnostic error:', err);
        toast({ title: 'Upload Failed', description: 'Could not upload diagnostic PDF', variant: 'destructive' });
      }
    };
    input.click();
  };

  const handleGenerateBillAndMarkBilled = async (task: Task) => {
    const client = clients.find(c => c.id === task.clientId);
    const vehicle = vehicles.find(v => v.id === task.vehicleId);
    if (client && vehicle) {
      await generateBillPdf(task, client, vehicle);
      handleMarkBilled(task.id);
    }
  };

  const handlePreviewBill = (task: Task) => {
    const client = clients.find(c => c.id === task.clientId);
    const vehicle = vehicles.find(v => v.id === task.vehicleId);
    if (client && vehicle) generateBillPdf(task, client, vehicle);
  };

  const handleAddVehicleSave = (vehicleData: Omit<Vehicle, 'id'>, clientName?: string, phoneContact?: PhoneContact) => {
    let finalClientId = vehicleData.clientId;
    if (finalClientId === 'pending' && clientName) {
      const newClient: Omit<Client, 'id' | 'createdAt'> = {
        name: clientName,
        email: phoneContact?.emails?.[0] as string | undefined,
        phone: phoneContact?.phoneNumbers?.[0]?.number,
      };
      const id = crypto.randomUUID();
      addClient({ ...newClient, id, createdAt: new Date() } as any);
      finalClientId = id;
    }
    const vid = crypto.randomUUID();
    addVehicle({ ...vehicleData, id: vid, clientId: finalClientId } as any);
    const newClient = clients.find(c => c.id === finalClientId) || { name: clientName || 'Unknown' };
    addTask({
      id: crypto.randomUUID(),
      clientId: finalClientId,
      vehicleId: vid,
      customerName: newClient.name || clientName || '',
      carVin: vehicleData.vin,
      status: 'pending',
      totalTime: 0,
      needsFollowUp: false,
      sessions: [],
      createdAt: new Date(),
      createdBy: currentUserId || undefined,
    } as any);
    toast({ title: 'Vehicle & Task Created' });
  };

  // --- Handlers ---
  const handleMarkBilled = (taskId: string) => {
    const task = tasks.find(t => t.id === taskId);
    const client = task ? clients.find(c => c.id === task.clientId) : null;
    // Phase 2: pure status flip — totals are always live (or importedSalary).
    // Lock the price now: later rate / discount changes never change a Billed or Paid job.
    const billingLock = task ? makeBillingLock(task, vehicles, tasks, client || null, settings) : undefined;
    updateTask(taskId, { status: 'billed', billingLock });
    // No cloud push here — Save button does that explicitly.
    toast({ title: 'Task Marked as Billed' });
    if (client) {
      const updatedTasks = tasks.map(t => t.id === taskId ? { ...t, status: 'billed' as const, billingLock } : t);
      syncPortalToCloud(client, vehicles, updatedTasks, settings.defaultHourlyRate, settings.defaultCloningRate, settings.defaultProgrammingRate, settings.defaultAddKeyRate, settings.defaultAllKeysLostRate, settings.paymentLink, settings.paymentLabel, settings.paymentMethods, client.portalLogoUrl || settings.portalLogoUrl, client.portalBgColor || settings.portalBgColor, client.portalBusinessName || settings.portalBusinessName, client.portalBgImageUrl || settings.portalBgImageUrl)
        .then(result => { if (!client.portalId) updateClient(client.id, { portalId: result.portalId, accessCode: result.accessCode }); })
        .catch(err => console.warn('[CloudSync] Portal sync failed:', err));
    }
  };

  const handleMarkPaid = (taskId: string) => {
    if (!mayMarkPaid) {
      toast({ title: 'Only an owner or admin can mark a job as paid', variant: 'destructive' });
      return;
    }
    const task = tasks.find(t => t.id === taskId);
    const client = task ? clients.find(c => c.id === task.clientId) || null : null;
    const clientTasks = task ? tasks.filter(t => t.clientId === task.clientId) : [];
    const depositApplied = task
      ? applyDepositOnPaid(task, vehicles, clientTasks, client, settings)
      : undefined;
    const paidAt = depositApplied?.at || new Date();
    // Keep the lock taken at Billed; lock now if it was never billed.
    const billingLock = task ? (task.billingLock || makeBillingLock(task, vehicles, tasks, client, settings)) : undefined;
    updateTask(taskId, { status: 'paid', paidAt, depositApplied, billingLock });
    // No cloud push here — Save button does that explicitly.
    toast({ title: 'Payment Recorded' });
    if (client) {
      const updatedTasks = tasks.map(t => t.id === taskId ? { ...t, status: 'paid' as const, billingLock } : t);
      syncPortalToCloud(client, vehicles, updatedTasks, settings.defaultHourlyRate, settings.defaultCloningRate, settings.defaultProgrammingRate, settings.defaultAddKeyRate, settings.defaultAllKeysLostRate, settings.paymentLink, settings.paymentLabel, settings.paymentMethods, client.portalLogoUrl || settings.portalLogoUrl, client.portalBgColor || settings.portalBgColor, client.portalBusinessName || settings.portalBusinessName, client.portalBgImageUrl || settings.portalBgImageUrl)
        .then(result => { if (!client.portalId) updateClient(client.id, { portalId: result.portalId, accessCode: result.accessCode }); })
        .catch(err => console.warn('[CloudSync] Portal sync failed:', err));
    }
  };


  const handleDelete = async (taskId: string) => {
    await photoStorageService.deleteAllPhotosForTask(taskId);
    await deleteTask(taskId);
    toast({ title: 'Task Deleted' });
  };

  const handleDeleteClient = (id: string) => {
    const clientTasks = tasks.filter(t => t.clientId === id);
    if (clientTasks.some(t => ['pending', 'in-progress', 'paused'].includes(t.status))) {
      toast({ title: 'Cannot Delete Client', description: 'Client has active tasks.', variant: 'destructive' });
      return;
    }
    vehicles.filter(v => v.clientId === id).forEach(v => deleteVehicle(v.id));
    clientTasks.forEach(t => deleteTask(t.id));
    deleteClient(id);
    toast({ title: 'Client Deleted' });
  };

  const handleDeleteVehicle = (id: string) => {
    const vehicleTasks = tasks.filter(t => t.vehicleId === id);
    if (vehicleTasks.some(t => ['pending', 'in-progress', 'paused'].includes(t.status))) {
      toast({ title: 'Cannot Delete Vehicle', description: 'Vehicle has active tasks.', variant: 'destructive' });
      return;
    }
    vehicleTasks.forEach(t => deleteTask(t.id));
    deleteVehicle(id);
    toast({ title: 'Vehicle Deleted' });
  };

  const handleMoveVehicle = (vehicleId: string, newClientId: string) => {
    const newClient = clients.find(c => c.id === newClientId);
    if (!newClient) return;
    updateVehicle(vehicleId, { clientId: newClientId });
    tasks.filter(t => t.vehicleId === vehicleId).forEach(t => {
      updateTask(t.id, { clientId: newClientId, customerName: newClient.name });
    });
    toast({ title: 'Vehicle Moved' });
  };

  // --- Helpers — single source of truth: src/lib/billing.ts ---
  // Per-task chip total: pooled vehicle discount, allocated per task.
  // Deposit set against the open work shown on a tab: Billed first, the rest to Completed.
  const depositForTab = (client: Client, tab: FilterType) => {
    if (tab !== 'all' && tab !== 'billed' && tab !== 'completed') return 0;
    const sumCost = (list: Task[]) => list.reduce((s, t) => s + getTaskCost(t), 0);
    const split = splitDepositLeft(
      vehicles.filter(v => v.clientId === client.id).map(v => {
        const vTasks = tasks.filter(t => t.vehicleId === v.id);
        return {
          left: remainingVehicleDeposit(v, tasks),
          billed: sumCost(vTasks.filter(t => t.status === 'billed')),
          completed: sumCost(vTasks.filter(isCompletedMoney)),
        };
      }),
      remainingClientDeposit(client, tasks)
    );
    return tab === 'billed' ? split.forBilled : tab === 'completed' ? split.forCompleted : split.forBilled + split.forCompleted;
  };

  // Label for a job in the Deposits dialog: the car it was for.
  const depositDrawLabel = (task: Task) => {
    const v = vehicles.find(x => x.id === task.vehicleId);
    return v ? ([v.year, v.make, v.model].filter(Boolean).join(' ') || v.vin || 'Job') : (task.carVin || 'Job');
  };

  const getTaskCost = (task: Task) => {
    const client = clients.find(c => c.id === task.clientId) || null;
    return computeTaskCost(task, vehicles, tasks, client, settings);
  };

  // Pre-discount cost (for headline display alongside Discount/Deposit chips).
  const getTaskCostGross = (task: Task) => {
    const client = clients.find(c => c.id === task.clientId) || null;
    return computeTaskTotal(task, client, settings).total;
  };

  // Per-vehicle discount applied ONCE to the sum of un-billed task labor.
  const getVehicleDiscount = (vehicle: Vehicle | undefined, vehicleTasks: Task[]) => {
    if (!vehicle?.discountType || !vehicle.discountValue || vehicleTasks.length === 0) return 0;
    const client = clients.find(c => c.id === vehicleTasks[0].clientId) || null;
    return computeVehicleTotal(vehicle, vehicleTasks, client, settings).discount;
  };

  // --- Money Over Time chart data ---
  const monthlyRevenueData = useMemo(() => {
    const filtered = chartClient === 'all' ? tasks : tasks.filter(t => t.clientId === chartClient);
    const statusFiltered = filtered.filter(t => {
      // When a specific filter is selected from left panel, use it directly
      if (filter !== 'all') {
        if (filter === 'history') return !!t.isHistory;
        if (filter === 'active') return ['in-progress', 'paused', 'pending'].includes(t.status);
        return t.status === filter;
      }
      // When 'all' is selected, use the toggle buttons
      if (['in-progress', 'paused', 'pending'].includes(t.status) && !chartShowActive) return false;
      if (t.status === 'completed' && !chartShowCompleted) return false;
      if (t.status === 'billed' && !chartShowBilled) return false;
      if (t.status === 'paid' && !chartShowPaid) return false;
      return true;
    });
    const monthMap: Record<string, number> = {};
    statusFiltered.forEach(t => {
      const d = new Date(t.createdAt);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      monthMap[key] = (monthMap[key] || 0) + getTaskCost(t);
    });
    return Object.entries(monthMap)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, revenue]) => ({ month, revenue: Math.round(revenue * 100) / 100 }));
  }, [tasks, chartClient, clients, settings, chartShowActive, chartShowCompleted, chartShowBilled, chartShowPaid, filter]);

  const monthlyRevenueTotal = useMemo(
    () => monthlyRevenueData.reduce((sum, d) => sum + d.revenue, 0),
    [monthlyRevenueData]
  );

  // --- Drill-down data for Money Over Time chart ---
  const drillDownData = useMemo(() => {
    if (!drillMonth) return [];
    const filtered = chartClient === 'all' ? tasks : tasks.filter(t => t.clientId === chartClient);
    const monthTasks = filtered.filter(t => {
      const d = new Date(t.createdAt);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      return key === drillMonth;
    });
    const statusFiltered = monthTasks.filter(t => {
      if (t.status === 'completed' && !drillShowCompleted) return false;
      if (t.status === 'billed' && !drillShowBilled) return false;
      if (t.status === 'paid' && !drillShowPaid) return false;
      return true;
    });
    return statusFiltered.map(t => ({
      id: t.id,
      vehicle: vehicles.find(v => v.id === t.vehicleId),
      description: t.sessions?.find(s => s.description)?.description || '—',
      date: new Date(t.createdAt).toLocaleDateString(),
      rawDate: new Date(t.createdAt).getTime(),
      timeWorked: formatDuration((t.sessions || []).reduce((s, ss) => s + (ss.periods || []).reduce((p, pp) => p + (pp.duration || 0), 0), 0)),
      client: clients.find(c => c.id === t.clientId)?.name || 'Unknown',
      cost: getTaskCost(t),
      status: t.status,
    })).sort((a, b) => {
      const factor = drillSortDir === 'asc' ? 1 : -1;
      return drillSortField === 'date'
        ? (a.rawDate - b.rawDate) * factor
        : (a.cost - b.cost) * factor;
    });
  }, [drillMonth, tasks, vehicles, clients, chartClient, settings, drillSortField, drillSortDir, drillShowCompleted, drillShowBilled, drillShowPaid]);

  const getSessionDuration = (session: WorkSession) =>
    (session.periods || []).reduce((sum, p) => sum + (p.duration || 0), 0);

  // --- Client/Vehicle financials for PDF — routed through canonical engine ---
  const getClientFinancials = (clientId: string) =>
    sharedGetClientFinancials(clientId, clients, tasks, settings);
  const getVehicleFinancials = (vehicleId: string, clientId: string) =>
    sharedGetVehicleFinancials(vehicleId, clientId, clients, tasks, settings);

  const getVehicleStats = (vehicleId: string) => {
    const vehicleTasks = tasks.filter(t => t.vehicleId === vehicleId);
    return {
      active: vehicleTasks.filter(t => ['pending', 'in-progress', 'paused'].includes(t.status)).length,
      total: vehicleTasks.length,
    };
  };


  const generateClientPDF = (clientId: string) => {
    const client = clients.find(c => c.id === clientId);
    if (!client) { toast({ title: 'Error', description: 'Client not found', variant: 'destructive' }); return; }
    const clientVehicles = vehicles.filter(v => v.clientId === clientId);
    const financials = getClientFinancials(clientId);
    toast({ title: 'Generating PDF', description: 'Creating client report...' });
    const doc = new jsPDF();
    doc.setFontSize(20); doc.setFont('helvetica', 'bold');
    doc.text('Client Report', 105, 20, { align: 'center' });
    doc.setFontSize(10); doc.setFont('helvetica', 'normal');
    doc.text(`Generated: ${new Date().toLocaleDateString('en-US')}`, 105, 28, { align: 'center' });
    let yPos = 45;
    doc.setFontSize(14); doc.setFont('helvetica', 'bold');
    doc.text('Client Information', 20, yPos); yPos += 8;
    doc.setFontSize(10); doc.setFont('helvetica', 'normal');
    doc.text(`Name: ${client.name}`, 25, yPos); yPos += 6;
    if (client.email) { doc.text(`Email: ${client.email}`, 25, yPos); yPos += 6; }
    if (client.phone) { doc.text(`Phone: ${client.phone}`, 25, yPos); yPos += 6; }
    doc.text(`Hourly Rate: ${formatCurrency(client.hourlyRate || 0)}/hr`, 25, yPos); yPos += 12;
    doc.setFontSize(14); doc.setFont('helvetica', 'bold');
    doc.text('Summary', 20, yPos); yPos += 8;
    doc.setFontSize(10); doc.setFont('helvetica', 'normal');
    doc.text(`Total Tasks: ${financials.totalTasks} (${financials.activeTasks} active, ${financials.completedTasks} completed)`, 25, yPos); yPos += 6;
    doc.text(`Total Vehicles: ${clientVehicles.length}`, 25, yPos); yPos += 6;
    doc.text(`Total Labor Time: ${formatDuration(financials.totalTime)}`, 25, yPos); yPos += 6;
    const baseLab = financials.totalLaborCost
      - (financials.totalCloning || 0)
      - (financials.totalProgramming || 0)
      - (financials.totalAddKey || 0)
      - (financials.totalAllKeysLost || 0);
    doc.text(`Labor Cost: ${formatCurrency(baseLab)}`, 25, yPos); yPos += 6;
    if (financials.totalCloning > 0) { doc.text(`Cloning: ${formatCurrency(financials.totalCloning)}`, 25, yPos); yPos += 6; }
    if (financials.totalProgramming > 0) { doc.text(`Programming: ${formatCurrency(financials.totalProgramming)}`, 25, yPos); yPos += 6; }
    if (financials.totalAddKey > 0) { doc.text(`Add Key: ${formatCurrency(financials.totalAddKey)}`, 25, yPos); yPos += 6; }
    if (financials.totalAllKeysLost > 0) { doc.text(`All Keys Lost: ${formatCurrency(financials.totalAllKeysLost)}`, 25, yPos); yPos += 6; }
    doc.text(`Total Parts Cost: ${formatCurrency(financials.totalPartsCost)}`, 25, yPos); yPos += 6;
    doc.setFont('helvetica', 'bold');
    doc.text(`Grand Total: ${formatCurrency(financials.totalCost)}`, 25, yPos); yPos += 6;
    // Unpaid work and deposit: the deposit pays Billed first, the rest goes to Completed.
    const open = computeOpenBalance(client, vehicles, tasks, getTaskCost);
    if (open.billed + open.completed + open.inProgress > 0 || open.deposit > 0) {
      yPos += 4;
      doc.setFont('helvetica', 'normal');
      if (open.billed > 0) { doc.text(`Billed (not paid): ${formatCurrency(open.billed)}`, 25, yPos); yPos += 6; }
      if (open.completed > 0) { doc.text(`Completed (not billed): ${formatCurrency(open.completed)}`, 25, yPos); yPos += 6; }
      if (open.inProgress > 0) { doc.text(`In progress: ${formatCurrency(open.inProgress)}`, 25, yPos); yPos += 6; }
      if (open.deposit > 0) {
        doc.setTextColor(200, 0, 0);
        doc.text(`Deposit: -${formatCurrency(open.deposit)}`, 25, yPos); yPos += 6;
        doc.setTextColor(0, 0, 0);
      }
      doc.setFont('helvetica', 'bold');
      doc.text(`Balance Due: ${formatCurrency(open.balanceDue)}`, 25, yPos);
    }
    doc.setFont('helvetica', 'normal'); yPos += 12;
    if (clientVehicles.length > 0) {
      doc.setFontSize(14); doc.setFont('helvetica', 'bold');
      doc.text('Vehicles', 20, yPos); yPos += 8;
      clientVehicles.forEach((vehicle, index) => {
        if (yPos > 250) { doc.addPage(); yPos = 20; }
        const vehicleName = `${vehicle.year || ''} ${vehicle.make || ''} ${vehicle.model || ''}`.trim() || 'Unknown Vehicle';
        const vStats = getVehicleStats(vehicle.id);
        const vFin = getVehicleFinancials(vehicle.id, clientId);
        doc.setFontSize(11); doc.setFont('helvetica', 'bold');
        doc.text(`${index + 1}. ${vehicleName}`, 25, yPos); yPos += 6;
        doc.setFontSize(9); doc.setFont('helvetica', 'normal');
        doc.text(`VIN: ${vehicle.vin}`, 30, yPos); yPos += 5;
        if (vehicle.color) { doc.text(`Color: ${vehicle.color}`, 30, yPos); yPos += 5; }
        doc.text(`Tasks: ${vStats.total} (${vStats.active} active)`, 30, yPos); yPos += 5;
        doc.text(`Total Time: ${formatDuration(vFin.totalTime)}`, 30, yPos); yPos += 5;
        const vBaseLab = vFin.totalLaborCost
          - (vFin.totalCloning || 0)
          - (vFin.totalProgramming || 0)
          - (vFin.totalAddKey || 0)
          - (vFin.totalAllKeysLost || 0);
        doc.text(`Labor Cost: ${formatCurrency(vBaseLab)}`, 30, yPos); yPos += 5;
        if (vFin.totalCloning > 0) { doc.text(`Cloning: ${formatCurrency(vFin.totalCloning)}`, 30, yPos); yPos += 5; }
        if (vFin.totalProgramming > 0) { doc.text(`Programming: ${formatCurrency(vFin.totalProgramming)}`, 30, yPos); yPos += 5; }
        if (vFin.totalAddKey > 0) { doc.text(`Add Key: ${formatCurrency(vFin.totalAddKey)}`, 30, yPos); yPos += 5; }
        if (vFin.totalAllKeysLost > 0) { doc.text(`All Keys Lost: ${formatCurrency(vFin.totalAllKeysLost)}`, 30, yPos); yPos += 5; }
        doc.text(`Parts Cost: ${formatCurrency(vFin.totalPartsCost)}`, 30, yPos); yPos += 5;
        doc.setFont('helvetica', 'bold');
        doc.text(`Total: ${formatCurrency(vFin.totalCost)}`, 30, yPos);
        doc.setFont('helvetica', 'normal'); yPos += 5;
        // This car's own deposit share (Billed first, rest to Completed) against its unpaid work.
        const carOpen = open.perCar[vehicle.id];
        if (carOpen && carOpen.deposit > 0) {
          doc.text(`Not paid yet: ${formatCurrency(carOpen.open)}`, 30, yPos); yPos += 5;
          doc.setTextColor(200, 0, 0);
          doc.text(`Deposit: -${formatCurrency(carOpen.deposit)}`, 30, yPos); yPos += 5;
          doc.setTextColor(0, 0, 0);
          doc.setFont('helvetica', 'bold');
          doc.text(`Balance Due: ${formatCurrency(carOpen.balanceDue)}`, 30, yPos);
          doc.setFont('helvetica', 'normal');
        }
        yPos += 8;
      });
    }
    const sanitizedName = client.name.replace(/[^a-zA-Z0-9]/g, '_');
    const dateStr = new Date().toLocaleDateString('en-US').replace(/\//g, '-');
    doc.save(`Client_Report_${sanitizedName}_${dateStr}.pdf`);
    toast({ title: 'PDF Generated', description: 'Client report downloaded successfully' });
  };

  // --- Filtered tree data ---
  const filteredTree = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return clients.map(client => {
      const clientVehicles = vehicles.filter(v => v.clientId === client.id).map(vehicle => {
        const vehicleTasks = tasks
          .filter(t => t.vehicleId === vehicle.id && taskMatches(t, filter))
          .filter(t => {
            if (!q) return true;
            return client.name.toLowerCase().includes(q) ||
              vehicle.vin?.toLowerCase().includes(q) ||
              vehicle.make?.toLowerCase().includes(q) ||
              vehicle.model?.toLowerCase().includes(q);
          });
        return { vehicle, tasks: vehicleTasks };
      }).filter(v => v.tasks.length > 0);
      return { client, vehicles: clientVehicles, historyTasks: historyMoneyTasks(tasks, client.id, filter) };
    }).filter(c => {
      if (q && !c.client.name.toLowerCase().includes(q) && c.vehicles.length === 0) return false;
      if (c.vehicles.length === 0 && c.historyTasks.length === 0) return false;
      return true;
    });
  }, [clients, vehicles, tasks, filter, searchQuery]);

  // --- Stats ---
  const allFilteredTasks = filteredTree.flatMap(c => c.vehicles.flatMap(v => v.tasks));
  const totalRevenue = [...allFilteredTasks, ...filteredTree.flatMap(c => c.historyTasks)].reduce((sum, t) => sum + getTaskCost(t), 0);
  const countByStatus = {
    all: tasks.filter(t => taskMatches(t, 'all')).length,
    active: tasks.filter(t => taskMatches(t, 'active')).length,
    completed: tasks.filter(t => taskMatches(t, 'completed')).length,
    billed: tasks.filter(t => taskMatches(t, 'billed')).length,
    paid: tasks.filter(t => taskMatches(t, 'paid')).length,
    history: tasks.filter(t => taskMatches(t, 'history')).length,
  };

  // --- Revenue chart data (for paid filter) ---
  const revenueChartData = useMemo(() => {
    const paidTasks = tasks.filter(t => t.status === 'paid');
    const monthMap: Record<string, { revenue: number; cars: number }> = {};
    paidTasks.forEach(t => {
      const date = new Date(t.createdAt);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      if (!monthMap[key]) monthMap[key] = { revenue: 0, cars: 0 };
      monthMap[key].revenue += getTaskCost(t);
      monthMap[key].cars += 1;
    });
    return Object.entries(monthMap)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, data]) => ({ month, ...data }));
  }, [tasks, clients, settings.defaultHourlyRate]);

  const toggleClient = (id: string) => {
    setExpandedClients(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const toggleVehicle = (id: string) => {
    setExpandedVehicles(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  return (
    <div className="h-[100dvh] flex flex-col bg-background">
      {/* Header */}
      <header className="bg-gradient-to-r from-primary via-primary/90 to-primary/80 shadow-lg shrink-0 pt-[env(safe-area-inset-top)]">
        <div className="px-3 py-2 md:px-6 md:py-3 flex flex-col gap-2 md:flex-row md:items-center md:justify-between md:gap-0">
          <div className="flex items-center gap-4">
            <div>
              <h1 className="text-base md:text-xl font-bold text-primary-foreground leading-tight">Chip's Time</h1>
              <p className="hidden md:block text-xs text-primary-foreground/60">Desktop Dashboard</p>
            </div>
            {/* Quick KPI pills */}
            <div className="hidden lg:flex items-center gap-2 ml-2">
              {countByStatus.active > 0 && (
                <span className="flex items-center gap-1.5 bg-blue-500/25 text-blue-100 text-xs font-semibold px-2.5 py-1 rounded-full border border-blue-400/30">
                  <span className="relative flex h-1.5 w-1.5">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-300 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-blue-300"></span>
                  </span>
                  {countByStatus.active} active
                </span>
              )}
              {countByStatus.completed > 0 && (
                <span className="bg-orange-500/25 text-orange-100 text-xs font-semibold px-2.5 py-1 rounded-full border border-orange-400/30">
                  {countByStatus.completed} to bill
                </span>
              )}
              {countByStatus.paid > 0 && (
                <span className="bg-emerald-500/25 text-emerald-100 text-xs font-semibold px-2.5 py-1 rounded-full border border-emerald-400/30">
                  {countByStatus.paid} paid
                </span>
              )}
            </div>
          </div>
            <div className="flex flex-wrap items-center gap-1.5 md:flex-nowrap md:gap-3">
              <div className="relative w-full md:w-80">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-primary-foreground/60" />
                <Input
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Search clients, vehicles, VINs..."
                  className="pl-9 h-9 w-full md:w-80 bg-primary-foreground/15 border-primary-foreground/20 text-primary-foreground placeholder:text-primary-foreground/50 focus-visible:ring-primary-foreground/30"
                />
              </div>
              <Button size="sm" onClick={() => setDesktopView('addClient')}
                className="flex-1 px-2 text-xs md:flex-none md:px-3 md:text-sm bg-primary-foreground/20 hover:bg-primary-foreground/30 text-primary-foreground border border-primary-foreground/30">
                <UserPlus className="h-4 w-4 mr-1" /> Client
              </Button>
              <Button size="sm" onClick={() => { setAddVehicleClientId(null); setDesktopView('addVehicle'); }}
                className="flex-1 px-2 text-xs md:flex-none md:px-3 md:text-sm bg-primary-foreground/20 hover:bg-primary-foreground/30 text-primary-foreground border border-primary-foreground/30">
                <Plus className="h-4 w-4 mr-1" /> Vehicle
              </Button>
            {mayMarkPaid && <Button variant="outline" size="sm" onClick={() => setShowInbox(true)} disabled={syncing || saving || inboxBusy}
              className="flex-1 px-2 text-xs md:flex-none md:px-3 md:text-sm bg-transparent border-primary-foreground/30 text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground">
              <Mail className="h-4 w-4 mr-1" /> Sync inbox
            </Button>}
            <Button variant="outline" size="sm" onClick={handleReloadFromCloud} disabled={syncing || saving || inboxBusy}
              title={isDirty ? `Reload will discard ${dirtyCount} unsaved change${dirtyCount === 1 ? '' : 's'}` : 'Pull latest from Cloud'}
              className="flex-1 px-2 text-xs md:flex-none md:px-3 md:text-sm bg-transparent border-primary-foreground/30 text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground">
              <Download className={`h-4 w-4 mr-1 ${syncing ? 'animate-spin' : ''}`} />
              Reload
            </Button>
            <Button
              size="sm"
              onClick={handleSaveToCloud}
              disabled={saving || syncing || inboxBusy || inboxRefreshFailed || !isDirty}
              title={isDirty ? `Push ${dirtyCount} change${dirtyCount === 1 ? '' : 's'} to Cloud` : 'No unsaved changes'}
              className={
                'flex-1 px-2 text-xs md:flex-none md:px-3 md:text-sm ' + (isDirty
                  ? 'bg-amber-500 hover:bg-amber-600 text-white border border-amber-300 animate-pulse'
                  : 'bg-primary-foreground/15 text-primary-foreground/60 border border-primary-foreground/20 cursor-not-allowed')
              }
            >
              {saving ? (
                <>
                  <Upload className="h-4 w-4 mr-1 animate-pulse" /> Saving…
                </>
              ) : isDirty ? (
                <>
                  <Save className="h-4 w-4 mr-1" /> Save ({dirtyCount})
                </>
              ) : (
                <>
                  <Save className="h-4 w-4 mr-1" /> Saved
                </>
              )}
            </Button>

            <div className="h-0 w-full md:h-6 md:w-px bg-primary-foreground/20 md:mx-1" />
            {[
              { view: 'clients' as const, icon: Users, label: 'Clients' },
              { view: 'schedule' as const, icon: CalendarIcon, label: 'Schedule' },
              { view: 'invoices' as const, icon: Receipt, label: 'Invoices' },
              { view: 'reports' as const, icon: BarChart3, label: 'Reports' },
              { view: 'settings' as const, icon: SettingsIcon, label: 'Settings' },
            ].map(({ view, icon: Icon, label }) => (
              <button
                key={view}
                onClick={() => setDesktopView(desktopView === view ? 'tree' : view)}
                className={`flex flex-1 md:flex-none flex-col items-center gap-0.5 px-1 md:px-3 py-1 rounded-lg transition-all text-primary-foreground ${
                  desktopView === view
                    ? 'bg-white/25 ring-2 ring-white/40'
                    : 'hover:bg-primary-foreground/10 opacity-70 hover:opacity-100'
                }`}
                title={desktopView === view ? `Close ${label}` : `Open ${label}`}
              >
                <Icon className="h-4 w-4" />
                <span className="text-[10px] font-semibold leading-none">{label}</span>
              </button>
            ))}
          </div>
        </div>
      </header>

      <Dialog open={showInbox} onOpenChange={open => { if (!inboxBusy) setShowInbox(open); }}>
        <DialogContent className="left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[min(95vw,48rem)] max-w-3xl max-h-[85dvh] overflow-y-auto rounded-xl content-start" onEscapeKeyDown={event => { if (inboxBusy) event.preventDefault(); }} onPointerDownOutside={event => { if (inboxBusy) event.preventDefault(); }}>
          <DialogHeader><DialogTitle>Sync diagnostic inbox</DialogTitle></DialogHeader>
          {inboxRefreshFailed && <p role="alert" className="text-destructive">Reload the desktop before saving more changes.</p>}
          <GmailDiagnostics allowSync blocked={isDirty || inboxRefreshFailed} onImported={handleInboxImported} onBusyChange={setInboxBusy} />
        </DialogContent>
      </Dialog>


      {/* Main content */}
      {desktopView === 'settings' ? (
        <div className="flex-1 overflow-y-auto">
          <DesktopSettingsView settings={settings} onSave={setSettings} />
        </div>
      ) : desktopView === 'schedule' ? (
        <DesktopScheduleView
          schedule={schedule}
          clients={clients}
          vehicles={vehicles}
          tasks={tasks}
          settings={settings}
          onAdd={addScheduleEntry}
          onUpdate={updateScheduleEntry}
          onDelete={deleteScheduleEntry}
          onStartTask={(task) => { handleStartScheduledTask(task); setDesktopView('tree'); }}
          onAddVehicle={addVehicle}
          onAddClient={addClient}
          onUpdateVehicle={updateVehicle}

        />

      ) : desktopView === 'reports' ? (
        <DesktopReportsView tasks={tasks} clients={clients} vehicles={vehicles} settings={settings} />
      ) : desktopView === 'addClient' ? (
        <AddClientPage
          onSave={(clientData) => { addClient({ ...clientData, id: crypto.randomUUID(), createdAt: new Date() } as any); setDesktopView('tree'); }}
          onCancel={() => setDesktopView('tree')}
          settings={settings}
        />
      ) : desktopView === 'addVehicle' ? (
        <AddVehiclePage
          clients={clients}
          tasks={tasks}
          settings={settings}
          onSave={(vehicleData) => { handleAddVehicleSave(vehicleData); setDesktopView('tree'); }}
          onCancel={() => setDesktopView('tree')}
        />
      ) : desktopView === 'invoices' ? (
        <DesktopInvoiceView settings={settings} />
      ) : desktopView === 'clients' ? (
        <DesktopClientsView
          clients={clients}
          vehicles={vehicles}
          tasks={tasks}
          settings={settings}
          onUpdateClient={updateClient}
          onDeleteClient={deleteClient}
          onUpdateVehicle={updateVehicle}
          onDeleteVehicle={deleteVehicle}
          onMoveVehicle={handleMoveVehicle}
        />
      ) : (
        /* === NEW TWO-PANEL TREE VIEW === */
        <div ref={treeScrollRef} className="flex-1 flex flex-col overflow-y-auto md:flex-row md:overflow-hidden">
          {/* LEFT SIDEBAR — on phones it is the full-width client list, hidden while a client is open */}
          <div className={`${selectedClientId ? 'hidden md:flex' : 'flex'} w-full md:w-[280px] shrink-0 md:border-r bg-card flex-col md:overflow-hidden`}>
            {/* Status filter pills */}
            <div className="p-2 grid grid-cols-3 gap-1.5 md:p-3 md:block md:space-y-1.5 border-b">
              {([
                { key: 'all' as FilterType, label: 'All', color: 'bg-muted text-foreground' },
                { key: 'active' as FilterType, label: 'Active', color: 'bg-blue-500/15 text-blue-700 dark:text-blue-400' },
                { key: 'completed' as FilterType, label: 'Completed', color: 'bg-green-500/15 text-green-700 dark:text-green-400' },
                { key: 'billed' as FilterType, label: 'Billed', color: 'bg-purple-500/15 text-purple-700 dark:text-purple-400' },
                { key: 'paid' as FilterType, label: 'Paid', color: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' },
                { key: 'history' as FilterType, label: 'History', color: 'bg-sky-500/15 text-sky-700 dark:text-sky-400' },
              ]).map(f => (
                <button
                  key={f.key}
                  onClick={() => { setFilter(f.key); setSelectedClientId(null); }}
                  className={`w-full flex items-center justify-between rounded-lg px-2 md:px-3 py-2 text-xs md:text-sm font-medium transition-colors ${
                    filter === f.key
                      ? `${f.color} ring-2 ring-primary/30`
                      : 'hover:bg-muted/50 text-muted-foreground'
                  }`}
                >
                  <span className="capitalize">{f.label}</span>
                  <span className={`text-xs font-bold rounded-full px-2 py-0.5 ${filter === f.key ? 'bg-background/50' : 'bg-muted'}`}>
                    {countByStatus[f.key]}
                  </span>
                </button>
              ))}
            </div>

            {/* Summary stats */}
            <div className="px-3 py-2 border-b text-xs text-muted-foreground flex justify-between">
              <span>{filteredTree.length} clients</span>
              <span>{filteredTree.reduce((s, c) => s + c.vehicles.length, 0)} vehicles</span>
              <span className="font-semibold text-foreground">{formatCurrency(totalRevenue)}</span>
            </div>

            {/* Client list */}
            <div className="p-2 md:p-0 md:flex-1 md:overflow-y-auto">
              {filteredTree.length === 0 && (
                <div className="text-center py-8 text-muted-foreground text-sm">
                  No {filter === "all" ? "open tasks" : `${filter} tasks`} found.
                </div>
              )}
              {filteredTree.map(({ client, vehicles: clientVehicles, historyTasks }) => {
                const moneyTasks = [...clientVehicles.flatMap(v => v.tasks), ...historyTasks];
                const clientRevenue = moneyTasks.reduce((sum, t) => sum + getTaskCost(t), 0);
                const taskCount = clientVehicles.flatMap(v => v.tasks).length;
                const isSelected = selectedClientId === client.id;
                const clientColor = getVehicleColorScheme(client.id);
                const clientDeposits = depositForTab(client, filter);
                const unpaidRevenue = moneyTasks.filter(t => t.status !== 'paid').reduce((sum, t) => sum + getTaskCost(t), 0);
                const isFullyPaid = unpaidRevenue === 0 && clientRevenue > 0;
                // Same rule as the client header: deposit pays Billed first, the rest goes to Completed.
                const balanceDue = (filter === 'all' || filter === 'billed' || filter === 'completed') ? Math.max(0, unpaidRevenue - clientDeposits) : 0;

                return (
                  <button
                    key={client.id}
                    onClick={() => setSelectedClientId(isSelected ? null : client.id)}
                    className={`w-full text-left px-3 py-2.5 rounded-xl border-2 mb-2 transition-all ${clientColor.border} ${clientColor.gradient} ${
                      isSelected ? 'ring-2 ring-primary ring-offset-1' : 'hover:shadow-sm'
                    }`}
                  >
                    <div className="font-bold text-sm truncate">{client.name}</div>
                    {client.companyName && <div className="text-xs text-muted-foreground truncate">{client.companyName}</div>}
                    <div className="flex items-center justify-between mt-1 text-xs text-muted-foreground">
                      <span>{clientVehicles.length} vehicles · {taskCount} tasks</span>
                      {clientRevenue > 0 && (
                        <span className={`font-semibold ${
                          isFullyPaid ? 'text-emerald-600 dark:text-emerald-400' :
                          balanceDue > 0 ? 'text-orange-600 dark:text-orange-400' :
                          filter === 'billed' ? 'text-amber-600 dark:text-amber-400' :
                          filter === 'active' ? 'text-blue-600 dark:text-blue-400' :
                          'text-emerald-600 dark:text-emerald-400'
                        }`}>
                          {isFullyPaid
                            ? formatCurrency(clientRevenue)
                            : (balanceDue > 0 ? `Due: ${formatCurrency(balanceDue)}` : formatCurrency(clientRevenue))}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* RIGHT CONTENT PANEL */}
          <div className="shrink-0 p-3 space-y-4 md:shrink md:flex-1 md:overflow-y-auto md:p-6">
            {!selectedClientId ? (
              /* Overview — no client selected */
              <div>
                <h2 className="hidden md:block text-lg font-bold mb-4 text-muted-foreground">
                  {filter === 'all' ? 'All Clients' : `${filter.charAt(0).toUpperCase() + filter.slice(1)} Tasks`} — Select a client from the left
                </h2>
                <div className="hidden md:grid grid-cols-2 xl:grid-cols-3 gap-3">
                  {filteredTree.map(({ client, vehicles: clientVehicles, historyTasks }) => {
                    const moneyTasks = [...clientVehicles.flatMap(v => v.tasks), ...historyTasks];
                    const clientRevenue = moneyTasks.reduce((sum, t) => sum + getTaskCost(t), 0);
                    const taskCount = clientVehicles.flatMap(v => v.tasks).length;
                    const clientColor = getVehicleColorScheme(client.id);
                    return (
                      <div
                        key={client.id}
                        className={`rounded-xl border-2 p-4 cursor-pointer hover:shadow-md transition-shadow ${clientColor.border} ${clientColor.gradient}`}
                        onClick={() => setSelectedClientId(client.id)}
                      >
                        <div className="font-bold text-base">{client.name}</div>
                        <div className="flex items-center gap-3 mt-2 text-sm text-muted-foreground">
                          <span>{clientVehicles.length} vehicles</span>
                          <span>{taskCount} tasks</span>
                        </div>
                        {clientRevenue > 0 && (() => {
                          const clientDeposits = depositForTab(client, filter);
                          const unpaidRevenue = moneyTasks.filter(t => t.status !== 'paid').reduce((sum, t) => sum + getTaskCost(t), 0);
                          const isFullyPaid = unpaidRevenue === 0;
                          // Same rule as the client header: deposit pays Billed first, the rest goes to Completed.
                          const showDeposit = clientDeposits > 0;
                          const balanceDue = Math.max(0, unpaidRevenue - clientDeposits);
                          return (
                            <div className="mt-2">
                              <div className={`text-lg font-bold ${
                              isFullyPaid ? 'text-emerald-600 dark:text-emerald-400' :
                              filter === 'billed' ? 'text-amber-600 dark:text-amber-400' :
                              filter === 'active' ? 'text-blue-600 dark:text-blue-400' :
                              'text-foreground'
                            }`}>{formatCurrency(clientRevenue)}</div>
                              {showDeposit && (
                                <>
                                  <div className="text-xs font-semibold text-muted-foreground">Deposit: -{formatCurrency(clientDeposits)}</div>
                                  <div className="text-sm font-bold text-orange-600 dark:text-orange-400">To pay: {formatCurrency(balanceDue)}</div>
                                </>
                              )}
                            </div>
                          );
                        })()}
                        {client.phone && <div className="text-xs text-muted-foreground mt-1 flex items-center gap-1"><Phone className="h-3 w-3" />{client.phone}</div>}
                      </div>
                    );
                  })}
                </div>

                {/* Money Over Time Chart in overview */}
                <div className="md:mt-6 rounded-xl border-2 bg-card p-3 md:p-4">
                  <div className="flex items-center justify-between gap-2 flex-wrap mb-4">
                    <h3 className="text-lg font-bold flex items-center gap-2">
                      {drillMonth ? (
                        <>
                          <Button variant="ghost" size="sm" onClick={() => { setDrillMonth(null); setDrillSortField('date'); setDrillSortDir('desc'); setDrillShowCompleted(true); setDrillShowBilled(true); setDrillShowPaid(true); }} className="mr-1 h-7 px-2">
                            ← Back
                          </Button>
                          Details for {drillMonth}
                        </>
                      ) : (
                        <>
                          <TrendingUp className="h-5 w-5" />
                          Money Over Time
                        </>
                      )}
                    </h3>
                    {!drillMonth && (
                      <select
                        value={chartClient}
                        onChange={e => { setChartClient(e.target.value); setDrillMonth(null); }}
                        className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                      >
                        <option value="all">All Clients</option>
                        {clients.map(c => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    )}
                  </div>
                  {drillMonth ? (
                    <div>
                      <div className="flex items-center gap-2 mb-2 flex-wrap">
                        <span className="text-xs text-muted-foreground mr-1">Show:</span>
                        <Button variant={drillShowCompleted ? 'default' : 'outline'} size="sm" className="h-6 px-2 text-xs" onClick={() => setDrillShowCompleted(v => !v)}>Completed</Button>
                        <Button variant={drillShowBilled ? 'default' : 'outline'} size="sm" className="h-6 px-2 text-xs" onClick={() => setDrillShowBilled(v => !v)}>Billed</Button>
                        <Button variant={drillShowPaid ? 'default' : 'outline'} size="sm" className="h-6 px-2 text-xs" onClick={() => setDrillShowPaid(v => !v)}>Paid</Button>
                      </div>
                      <div className="h-[220px] overflow-auto">
                        {drillDownData.length > 0 ? (
                          <table className="w-full text-sm">
                            <thead className="sticky top-0 bg-card">
                              <tr className="border-b">
                                <th className="text-left py-2 px-2 font-medium text-muted-foreground">Vehicle</th>
                                <th className="text-left py-2 px-2 font-medium text-muted-foreground">Description</th>
                                <th className="text-left py-2 px-2 font-medium text-muted-foreground cursor-pointer select-none" onClick={() => { if (drillSortField === 'date') setDrillSortDir(d => d === 'asc' ? 'desc' : 'asc'); else { setDrillSortField('date'); setDrillSortDir('desc'); } }}>
                                  Date {drillSortField === 'date' && (drillSortDir === 'asc' ? <ArrowUp className="inline h-3 w-3" /> : <ArrowDown className="inline h-3 w-3" />)}
                                </th>
                                <th className="text-left py-2 px-2 font-medium text-muted-foreground">Time</th>
                                <th className="text-left py-2 px-2 font-medium text-muted-foreground">Client</th>
                                <th className="text-right py-2 px-2 font-medium text-muted-foreground cursor-pointer select-none" onClick={() => { if (drillSortField === 'cost') setDrillSortDir(d => d === 'asc' ? 'desc' : 'asc'); else { setDrillSortField('cost'); setDrillSortDir('desc'); } }}>
                                  Cost {drillSortField === 'cost' && (drillSortDir === 'asc' ? <ArrowUp className="inline h-3 w-3" /> : <ArrowDown className="inline h-3 w-3" />)}
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {drillDownData.map((row, i) => (
                                <tr key={row.id || i} className="border-b border-border/50">
                                  <td className="py-2 px-2">
                                    {row.vehicle ? `${row.vehicle.year || ''} ${row.vehicle.make || ''} ${row.vehicle.model || ''}`.trim() || row.vehicle.vin : 'Unknown'}
                                  </td>
                                  <td className="py-2 px-2 text-muted-foreground">{row.description}</td>
                                  <td className="py-2 px-2 text-muted-foreground">{row.date}</td>
                                  <td className="py-2 px-2 font-mono text-muted-foreground">{row.timeWorked}</td>
                                  <td className="py-2 px-2">{row.client}</td>
                                  <td className="py-2 px-2 text-right font-medium">{formatCurrency(row.cost)}</td>
                                </tr>
                              ))}
                            </tbody>
                            <tfoot className="sticky bottom-0 bg-card">
                              <tr className="border-t-2">
                                <td colSpan={5} className="py-2 px-2 font-bold">Total</td>
                                <td className="py-2 px-2 text-right font-bold">{formatCurrency(drillDownData.reduce((s, r) => s + r.cost, 0))}</td>
                              </tr>
                            </tfoot>
                          </table>
                        ) : (
                          <p className="text-muted-foreground text-center py-8">No data for this month</p>
                        )}
                      </div>
                    </div>
                  ) : (
                    <>
                      {filter === 'all' ? (
                        <div className="flex items-center gap-2 mb-2 flex-wrap">
                          <span className="text-xs text-muted-foreground mr-1">Show:</span>
                          <Button variant={chartShowActive ? 'default' : 'outline'} size="sm" className="h-6 px-2 text-xs" onClick={() => setChartShowActive(v => !v)}>Active</Button>
                          <Button variant={chartShowCompleted ? 'default' : 'outline'} size="sm" className="h-6 px-2 text-xs" onClick={() => setChartShowCompleted(v => !v)}>Completed</Button>
                          <Button variant={chartShowBilled ? 'default' : 'outline'} size="sm" className="h-6 px-2 text-xs" onClick={() => setChartShowBilled(v => !v)}>Billed</Button>
                          <Button variant={chartShowPaid ? 'default' : 'outline'} size="sm" className="h-6 px-2 text-xs" onClick={() => setChartShowPaid(v => !v)}>Paid</Button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 mb-2">
                          <span className="text-xs text-muted-foreground">Showing:</span>
                          <span className="text-xs font-semibold capitalize px-2 py-0.5 rounded-full bg-primary/10 text-primary">{filter}</span>
                        </div>
                      )}
                      {monthlyRevenueData.length > 0 ? (
                        <div className="h-[250px]">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={monthlyRevenueData}>
                              <CartesianGrid strokeDasharray="3 3" />
                              <XAxis dataKey="month" />
                              <YAxis />
                              <Tooltip formatter={(value: number) => formatCurrency(value)} />
                              <Bar dataKey="revenue" fill="hsl(var(--chart-1, 12 76% 61%))" radius={[4, 4, 0, 0]} className="cursor-pointer" onClick={(data: any) => { setDrillMonth(data.month); setDrillShowCompleted(chartShowCompleted); setDrillShowBilled(chartShowBilled); setDrillShowPaid(chartShowPaid); }} />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      ) : (
                        <p className="text-muted-foreground text-center py-8">No data</p>
                      )}
                      <div className="mt-2 flex justify-end items-baseline gap-2">
                        <span className="text-xs text-muted-foreground">Total shown:</span>
                        <span className="text-lg font-bold">{formatCurrency(monthlyRevenueTotal)}</span>
                      </div>
                    </>
                  )}
                </div>
              </div>
            ) : (
              /* Selected client detail view */
              (() => {
                const clientData = filteredTree.find(c => c.client.id === selectedClientId);
                if (!clientData) {
                  return (
                    <div className="text-center py-20 text-muted-foreground">
                      <p>Client not found in current filter.</p>
                      <Button variant="outline" size="sm" className="mt-2" onClick={() => setSelectedClientId(null)}>Back to Overview</Button>
                    </div>
                  );
                }
                const { client, vehicles: clientVehicles, historyTasks } = clientData;
                const clientColor = getVehicleColorScheme(client.id);
                const rate = client.hourlyRate || settings.defaultHourlyRate;

                return (
                  <div className="space-y-4">
                    <Button variant="outline" className="md:hidden w-full justify-start border-2 font-bold" onClick={() => setSelectedClientId(null)}>
                      <ArrowLeft className="h-4 w-4 mr-2" /> Back to Clients
                    </Button>
                    {/* Client header card */}
                    <div className={`rounded-xl border-2 overflow-hidden ${clientColor.border}`}>
                      <div className={`${clientColor.gradient} px-3 md:px-5 py-4`}>
                        {/* Name + labeled action buttons */}
                        <div className="flex items-start justify-between gap-4 flex-wrap">
                          <div className="min-w-0">
                            <h2 className="text-xl font-bold">{client.name}</h2>
                            {client.companyName && <p className="text-sm text-muted-foreground font-medium">{client.companyName}</p>}
                          </div>
                          <div className="flex items-center gap-2 flex-wrap w-full md:w-auto md:shrink-0">
                            <Button size="sm" variant="outline" className="h-8 gap-1" onClick={() => startEditClient(client)}>
                              <Pencil className="h-3.5 w-3.5" /> Edit
                            </Button>
                            <Button size="sm" variant="outline" className="h-8 gap-1" onClick={() => generateClientPDF(client.id)}>
                              <Printer className="h-3.5 w-3.5" /> PDF
                            </Button>
                            <Button size="sm" variant="outline" className="h-8 gap-1" onClick={async () => {
                              if (client.accessCode) {
                                navigator.clipboard.writeText(client.accessCode);
                                toast({ title: 'PIN Copied!', description: `PIN: ${client.accessCode}` });
                              } else {
                                try {
                                  const result = await syncPortalToCloud(client, vehicles, tasks, settings.defaultHourlyRate, settings.defaultCloningRate, settings.defaultProgrammingRate, settings.defaultAddKeyRate, settings.defaultAllKeysLostRate, settings.paymentLink, settings.paymentLabel, settings.paymentMethods, client.portalLogoUrl || settings.portalLogoUrl, client.portalBgColor || settings.portalBgColor, client.portalBusinessName || settings.portalBusinessName, client.portalBgImageUrl || settings.portalBgImageUrl);
                                  updateClient(client.id, { portalId: result.portalId, accessCode: result.accessCode });
                                  navigator.clipboard.writeText(result.accessCode);
                                  toast({ title: 'PIN Copied!', description: `PIN: ${result.accessCode}` });
                                } catch {
                                  toast({ title: 'Error', description: 'Could not generate PIN', variant: 'destructive' });
                                }
                              }
                            }}>
                              <KeyRound className="h-3.5 w-3.5" />
                              {client.accessCode ? `PIN: ${client.accessCode}` : 'Set PIN'}
                            </Button>
                            <Button size="sm" variant="outline" className="h-8 gap-1" onClick={async () => {
                              // Open synchronously to preserve user-gesture (avoids popup blocker)
                              const win = window.open('about:blank', '_blank');
                              try {
                                const result = await syncPortalToCloud(client, vehicles, tasks, settings.defaultHourlyRate, settings.defaultCloningRate, settings.defaultProgrammingRate, settings.defaultAddKeyRate, settings.defaultAllKeysLostRate, settings.paymentLink, settings.paymentLabel, settings.paymentMethods, client.portalLogoUrl || settings.portalLogoUrl, client.portalBgColor || settings.portalBgColor, client.portalBusinessName || settings.portalBusinessName, client.portalBgImageUrl || settings.portalBgImageUrl);
                                updateClient(client.id, { portalId: result.portalId, accessCode: result.accessCode });
                                await openShopPortal(result.portalId, win);
                              } catch {
                                if (win) win.close();
                                toast({ title: 'Error', description: 'Could not open portal preview', variant: 'destructive' });
                              }
                            }}>
                              <Eye className="h-3.5 w-3.5" /> Portal
                            </Button>
                            <Button size="sm" variant="outline" className="h-8 gap-1" onClick={async () => {
                              try {
                                const result = await syncPortalToCloud(client, vehicles, tasks, settings.defaultHourlyRate, settings.defaultCloningRate, settings.defaultProgrammingRate, settings.defaultAddKeyRate, settings.defaultAllKeysLostRate, settings.paymentLink, settings.paymentLabel, settings.paymentMethods, client.portalLogoUrl || settings.portalLogoUrl, client.portalBgColor || settings.portalBgColor, client.portalBusinessName || settings.portalBusinessName, client.portalBgImageUrl || settings.portalBgImageUrl);
                                updateClient(client.id, { portalId: result.portalId, accessCode: result.accessCode });
                                const url = `${PORTAL_BASE_URL}/client-view?id=${result.portalId}`;
                                await navigator.clipboard.writeText(url);
                                toast({ title: 'Link Copied!', description: `Share this link with PIN: ${result.accessCode}` });
                                return;
                              } catch (err) {
                                console.warn('[Share] Cloud sync failed, falling back:', err);
                              }
                              const code = client.accessCode || generateAccessCode();
                              if (!client.accessCode) updateClient(client.id, { accessCode: code });
                              const summary = calculateClientCosts(client, vehicles, tasks, settings.defaultHourlyRate, settings.defaultCloningRate, settings.defaultProgrammingRate, settings.defaultAddKeyRate, settings.defaultAllKeysLostRate);
                              const encoded = await encodeClientData(summary, code);
                              const url = `${PORTAL_BASE_URL}/client-view#${encoded}`;
                              if (url.length <= 2000) {
                                await navigator.clipboard.writeText(url);
                                toast({ title: 'Link Copied!', description: `Share this link with PIN: ${code}` });
                              } else {
                                const htmlBlob = await generatePortalHtmlFile(summary, code);
                                const a = document.createElement('a');
                                a.href = URL.createObjectURL(htmlBlob);
                                a.download = `${client.name.replace(/[^a-zA-Z0-9]/g, '_')}_portal.html`;
                                a.click();
                                URL.revokeObjectURL(a.href);
                                toast({ title: 'File Downloaded', description: `Send it to your client. PIN: ${code}` });
                              }
                            }}>
                              <Link2 className="h-3.5 w-3.5" /> Share
                            </Button>
                            <Button size="sm" variant="outline" className="h-8 gap-1" onClick={() => { setImportingClientId(client.id); const input = document.getElementById(`xls-import-${client.id}`) as HTMLInputElement; input?.click(); }}>
                              <Upload className="h-3.5 w-3.5" /> Import XLS
                            </Button>
                            <input id={`xls-import-${client.id}`} type="file" accept=".xls,.xlsx" className="hidden" onChange={e => { const file = e.target.files?.[0]; if (file) handleImportXls(file, client.id); e.target.value = ''; }} />
                          </div>
                        </div>

                        {/* Full info row */}
                        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 mt-3 text-sm text-muted-foreground">
                          {client.email && <span className="flex items-center gap-1"><Mail className="h-3.5 w-3.5" />{client.email}</span>}
                          {client.phone && <span className="flex items-center gap-1"><Phone className="h-3.5 w-3.5" />{client.phone}</span>}
                          <span className="flex items-center gap-1"><CreditCard className="h-3.5 w-3.5" />{formatCurrency(rate)}/hr</span>
                          <span className="text-xs">{formatCurrency(client.cloningRate ?? settings.defaultCloningRate ?? 0)}/clone</span>
                          <span className="text-xs">{formatCurrency(client.programmingRate ?? settings.defaultProgrammingRate ?? 0)}/prog</span>
                          <span className="text-xs">{formatCurrency(client.addKeyRate ?? settings.defaultAddKeyRate ?? 0)}/add-key</span>
                          <span className="text-xs">{formatCurrency(client.allKeysLostRate ?? settings.defaultAllKeysLostRate ?? 0)}/AKL</span>
                        </div>
                        {(client.address || client.city || client.state) && (
                          <p className="text-xs text-muted-foreground mt-1">
                            {[client.address, [client.city, client.state, client.zip].filter(Boolean).join(', ')].filter(Boolean).join(', ')}
                          </p>
                        )}
                        {client.notes && <p className="text-xs text-muted-foreground italic mt-1">{client.notes}</p>}

                        {/* Totals: one simple sum per tab. Deposit history lives in the Deposits dialog. */}
                        {(() => {
                          if (filter === 'history') {
                            const listed = clientVehicles.flatMap(v => v.tasks);
                            if (listed.length === 0) return null;
                            const histTotal = listed.reduce((sum, t) => sum + getTaskCost(t), 0);
                            const histPaid = listed.filter(t => t.status === 'paid').reduce((sum, t) => sum + getTaskCost(t), 0);
                            return (
                              <div className="flex items-baseline gap-4 mt-2 text-sm flex-wrap">
                                <span className="text-sky-700 dark:text-sky-400">History <span className="font-bold">{formatCurrency(histTotal)}</span></span>
                                <span className="text-emerald-600 dark:text-emerald-400">Paid <span className="font-bold">{formatCurrency(histPaid)}</span></span>
                                <span className="text-orange-600 dark:text-orange-400">Not paid <span className="font-bold">{formatCurrency(histTotal - histPaid)}</span></span>
                              </div>
                            );
                          }
                          const historyGross = historyTasks.reduce((sum, t) => sum + getTaskCostGross(t), 0);
                          const clientGross = clientVehicles.flatMap(v => v.tasks).reduce((sum, t) => sum + getTaskCostGross(t), 0) + historyGross;
                          const clientDiscount = clientVehicles.reduce((sum, cv) => sum + getVehicleDiscount(cv.vehicle, cv.tasks), 0);
                          const clientRevenue = Math.max(0, clientGross - clientDiscount);
                          // Deposit set against this tab's work: Billed gets it first, whatever remains goes to Completed.
                          const depositLeft = depositForTab(client, filter);
                          const allClientVehicles = vehicles.filter(v => v.clientId === client.id);
                          const hasClientDeposit = (client.prepaidAmount || 0) > 0;
                          const hasCarDeposits = allClientVehicles.some(v => (v.prepaidAmount || 0) > 0);
                          const subtractsDeposit = filter === 'all' || filter === 'billed' || filter === 'completed';
                          const showDeposit = depositLeft > 0;
                          const toPay = Math.max(0, clientRevenue - (showDeposit ? depositLeft : 0));
                          const historyDue = filter === 'billed'
                            ? tasks.filter(t => t.isHistory && t.clientId === client.id && t.status !== 'paid')
                                .reduce((sum, t) => sum + Math.max(0, getTaskCost(t) - depositForTask(t, vehicles, tasks, client, getTaskCost)), 0)
                            : 0;
                          const label = filter === 'all' ? 'Open work'
                            : filter === 'billed' ? 'Billed'
                            : filter === 'completed' ? 'Completed'
                            : filter === 'active' ? 'In progress'
                            : filter === 'paid' ? 'Paid'
                            : 'Total';
                          const labelColor = filter === 'paid' ? 'text-emerald-600 dark:text-emerald-400'
                            : filter === 'billed' ? 'text-amber-600 dark:text-amber-400'
                            : filter === 'active' ? 'text-blue-600 dark:text-blue-400'
                            : 'text-foreground';
                          const openClientDeposits = (e: React.MouseEvent) => { e.stopPropagation(); setDepositDialog({ type: 'client', id: client.id, name: client.name }); };
                          if (clientGross <= 0 && historyDue <= 0) return null;
                          return (
                            <div className="flex items-baseline gap-2 mt-2 text-sm flex-wrap">
                              <span className={labelColor}>{label} <span className="font-bold">{formatCurrency(clientGross)}</span></span>
                              {historyGross > 0 && <span className="text-xs text-muted-foreground">(incl. History {formatCurrency(historyGross)})</span>}
                              {clientDiscount > 0 && (
                                <>
                                  <span className="text-muted-foreground">−</span>
                                  <span className="text-emerald-600 dark:text-emerald-400">Discount <span className="font-bold">{formatCurrency(clientDiscount)}</span></span>
                                </>
                              )}
                              {showDeposit && (
                                <>
                                  <span className="text-muted-foreground">−</span>
                                  <button className="underline underline-offset-2 cursor-pointer hover:text-primary" onClick={openClientDeposits}>
                                    Deposit <span className="font-bold">{formatCurrency(depositLeft)}</span>
                                  </button>
                                </>
                              )}
                              {(showDeposit || clientDiscount > 0) && (
                                <>
                                  <span className="text-muted-foreground">=</span>
                                  {subtractsDeposit
                                    ? <span className="text-orange-600 dark:text-orange-400">To pay <span className="font-bold">{formatCurrency(toPay)}</span></span>
                                    : <span className="font-bold">{formatCurrency(clientRevenue)}</span>}
                                </>
                              )}
                              {!showDeposit && hasClientDeposit && (
                                <button className="ml-2 text-xs text-muted-foreground underline underline-offset-2 cursor-pointer hover:text-primary" onClick={openClientDeposits}>Deposits</button>
                              )}
                              {hasCarDeposits && (
                                <button className="ml-2 text-xs text-muted-foreground underline underline-offset-2 cursor-pointer hover:text-primary" onClick={e => { e.stopPropagation(); setDepositDialog({ type: 'vehicle', id: client.id + '__vehicles', name: client.name + ' — Car Deposits' }); }}>Car deposits</button>
                              )}
                              {!hasClientDeposit && !hasCarDeposits && filter !== 'paid' && (
                                <button className="ml-2 text-xs text-muted-foreground hover:text-primary underline underline-offset-2" onClick={openClientDeposits}>+ Add deposit</button>
                              )}
                              {/* Billed tab: unpaid History on its own line (deposit left after Billed goes to it). */}
                              {filter === 'billed' && historyDue > 0 && (
                                <div className="basis-full flex items-baseline gap-2 mt-1">
                                  <span className="text-sky-700 dark:text-sky-400">History not paid <span className="font-bold">{formatCurrency(historyDue)}</span></span>
                                  <span className="text-muted-foreground">·</span>
                                  <span className="text-red-700 dark:text-red-400">Total due <span className="font-bold">{formatCurrency(toPay + historyDue)}</span></span>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>

                      {/* Inline client edit form */}
                      {editingClientId === client.id && (
                        <div className="px-5 py-3 bg-card/50 border-b flex items-center gap-3 flex-wrap" onClick={e => e.stopPropagation()}>
                          <Input className="w-48 h-8 text-sm" placeholder="Name" value={editFormData.name || ''} onChange={e => setEditFormData(p => ({ ...p, name: e.target.value }))} />
                          <Input className="w-48 h-8 text-sm" placeholder="Email" value={editFormData.email || ''} onChange={e => setEditFormData(p => ({ ...p, email: e.target.value }))} />
                          <Input className="w-40 h-8 text-sm" placeholder="Phone" value={editFormData.phone || ''} onChange={e => setEditFormData(p => ({ ...p, phone: e.target.value }))} />
                          <Input className="w-28 h-8 text-sm" type="number" placeholder="Rate" value={editFormData.hourlyRate ?? ''} onChange={e => setEditFormData(p => ({ ...p, hourlyRate: e.target.value ? parseFloat(e.target.value) : undefined }))} />
                          <Input className="w-28 h-8 text-sm" type="number" placeholder="Deposit" value={editFormData.prepaidAmount ?? ''} onChange={e => setEditFormData(p => ({ ...p, prepaidAmount: e.target.value ? parseFloat(e.target.value) : undefined }))} />
                          <Button size="sm" className="h-8" onClick={saveEditClient}><Save className="h-3.5 w-3.5 mr-1" />Save</Button>
                          <Button size="sm" variant="ghost" className="h-8" onClick={cancelEditClient}><X className="h-3.5 w-3.5" /></Button>
                        </div>
                      )}
                    </div>

                    {/* Vehicles as cards */}
                    {clientVehicles.length === 0 && (
                      <div className="text-sm text-muted-foreground py-8 text-center border rounded-xl bg-muted/20">
                        No vehicles{filter !== 'all' ? ` with ${filter} tasks` : ''}.
                      </div>
                    )}
                    {clientVehicles.map(({ vehicle, tasks: vehicleTasks }) => {
                      const vColor = getVehicleColorScheme(vehicle.id);
                      const isVExpanded = expandedVehicles.has(vehicle.id);
                      const vehicleLabel = [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(' ') || 'Unknown Vehicle';
                      const vehicleGross = vehicleTasks.reduce((sum, t) => sum + getTaskCostGross(t), 0);
                      const vehicleDiscount = getVehicleDiscount(vehicle, vehicleTasks);
                      const vehicleCost = Math.max(0, vehicleGross - vehicleDiscount);
                      const vehicleUnpaidGross = vehicleTasks.filter(t => t.status !== 'paid').reduce((sum, t) => sum + getTaskCostGross(t), 0);
                      const vehicleUnpaidDiscount = getVehicleDiscount(vehicle, vehicleTasks.filter(t => t.status !== 'paid'));
                      const vehicleUnpaid = Math.max(0, vehicleUnpaidGross - vehicleUnpaidDiscount);
                      const deposit = remainingVehicleDeposit(vehicle, tasks);
                      const vehicleFullyPaid = vehicleUnpaid === 0 && vehicleCost > 0;
                      const balanceDue = Math.max(0, vehicleUnpaid - deposit);

                      return (
                        <div key={vehicle.id} className={`rounded-xl border-2 overflow-hidden ${vColor.border}`}>
                          {/* Vehicle header */}
                          <div
                            className={`${vColor.card} px-3 md:px-4 py-3 cursor-pointer flex flex-wrap md:flex-nowrap items-center justify-between gap-2`}
                            onClick={() => toggleVehicle(vehicle.id)}
                          >
                            <div className="flex items-center gap-3 flex-wrap">
                              {isVExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                              <Car className="h-4 w-4" />
                              <span className="font-bold">{vehicleLabel}</span>
                              {vehicle.vin && <span className="text-xs font-mono text-muted-foreground cursor-pointer hover:text-foreground transition-colors" onClick={(e) => { e.stopPropagation(); navigator.clipboard.writeText(vehicle.vin); toast({ title: 'VIN Copied!', description: vehicle.vin }); }} title="Click to copy VIN">VIN: {vehicle.vin}</span>}
                              {vehicle.color && <Badge variant="outline" className="text-xs">{vehicle.color}</Badge>}
                              {vehicleGross > 0 && (
                                <span className={`font-bold text-sm ml-1 ${
                                  vehicleFullyPaid ? 'text-emerald-600 dark:text-emerald-400' :
                                  filter === 'billed' ? 'text-amber-600 dark:text-amber-400' :
                                  filter === 'active' ? 'text-blue-600 dark:text-blue-400' :
                                  'text-emerald-600 dark:text-emerald-400'
                                }`}>{formatCurrency(vehicleGross)}</span>
                              )}
                              {vehicleDiscount > 0 && vehicleGross > 0 && (
                                <span className="font-bold text-sm ml-1 text-emerald-600 dark:text-emerald-400" title={vehicle.discountType === 'percent' ? `${vehicle.discountValue}% off labor` : 'Fixed labor discount'}>
                                  Discount: -{formatCurrency(vehicleDiscount)}
                                </span>
                              )}
                              {deposit > 0 && vehicleGross > 0 && (
                                <span className={`font-bold text-sm ml-1 ${vehicleFullyPaid ? 'text-muted-foreground' : 'text-destructive'}`}>Deposit: -{formatCurrency(deposit)}</span>
                              )}
                              {vehicleGross > 0 && (deposit > 0 || vehicleDiscount > 0) && (
                                vehicleFullyPaid || balanceDue === 0 ? (
                                  <span className="font-bold text-sm text-emerald-600 dark:text-emerald-400 ml-1">Paid</span>
                                ) : (
                                  <span className="font-bold text-sm text-orange-500 ml-1">Balance Due: {formatCurrency(balanceDue)}</span>
                                )
                              )}
                            </div>
                            <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                              <Badge variant="secondary" className="text-xs">{vehicleTasks.length} tasks</Badge>
                              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => {
                                setEditingVehicleId(vehicle.id);
                                setVehicleEditData({ vin: vehicle.vin, make: vehicle.make || '', model: vehicle.model || '', year: vehicle.year?.toString() || '', color: vehicle.color || '', prepaidAmount: vehicle.prepaidAmount?.toString() || '', discountType: vehicle.discountType || 'fixed', discountValue: vehicle.discountValue?.toString() || '' });
                              }} title="Edit Vehicle">
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              {clients.length > 1 && (
                                <select
                                  className="h-7 text-xs border rounded px-1 bg-background"
                                  value=""
                                  onChange={e => { if (e.target.value) handleMoveVehicle(vehicle.id, e.target.value); }}
                                  title="Move to client"
                                >
                                  <option value="">Move…</option>
                                  {clients.filter(c => c.id !== client.id).map(c => (
                                    <option key={c.id} value={c.id}>{c.name}</option>
                                  ))}
                                </select>
                              )}
                              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setDeleteVehicleDialog({ open: true, vehicleId: vehicle.id })} title="Delete Vehicle">
                                <Trash2 className="h-3.5 w-3.5 text-destructive" />
                              </Button>
                            </div>
                          </div>

                          {/* Inline vehicle edit form */}
                          {editingVehicleId === vehicle.id && (
                            <div className="px-4 py-2.5 bg-card/50 border-b flex items-center gap-2 flex-wrap" onClick={e => e.stopPropagation()}>
                              <Input className="w-56 h-8 text-sm font-mono" placeholder="VIN (17 chars)" maxLength={17} value={vehicleEditData.vin} onChange={e => setVehicleEditData(p => ({ ...p, vin: e.target.value.toUpperCase() }))} />
                              <Input className="w-36 h-8 text-sm" placeholder="Make" value={vehicleEditData.make} onChange={e => setVehicleEditData(p => ({ ...p, make: e.target.value }))} />
                              <Input className="w-36 h-8 text-sm" placeholder="Model" value={vehicleEditData.model} onChange={e => setVehicleEditData(p => ({ ...p, model: e.target.value }))} />
                              <Input className="w-20 h-8 text-sm" placeholder="Year" type="number" value={vehicleEditData.year} onChange={e => setVehicleEditData(p => ({ ...p, year: e.target.value }))} />
                              <Input className="w-28 h-8 text-sm" placeholder="Color" value={vehicleEditData.color} onChange={e => setVehicleEditData(p => ({ ...p, color: e.target.value }))} />
                              <Input className="w-28 h-8 text-sm" placeholder="Deposit $" type="number" step="0.01" value={vehicleEditData.prepaidAmount} onChange={e => setVehicleEditData(p => ({ ...p, prepaidAmount: e.target.value }))} />
                              <div className="flex items-center gap-1">
                                <div className="flex rounded-md border-2 border-input overflow-hidden shrink-0 h-8">
                                  <button type="button" onClick={() => setVehicleEditData(p => ({ ...p, discountType: 'fixed' }))} className={`px-2 h-full text-xs font-bold ${vehicleEditData.discountType === 'fixed' ? 'bg-primary text-primary-foreground' : 'bg-background text-foreground'}`}>$</button>
                                  <button type="button" onClick={() => setVehicleEditData(p => ({ ...p, discountType: 'percent' }))} className={`px-2 h-full text-xs font-bold border-l-2 border-input ${vehicleEditData.discountType === 'percent' ? 'bg-primary text-primary-foreground' : 'bg-background text-foreground'}`}>%</button>
                                </div>
                                <Input className="w-24 h-8 text-sm" placeholder="Discount" type="number" step="0.01" min="0" max={vehicleEditData.discountType === 'percent' ? 100 : undefined} value={vehicleEditData.discountValue} onChange={e => setVehicleEditData(p => ({ ...p, discountValue: e.target.value }))} />
                              </div>
                              <Button size="sm" className="h-8" onClick={() => {
                                const trimmedVin = vehicleEditData.vin.trim().toUpperCase();
                                 const originalVin = vehicle.vin.trim().toUpperCase();
                                 const vinChanged = trimmedVin !== originalVin;
                                 if (!trimmedVin) {
                                   toast({ title: 'Invalid VIN', description: 'VIN is required', variant: 'destructive' });
                                   return;
                                 }
                                 if (vinChanged && trimmedVin.length !== 17) {
                                  toast({ title: 'Invalid VIN', description: 'VIN must be 17 characters', variant: 'destructive' });
                                  return;
                                }
                                 const duplicate = vinChanged
                                   ? vehicles.find(v => v.id !== vehicle.id && v.vin.trim().toUpperCase() === trimmedVin)
                                   : undefined;
                                if (duplicate) {
                                  toast({ title: 'Duplicate VIN', description: 'This VIN already exists', variant: 'destructive' });
                                  return;
                                }
                                const updates: Partial<Vehicle> = {
                                  vin: trimmedVin,
                                  make: vehicleEditData.make.trim() || undefined,
                                  model: vehicleEditData.model.trim() || undefined,
                                  year: vehicleEditData.year ? parseInt(vehicleEditData.year) : undefined,
                                  color: vehicleEditData.color.trim() || undefined,
                                  prepaidAmount: vehicleEditData.prepaidAmount ? parseFloat(vehicleEditData.prepaidAmount) : undefined,
                                };
                                const parsedDisc = vehicleEditData.discountValue ? parseFloat(vehicleEditData.discountValue) : 0;
                                const validDisc = !isNaN(parsedDisc) && parsedDisc > 0
                                  ? (vehicleEditData.discountType === 'percent' ? Math.min(100, Math.max(0, parsedDisc)) : Math.max(0, parsedDisc))
                                  : 0;
                                updates.discountType = validDisc > 0 ? vehicleEditData.discountType : undefined;
                                updates.discountValue = validDisc > 0 ? validDisc : undefined;
                                updateVehicle(vehicle.id, updates);
                                 if (vinChanged) {
                                   tasks.filter(t => t.vehicleId === vehicle.id).forEach(t => updateTask(t.id, { carVin: trimmedVin }));
                                }
                                setEditingVehicleId(null);
                                toast({ title: 'Vehicle Updated' });
                              }}><Save className="h-3.5 w-3.5 mr-1" />Save</Button>
                              <Button size="sm" variant="ghost" className="h-8" onClick={() => setEditingVehicleId(null)}><X className="h-3.5 w-3.5" /></Button>
                            </div>
                          )}

                          {/* Tasks table within vehicle */}
                          {isVExpanded && (
                            <div className="p-2 md:p-3 space-y-2">
                              {vehicleTasks.length === 0 && (
                                <div className="text-sm text-muted-foreground py-3 text-center">No tasks.</div>
                              )}
                              {vehicleTasks.map((task, tIdx) => {
                                const sessionColor = getSessionColorScheme(task.id);
                                const cost = getTaskCost(task);
                                const photoCount = (task.sessions || []).reduce((s, ses) => s + (ses.photos?.length || 0), 0);
                                // Collect distinct workers on this task (creator + session/period authors).
                                const workerIds = new Set<string>();
                                if (task.createdBy) workerIds.add(task.createdBy);
                                (task.sessions || []).forEach(s => {
                                  if (s.createdBy) workerIds.add(s.createdBy);
                                  (s.periods || []).forEach(p => { if (p.createdBy) workerIds.add(p.createdBy); });
                                });

                                return (
                                  <div key={task.id} className={`rounded-lg border p-3 ${sessionColor.session}`}>
                                    {/* Task header row */}
                                    <div className="flex flex-wrap md:flex-nowrap items-center justify-between gap-2 mb-1">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="font-bold text-sm">Task {tIdx + 1}</span>
                                        <span className="text-xs text-muted-foreground">
                                          {task.createdAt ? new Date(task.createdAt).toLocaleDateString() : ''}
                                        </span>
                                        {Array.from(workerIds).map(uid => (
                                          <WorkerChip key={uid} worker={getWorker(uid)} size="xs" />
                                        ))}
                                        <Badge className={`text-xs border ${statusColors[task.status] || ''}`}>{task.status}</Badge>
                                        <span className="font-mono text-sm font-semibold">{formatDuration(task.totalTime)}</span>
                                        <span className="font-bold text-sm">{formatCurrency(cost)}</span>
                                        {vehicle.discountType && (vehicle.discountValue || 0) > 0 && (
                                          <Badge variant="outline" className="text-[10px] text-emerald-600 border-emerald-500/40 bg-emerald-500/10">
                                            🏷 {vehicle.discountType === 'percent' ? `-${vehicle.discountValue}%` : `-${formatCurrency(vehicle.discountValue || 0)}`}
                                          </Badge>
                                        )}
                                        {(task.importedSalary != null && task.importedSalary > 0) && <ImportedBadge />}
                                        {task.needsFollowUp && (
                                          <Badge variant="outline" className="text-xs text-orange-600 border-orange-400/50 bg-orange-500/10">
                                            ⚑ Follow-up
                                          </Badge>
                                        )}
                                        {photoCount > 0 && <span className="text-xs text-muted-foreground">📷 {photoCount}</span>}
                                        {task.status === 'paid' && (
                                          <span className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5">
                                            <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">Paid:</span>
                                            <input
                                              type="date"
                                              value={task.paidAt ? new Date(task.paidAt).toISOString().slice(0,10) : ''}
                                              onChange={e => {
                                                const v = e.target.value;
                                                updateTask(task.id, { paidAt: v ? new Date(v + 'T12:00:00') : undefined });
                                              }}
                                              className="h-5 text-[11px] px-1 py-0 rounded border border-emerald-500/40 bg-white dark:bg-gray-900 text-foreground focus:outline-none focus:ring-1 focus:ring-emerald-500"
                                              title="Paid date"
                                            />
                                          </span>
                                        )}
                                        {task.diagnosticPdfUrl && (
                                          <Badge variant="outline" className="text-xs text-emerald-600 border-emerald-500/40">
                                            <FileUp className="h-3 w-3 mr-1" />PDF
                                          </Badge>
                                        )}
                                      </div>
                                      <div className="flex flex-wrap md:flex-nowrap items-center gap-1">
                                        {/* Timer controls — same as the mobile card */}
                                        {['pending', 'in-progress', 'paused'].includes(task.status) && (
                                          <div className="flex items-center gap-1.5 mr-2">
                                            {task.status === 'pending' && (
                                              <Button variant="default" size="sm" className="h-7 px-3 text-xs gap-1" onClick={() => handleStartTimer(task.id)}>
                                                <Play className="h-3.5 w-3.5" />Start
                                              </Button>
                                            )}
                                            {task.status === 'in-progress' && (
                                              <Button variant="secondary" size="sm" className="h-7 px-3 text-xs gap-1" onClick={() => handlePauseTimer(task.id)}>
                                                <Pause className="h-3.5 w-3.5" />Pause
                                              </Button>
                                            )}
                                            {task.status === 'paused' && (
                                              <Button variant="default" size="sm" className="h-7 px-3 text-xs gap-1" onClick={() => handleStartTimer(task.id)}>
                                                <Play className="h-3.5 w-3.5" />Resume
                                              </Button>
                                            )}
                                            {(task.status === 'in-progress' || task.status === 'paused') && (
                                              <Button
                                                variant={task.status === 'paused' ? 'secondary' : 'default'}
                                                size="sm"
                                                className={`h-7 px-3 text-xs gap-1 ${task.status === 'in-progress' ? 'bg-red-600 hover:bg-red-700 text-white' : ''}`}
                                                onClick={() => handleStopTimer(task.id)}
                                                title="Stop & Complete"
                                              >
                                                <Square className="h-3.5 w-3.5" />Stop
                                              </Button>
                                            )}
                                          </div>
                                        )}
                                        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setEditingTaskId(editingTaskId === task.id ? null : task.id)} title="Edit">
                                          <Pencil className="h-3.5 w-3.5" />
                                        </Button>
                                        {task.status === 'completed' && (
                                          <>
                                            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => handlePreviewBill(task)} title="Preview Bill">
                                              <FileText className="h-3.5 w-3.5 mr-1" />Bill
                                            </Button>
                                            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => handleGenerateBillAndMarkBilled(task)} title="Bill & Mark Billed">
                                              <Receipt className="h-3.5 w-3.5 mr-1" />Bill & Mark
                                            </Button>
                                          </>
                                        )}
                                        {task.status === 'billed' && (
                                          <>
                                            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => handlePreviewBill(task)} title="Re-generate Bill">
                                              <FileText className="h-3.5 w-3.5 mr-1" />Bill
                                            </Button>
                                            {mayMarkPaid && <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => handleMarkPaid(task.id)} title="Mark Paid">
                                              <DollarSign className="h-3.5 w-3.5" />
                                            </Button>}
                                          </>
                                        )}
                                        {task.status === 'paid' && (
                                          <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => handlePreviewBill(task)} title="Print Detail">
                                            <FileText className="h-3.5 w-3.5 mr-1" />Detail
                                          </Button>
                                        )}
                                        {client.portalId && (
                                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => { openShopPortal(client.portalId!).catch(() => toast({ title: 'Error', description: 'Could not open portal', variant: 'destructive' })); }} title="Client Portal">
                                            <ExternalLink className="h-3.5 w-3.5" />
                                          </Button>
                                        )}
                                        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => handleUploadDiagnosticPdf(task.id)} title={task.diagnosticPdfUrl ? 'Replace Diagnostic PDF' : 'Upload Diagnostic PDF'}>
                                          <FileUp className={`h-3.5 w-3.5 ${task.diagnosticPdfUrl ? 'text-emerald-600' : ''}`} />
                                        </Button>
                                        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setDeleteTaskDialog({ open: true, taskId: task.id })} title="Delete">
                                          <Trash2 className="h-3.5 w-3.5 text-destructive" />
                                        </Button>
                                      </div>
                                    </div>

                                    {/* Inline task editor */}
                                    {editingTaskId === task.id && (
                                      <TaskInlineEditor
                                        task={task}
                                        onSave={async (updatedTask) => { await updateTask(updatedTask.id, updatedTask); setEditingTaskId(null); }}
                                        onCancel={() => setEditingTaskId(null)}
                                        onDelete={(taskId) => { handleDelete(taskId); setEditingTaskId(null); }}
                                        allTasks={tasks}
                                        clients={clients}
                                        vehicles={vehicles}
                                        onUpdateTask={updateTask}
                                      />
                                    )}
                                    {editingTaskId !== task.id && (task.sessions || []).map((session, sIdx) => {
                                      const sDur = getSessionDuration(session);
                                      const periods = session.periods || [];
                                      const periodStart = periods.length
                                        ? new Date(Math.min(...periods.map(p => +new Date(p.startTime))))
                                        : session.createdAt;
                                      const periodEnd = periods.length && periods.every(p => p.endTime)
                                        ? new Date(Math.max(...periods.map(p => +new Date(p.endTime as any))))
                                        : session.completedAt;
                                      return (
                                        <div key={session.id || sIdx} className={`rounded-md p-2 mt-1 ${sessionColor.session}`}>
                                          <div className="flex items-center justify-between gap-2 text-xs">
                                            <div className="flex items-center gap-2 flex-wrap min-w-0">
                                              <span className="font-medium">Session {sIdx + 1}</span>
                                              <span className="font-mono">{formatDuration(sDur)}</span>
                                              {periodStart && (
                                                <span className="text-[11px] text-muted-foreground font-mono">{formatSessionRange(periodStart, periodEnd)}</span>
                                              )}
                                              {session.description && <span className="text-muted-foreground">— {session.description}</span>}
                                              {session.chargeMinimumHour && <Badge variant="outline" className="text-[10px] px-1">Min 1hr</Badge>}
                                              {session.isCloning && <Badge variant="outline" className="text-[10px] px-1">Cloning</Badge>}
                                              {session.isProgramming && <Badge variant="outline" className="text-[10px] px-1">Programming</Badge>}
                                              {session.isAddKey && <Badge variant="outline" className="text-[10px] px-1">Add Key</Badge>}
                                              {session.isAllKeysLost && <Badge variant="outline" className="text-[10px] px-1">All Keys Lost</Badge>}
                                            </div>
                                            <WorkerChip
                                              worker={getWorker(session.createdBy || task.createdBy)}
                                              size="sm"
                                              className="shrink-0"
                                            />
                                          </div>
                                          {/* Parts inline */}
                                          {(session.parts || []).length > 0 && (
                                            <div className="flex flex-wrap gap-2 mt-1">
                                              {session.parts.map((part, pi) => (
                                                <span key={pi} className={`text-xs px-2 py-0.5 rounded border ${sessionColor.part} ${part.providedByClient ? 'opacity-60' : ''}`}>
                                                  {part.providedByClient && <span className="text-green-700 dark:text-green-400 font-medium mr-1">[C]</span>}
                                                  {part.name} ×{part.quantity}{!part.providedByClient && ` = ${formatCurrency(part.price * part.quantity)}`}
                                                </span>
                                              ))}
                                            </div>
                                          )}
                                          {/* Photos */}
                                          {(session.photos || []).length > 0 && (() => {
                                            const photosWithUrl = (session.photos || []).map(p => {
                                              const path = p.cloudPath || photoStorageService.derivePathFromCloudUrl(p.cloudUrl);
                                              const signed = path ? photoSignedUrls[path] : undefined;
                                              return { photo: p, path, url: signed || (p.cloudUrl && !p.cloudUrl.includes('/object/public/') ? p.cloudUrl : undefined) };
                                            });
                                            const viewable = photosWithUrl.filter(x => x.url);
                                            // "Device only" means no cloud reference at all (filePath / base64 living on the phone).
                                            const deviceOnly = photosWithUrl.filter(x => !x.url && !x.path).length;
                                            // "Unsigned" means we have a cloud path but signing returned nothing — retry-able.
                                            const unsigned = photosWithUrl.filter(x => !x.url && !!x.path);
                                            if (unsigned.length > 0) {
                                              console.warn('[photos] could not sign URLs for', unsigned.map(u => u.path));
                                            }
                                            const retryUnsigned = async () => {
                                              const paths = unsigned.map(u => u.path!).filter(Boolean);
                                              if (paths.length === 0) return;
                                              const map = await photoStorageService.signPhotoUrls(paths);
                                              setPhotoSignedUrls(prev => ({ ...prev, ...map }));
                                            };
                                            return (
                                              <div className="flex gap-2 mt-1">
                                                {viewable.map(({ photo, url }) => (
                                                  <a key={photo.id} href={url} target="_blank" rel="noopener noreferrer">
                                                    <img src={url} alt="Photo" className="h-10 w-10 rounded object-cover border-2 border-border hover:ring-2 hover:ring-primary" />
                                                  </a>
                                                ))}
                                                {unsigned.length > 0 && (
                                                  <button
                                                    type="button"
                                                    onClick={retryUnsigned}
                                                    className="h-10 px-2 rounded border-2 border-dashed border-destructive/60 flex items-center gap-1 text-xs text-destructive hover:bg-destructive/10"
                                                    title="Photo couldn't load — click to retry"
                                                  >
                                                    <ImageOff className="h-3 w-3" />
                                                    {unsigned.length} retry
                                                  </button>
                                                )}
                                                {deviceOnly > 0 && (
                                                  <div className="h-10 px-2 rounded border border-dashed flex items-center gap-1 text-xs text-muted-foreground">
                                                    <ImageOff className="h-3 w-3" />
                                                    {deviceOnly} device only
                                                  </div>
                                                )}
                                              </div>
                                            );
                                          })()}
                                        </div>
                                      );
                                    })}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {/* Expected Gain — shown on completed filter */}
                    {filter === 'completed' && clientVehicles.length > 0 && (() => {
                      const completedTasks = clientVehicles.flatMap(v => v.tasks);
                      const totalGain = completedTasks.reduce((sum, t) => sum + getTaskCost(t), 0);
                      if (completedTasks.length === 0) return null;
                      return (
                        <div className="rounded-xl border-2 p-5 bg-gradient-to-br from-amber-50 to-yellow-50 dark:from-amber-950/30 dark:to-yellow-950/30 border-amber-300 dark:border-amber-700">
                          <div className="flex items-center gap-2 mb-3">
                            <TrendingUp className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                            <h3 className="font-bold text-lg">Expected Gain</h3>
                          </div>
                          <div className="text-2xl font-bold text-amber-700 dark:text-amber-300">{formatCurrency(totalGain)}</div>
                          <div className="text-sm text-muted-foreground mt-1">{completedTasks.length} completed tasks</div>
                        </div>
                      );
                    })()}

                    {/* Revenue Charts — shown on paid filter */}
                    {filter === 'paid' && revenueChartData.length > 0 && (
                      <div className="grid grid-cols-2 gap-4">
                        <div className="rounded-xl border-2 p-4 bg-gradient-to-br from-emerald-50 to-green-50 dark:from-emerald-950/30 dark:to-green-950/30 border-emerald-300 dark:border-emerald-700">
                          <h3 className="font-bold mb-3">Monthly Revenue</h3>
                          <ResponsiveContainer width="100%" height={200}>
                            <BarChart data={revenueChartData}>
                              <CartesianGrid strokeDasharray="3 3" />
                              <XAxis dataKey="month" />
                              <YAxis />
                              <Tooltip formatter={(val: number) => formatCurrency(val)} />
                              <Bar dataKey="revenue" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                        <div className="rounded-xl border-2 p-4 bg-gradient-to-br from-blue-50 to-indigo-50 dark:from-blue-950/30 dark:to-indigo-950/30 border-blue-300 dark:border-blue-700">
                          <h3 className="font-bold mb-3">Cars by Month</h3>
                          <ResponsiveContainer width="100%" height={200}>
                            <BarChart data={revenueChartData}>
                              <CartesianGrid strokeDasharray="3 3" />
                              <XAxis dataKey="month" />
                              <YAxis />
                              <Tooltip />
                              <Bar dataKey="cars" fill="hsl(var(--chart-2, 220 70% 50%))" radius={[4, 4, 0, 0]} />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()
            )}
          </div>
        </div>
      )}

      {/* Add Client Dialog */}
      <AddClientDialog
        open={showAddClient}
        onOpenChange={setShowAddClient}
        onSave={(clientData) => {
          addClient({ ...clientData, id: crypto.randomUUID(), createdAt: new Date() } as any);
          toast({ title: 'Client Added' });
        }}
      />

      {/* Add Vehicle Dialog */}
      <AddVehicleDialog
        open={showAddVehicle}
        onOpenChange={setShowAddVehicle}
        clients={addVehicleClientId ? clients.filter(c => c.id === addVehicleClientId) : clients}
        tasks={tasks}
        settings={settings}
        onAddClient={() => setShowAddClient(true)}
        onSave={handleAddVehicleSave}
      />

      {/* Delete Vehicle Confirmation */}
      <AlertDialog open={deleteVehicleDialog.open} onOpenChange={open => !open && setDeleteVehicleDialog({ open: false, vehicleId: null })}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Vehicle</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteVehicleDialog.vehicleId && (() => {
                const v = vehicles.find(x => x.id === deleteVehicleDialog.vehicleId);
                const vName = [v?.year, v?.make, v?.model].filter(Boolean).join(' ') || 'this vehicle';
                const taskCount = tasks.filter(t => t.vehicleId === deleteVehicleDialog.vehicleId).length;
                return `Delete ${vName}? This will permanently remove the vehicle and all ${taskCount} associated task${taskCount !== 1 ? 's' : ''}. This cannot be undone.`;
              })()}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive hover:bg-destructive/90"
              onClick={() => {
                if (deleteVehicleDialog.vehicleId) handleDeleteVehicle(deleteVehicleDialog.vehicleId);
                setDeleteVehicleDialog({ open: false, vehicleId: null });
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Task Confirmation */}
      <AlertDialog open={deleteTaskDialog.open} onOpenChange={open => !open && setDeleteTaskDialog({ open: false, taskId: null })}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Task</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTaskDialog.taskId && (() => {
                const t = tasks.find(x => x.id === deleteTaskDialog.taskId);
                const v = t ? vehicles.find(x => x.id === t.vehicleId) : null;
                const vName = [v?.year, v?.make, v?.model].filter(Boolean).join(' ') || 'this vehicle';
                return `Delete the work session for ${vName}? All time records, parts, and photos will be permanently removed. This cannot be undone.`;
              })()}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive hover:bg-destructive/90"
              onClick={() => {
                if (deleteTaskDialog.taskId) { handleDelete(deleteTaskDialog.taskId); setEditingTaskId(null); }
                setDeleteTaskDialog({ open: false, taskId: null });
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>


      <CompleteWorkDialog
        open={showCompleteWork}
        onOpenChange={(open) => { setShowCompleteWork(open); if (!open) setStoppingTaskId(null); }}
        onComplete={handleCompleteWork}
        vehicleLabel={(() => {
          if (!stoppingTaskId) return undefined;
          const t = tasks.find(tk => tk.id === stoppingTaskId);
          if (!t) return undefined;
          const v = vehicles.find(vh => vh.id === t.vehicleId);
          if (!v) return undefined;
          return [v.year, v.make, v.model].filter(Boolean).join(' ');
        })()}
        sessionPeriods={(() => {
          const t = stoppingTaskId ? tasks.find(tk => tk.id === stoppingTaskId) : tasks.find(tk => tk.status === 'in-progress' || tk.status === 'paused');
          if (!t) return [];
          const session = t.activeSessionId
            ? t.sessions?.find(s => s.id === t.activeSessionId)
            : t.sessions?.find(s => s.periods && s.periods.length > 0);
          return session?.periods || [];
        })()}
      />

      {/* Deposit Ledger Dialog */}
      <Dialog open={!!depositDialog} onOpenChange={open => !open && setDepositDialog(null)}>
        <DialogContent className="left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[95vw] max-w-3xl h-auto max-h-[85vh] overflow-y-auto rounded-xl border-2 p-6">
          <DialogHeader className="border-b-2 pb-3">
            <DialogTitle className="text-xl font-bold">Deposits — {depositDialog?.name}</DialogTitle>
          </DialogHeader>
          {depositDialog && (() => {
            const isClient = depositDialog.type === 'client' && !depositDialog.id.includes('__vehicles');
            if (isClient) {
              const client = clients.find(c => c.id === depositDialog.id);
              if (!client) return null;
              const deps = normalizeDeposits(client);
              const draws = tasks
                .filter(t => t.clientId === client.id && (t.depositApplied?.client || 0) > 0)
                .map(t => ({ taskId: t.id, label: depositDrawLabel(t), date: new Date(t.depositApplied!.at || t.paidAt || t.createdAt).toISOString(), amount: t.depositApplied!.client }));
              return (
                <DepositLedger
                  deposits={deps}
                  usage={allocateDepositUsage(deps, draws)}
                  onChange={(updated, total) => updateClient(client.id, { deposits: updated, prepaidAmount: total })}
                />
              );
            } else {
              const clientId = depositDialog.id.replace('__vehicles', '');
              const clientVehicleList = vehicles.filter(v => v.clientId === clientId);
              return (
                <div className="space-y-4">
                  {clientVehicleList.map(v => { const vDeps = normalizeDeposits(v); return (
                    <div key={v.id}>
                      <div className="text-xs font-semibold text-muted-foreground mb-1">{[v.year, v.make, v.model].filter(Boolean).join(' ') || v.vin}</div>
                      <DepositLedger
                        deposits={vDeps}
                        usage={allocateDepositUsage(vDeps, tasks
                          .filter(t => t.vehicleId === v.id && (t.depositApplied?.vehicle || 0) > 0)
                          .map(t => ({ taskId: t.id, label: depositDrawLabel(t), date: new Date(t.depositApplied!.at || t.paidAt || t.createdAt).toISOString(), amount: t.depositApplied!.vehicle })))}
                        onChange={(updated, total) => updateVehicle(v.id, { deposits: updated, prepaidAmount: total })}
                      />
                    </div>
                  ); })}
                  {clientVehicleList.length === 0 && <p className="text-sm text-muted-foreground">No vehicles.</p>}
                </div>
              );
            }
          })()}
        </DialogContent>
      </Dialog>

    </div>
  );
};

export default DesktopDashboard;
