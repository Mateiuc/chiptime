import { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

import { Switch } from '@/components/ui/switch';
import { Separator } from '@/components/ui/separator';
import { Card, CardContent } from '@/components/ui/card';
import { Plus, Trash2, Flag, Copy, Cpu, Key, KeyRound, DollarSign, Clock } from 'lucide-react';
import { Part, SessionJob, WorkPeriod } from '@/types';
import { formatDuration } from '@/lib/formatTime';

interface CompleteWorkDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onComplete: (description: string, parts: Part[], needsFollowUp: boolean, periodMinHourFlags: boolean[], isCloning: boolean, isProgramming: boolean, isAddKey: boolean, isAllKeysLost: boolean, extraCharge: number, jobs?: SessionJob[]) => void;
  vehicleLabel?: string;
  sessionPeriods?: WorkPeriod[]; // periods of the active session
}

export const CompleteWorkDialog = ({ open, onOpenChange, onComplete, vehicleLabel, sessionPeriods = [] }: CompleteWorkDialogProps) => {
  const timeWorked = sessionPeriods.reduce((total, period) => total + (period.duration || 0), 0);
  const [description, setDescription] = useState('');
  const [parts, setParts] = useState<Part[]>([]);
  const [needsFollowUp, setNeedsFollowUp] = useState(false);
  // Per-period Min 1hr flags — one boolean per period
  const [periodMinHourFlags, setPeriodMinHourFlags] = useState<boolean[]>([]);
  const [isCloning, setIsCloning] = useState(false);
  const [isProgramming, setIsProgramming] = useState(false);
  const [isAddKey, setIsAddKey] = useState(false);
  const [isAllKeysLost, setIsAllKeysLost] = useState(false);
  const [extraCharge, setExtraCharge] = useState('');
  const [jobs, setJobs] = useState<SessionJob[]>([]);

  const handleAddJob = () => {
    setJobs(prev => [...prev, { id: `job-${Date.now()}`, name: '', description: '', price: 0 }]);
  };
  const handleUpdateJob = (index: number, patch: Partial<SessionJob>) => {
    setJobs(prev => prev.map((j, i) => (i === index ? { ...j, ...patch } : j)));
  };
  const handleRemoveJob = (index: number) => {
    setJobs(prev => prev.filter((_, i) => i !== index));
  };
  const [newPart, setNewPart] = useState({
    name: '',
    quantity: '',
    price: '',
    description: '',
    providedByClient: false,
  });

  const handleAddPart = () => {
    if (newPart.name) {
      const part: Part = {
        name: newPart.name,
        quantity: parseInt(newPart.quantity) || 1,
        price: parseFloat(newPart.price) || 0,
        description: newPart.description || '',
        providedByClient: newPart.providedByClient || false,
      };
      setParts([...parts, part]);
      setNewPart({ name: '', quantity: '', price: '', description: '', providedByClient: false });
    }
  };

  const handleRemovePart = (index: number) => {
    setParts(parts.filter((_, i) => i !== index));
  };

  const handleComplete = () => {
    // Check if there's a partially filled part that needs to be added
    const finalParts = [...parts];
    
    // If newPart has at least a name filled in, automatically add it
    if (newPart.name && newPart.name.trim() !== '') {
      finalParts.push({
        name: newPart.name,
        quantity: parseInt(newPart.quantity) || 1,
        price: parseFloat(newPart.price) || 0,
        description: newPart.description || '',
      } as Part);
    }
    
    const finalJobs = jobs.filter(j => (j.name && j.name.trim() !== '') || (j.price || 0) > 0);

    onComplete(description, finalParts, needsFollowUp, periodMinHourFlags, isCloning, isProgramming, isAddKey, isAllKeysLost, parseFloat(extraCharge) || 0, finalJobs);
    setJobs([]);
    setDescription('');
    setParts([]);
    setNewPart({ name: '', quantity: '', price: '', description: '', providedByClient: false });
    setNeedsFollowUp(false);
    setPeriodMinHourFlags([]);
    setIsCloning(false);
    setIsProgramming(false);
    setIsAddKey(false);
    setIsAllKeysLost(false);
    setExtraCharge('');
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-full h-full m-0 p-0 rounded-none flex flex-col bg-gradient-to-br from-primary/5 via-background to-accent/5">
        <header className="border-b bg-green-500/10 backdrop-blur-sm shadow-sm">
          <div className="px-4 py-3 flex items-center justify-between">
            <DialogTitle className="text-lg font-bold text-primary">Complete Work Session</DialogTitle>
          </div>
        </header>

        <div className="px-4 py-3 space-y-4 overflow-y-auto flex-1 min-h-0">
          {vehicleLabel && (
            <Card className="bg-primary/10 border-primary/30">
              <CardContent className="py-3 px-4">
                <p className="text-sm font-bold text-primary">{vehicleLabel}</p>
              </CardContent>
            </Card>
          )}
          <Card className="bg-card/60 backdrop-blur-sm border-primary/20">
            <CardContent className="pt-6">
              <div className="space-y-2">
                <Label className="text-sm font-semibold">Work Description</Label>
                <Textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe the work performed..."
                  rows={3}
                  className="resize-none"
                />
              </div>
            </CardContent>
          </Card>

          <Card className="bg-gradient-to-r from-accent/20 to-accent/10 border-accent/30">
            <CardContent className="pt-6 space-y-4">
              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <Label className="text-sm font-semibold">More work needed on this vehicle?</Label>
                  <p className="text-xs text-muted-foreground">
                    Enable to keep this task active for future work sessions
                  </p>
                </div>
                <Switch
                  checked={needsFollowUp}
                  onCheckedChange={setNeedsFollowUp}
                />
              </div>

              <Separator className="bg-accent/30" />

              <div className="space-y-3">
                <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Billing Options</Label>
                <div className="flex items-center justify-between gap-3 rounded-lg border-2 border-primary/30 bg-card px-3 py-3" aria-label="Session time worked">
                  <div className="flex items-center gap-2">
                    <Clock className="h-5 w-5 text-primary shrink-0" aria-hidden="true" />
                    <div>
                      <p className="text-sm font-bold">Time Worked</p>
                      <p className="text-xs text-muted-foreground">This session · hours : minutes</p>
                    </div>
                  </div>
                  <span className="text-xl font-bold tabular-nums text-primary">{formatDuration(timeWorked)}</span>
                </div>
                {/* Min 1hr: single toggle if 1 period, per-period list if 2+ */}
                {sessionPeriods.length <= 1 ? (
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Flag className="h-4 w-4 text-primary" />
                      <Label className="text-sm">Min 1 Hour</Label>
                      <span className="text-xs font-semibold bg-primary/10 text-primary px-2 py-0.5 rounded-full tabular-nums">{formatDuration(sessionPeriods[0]?.duration || 0)}</span>
                    </div>
                    <Switch
                      checked={periodMinHourFlags[0] || false}
                      onCheckedChange={v => setPeriodMinHourFlags([v])}
                      // Min 1 Hour only for work under 1 hour
                      disabled={!periodMinHourFlags[0] && (sessionPeriods[0]?.duration || 0) >= 3600}
                    />
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <Flag className="h-4 w-4 text-primary" />
                      <Label className="text-sm">Min 1 Hour per period</Label>
                    </div>
                    {sessionPeriods.map((period, i) => (
                      <div key={period.id} className="flex items-center justify-between bg-background/60 rounded-lg px-3 py-2 border border-border/40">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-medium text-muted-foreground">Period {i + 1}</span>
                          <span className="text-xs font-semibold bg-primary/10 text-primary px-2 py-0.5 rounded-full">{formatDuration(period.duration)}</span>
                        </div>
                        <Switch
                          checked={periodMinHourFlags[i] || false}
                          onCheckedChange={v => {
                            const updated = [...periodMinHourFlags];
                            updated[i] = v;
                            setPeriodMinHourFlags(updated);
                          }}
                          disabled={!periodMinHourFlags[i] && period.duration >= 3600}
                        />
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Copy className="h-4 w-4 text-primary" />
                    <Label className="text-sm">Cloning</Label>
                  </div>
                  <Switch checked={isCloning} onCheckedChange={setIsCloning} />
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Cpu className="h-4 w-4 text-primary" />
                    <Label className="text-sm">Programming</Label>
                  </div>
                  <Switch checked={isProgramming} onCheckedChange={setIsProgramming} />
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Key className="h-4 w-4 text-primary" />
                    <Label className="text-sm">Add Key</Label>
                  </div>
                  <Switch checked={isAddKey} onCheckedChange={setIsAddKey} />
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <KeyRound className="h-4 w-4 text-primary" />
                    <Label className="text-sm">All Keys Lost</Label>
                  </div>
                  <Switch checked={isAllKeysLost} onCheckedChange={setIsAllKeysLost} />
                </div>
                <div className="flex items-start justify-between gap-3 pt-1">
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    <DollarSign className="h-4 w-4 text-primary shrink-0" />
                    <div className="min-w-0">
                      <Label className="text-sm">Extra Charge</Label>
                    </div>
                  </div>
                  <div className="relative w-28 shrink-0">
                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-sm text-muted-foreground pointer-events-none">$</span>
                    <Input
                      type="number"
                      inputMode="decimal"
                      value={extraCharge}
                      onChange={(e) => setExtraCharge(e.target.value)}
                      onFocus={(e) => { if (e.target.value === '0') setExtraCharge(''); e.target.select(); }}
                      placeholder="0.00"
                      min={0}
                      step={0.01}
                      className="h-9 text-sm pl-5 text-right"
                    />
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Jobs — fixed-price work, billed as a service */}
          <Card className="bg-card/60 backdrop-blur-sm border-primary/20">
            <CardContent className="pt-6">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <Label className="text-sm font-semibold">Jobs (fixed price)</Label>
                  <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={handleAddJob}>
                    <Plus className="h-3.5 w-3.5" /><span className="text-sm">Add Job</span>
                  </Button>
                </div>
                {jobs.map((job, index) => (
                  <Card key={job.id} className="bg-gradient-to-r from-primary/10 to-primary/5 border-primary/20">
                    <CardContent className="p-3 space-y-2">
                      <div className="flex items-center gap-2">
                        <Input
                          value={job.name}
                          onChange={(e) => handleUpdateJob(index, { name: e.target.value })}
                          placeholder="e.g. Brakes"
                          className="h-9 text-sm flex-1"
                        />
                        <div className="relative w-24 shrink-0">
                          <span className="absolute left-2 top-1/2 -translate-y-1/2 text-sm text-muted-foreground pointer-events-none">$</span>
                          <Input
                            type="number"
                            inputMode="decimal"
                            value={job.price || ''}
                            onChange={(e) => handleUpdateJob(index, { price: parseFloat(e.target.value) || 0 })}
                            onFocus={(e) => e.target.select()}
                            placeholder="0.00"
                            min={0}
                            step={0.01}
                            className="h-9 text-sm pl-5 text-right"
                          />
                        </div>
                        <Button variant="ghost" size="icon" aria-label="Remove job" onClick={() => handleRemoveJob(index)} className="hover:bg-destructive/10 shrink-0">
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                      <Input
                        value={job.description || ''}
                        onChange={(e) => handleUpdateJob(index, { description: e.target.value })}
                        placeholder="Replaced rotor and pads"
                        className="h-9 text-sm"
                      />
                    </CardContent>
                  </Card>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card className="bg-card/60 backdrop-blur-sm border-primary/20">
            <CardContent className="pt-6">
              <div className="space-y-3">
                <Label className="text-sm font-semibold">Parts Used</Label>
                
                {parts.length > 0 && (
                  <div className="space-y-2">
                    {parts.map((part, index) => (
                      <Card key={index} className="bg-gradient-to-r from-primary/10 to-primary/5 border-primary/20">
                        <CardContent className="p-3">
                          <div className="flex items-center gap-2">
                          <div className="flex-1 text-sm">
                            <div className="font-semibold text-primary">{part.name}</div>
                            <div className="text-muted-foreground text-xs mt-1">
                              Qty: {part.quantity} × ${part.price.toFixed(2)} = <span className="font-medium text-foreground">${(part.quantity * part.price).toFixed(2)}</span>
                            </div>
                            {part.description && (
                              <div className="text-muted-foreground text-xs mt-0.5 italic">
                                {part.description}
                              </div>
                            )}
                          </div>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label="Remove part"
                              onClick={() => handleRemovePart(index)}
                              className="hover:bg-destructive/10"
                            >
                              <Trash2 className="h-4 w-4 text-destructive" />
                            </Button>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}

                <Card className="border-dashed border-2 border-muted-foreground/20 bg-muted/20">
                  <CardContent className="p-3 space-y-3">
                    <div className="space-y-2">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <Label className="text-xs font-medium">Part Name</Label>
                          {/* Me / Client pill */}
                          <div className="flex bg-muted rounded-full border border-border p-0.5 gap-0.5">
                            <button type="button"
                              onClick={() => setNewPart(p => ({ ...p, providedByClient: false }))}
                              className={`text-[10px] font-medium px-2 py-0.5 rounded-full transition-colors ${!newPart.providedByClient ? 'bg-blue-600 text-white' : 'text-muted-foreground'}`}
                            >Me</button>
                            <button type="button"
                              onClick={() => setNewPart(p => ({ ...p, providedByClient: true }))}
                              className={`text-[10px] font-medium px-2 py-0.5 rounded-full transition-colors ${newPart.providedByClient ? 'bg-green-700 text-white' : 'text-muted-foreground'}`}
                            >Client</button>
                          </div>
                        </div>
                        <Input
                          value={newPart.name}
                          onChange={(e) => setNewPart({ ...newPart, name: e.target.value })}
                          placeholder="Part name"
                          className="h-9 text-sm"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <Label className="text-xs font-medium">Quantity</Label>
                        <Input
                            type="number"
                            value={newPart.quantity}
                            onChange={(e) => setNewPart({ ...newPart, quantity: e.target.value })}
                            onFocus={(e) => { if (e.target.value === '0') setNewPart(p => ({ ...p, quantity: '' })); e.target.select(); }}
                            placeholder="1"
                            min={1}
                            className="h-9 text-sm"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs font-medium">Price</Label>
                        <Input
                            type="number"
                            value={newPart.price}
                            onChange={(e) => setNewPart({ ...newPart, price: e.target.value })}
                            onFocus={(e) => { if (e.target.value === '0') setNewPart(p => ({ ...p, price: '' })); e.target.select(); }}
                            placeholder="0.00"
                            min={0}
                            step={0.01}
                            className="h-9 text-sm"
                          />
                        </div>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs font-medium">Description (optional)</Label>
                        <Input
                          value={newPart.description}
                          onChange={(e) => setNewPart({ ...newPart, description: e.target.value })}
                          placeholder="Optional"
                          className="h-9 text-sm"
                        />
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleAddPart}
                      className="w-full gap-2"
                      disabled={!newPart.name}
                    >
                      <Plus className="h-4 w-4" />
                      Add Part
                    </Button>
                  </CardContent>
                </Card>
              </div>
            </CardContent>
          </Card>
        </div>

        <DialogFooter className="px-4 pt-3 border-t pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0 sticky bottom-0 z-10 bg-card">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleComplete}>
            Complete Work
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
