"use client";

import { useRef, useState } from "react";
import { Plus, Trash2, Pencil, Check, X, Banknote, MinusCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface SalaryComponentDraft {
  id?: string;
  localKey?: string;
  name: string;
  component_type: "EARNING" | "DEDUCTION";
  amount: number;
  is_active: boolean;
  effective_date?: string;
}

const SUGGESTED_EARNINGS = [
  "Basic",
  "HRA",
  "CEA",
  "Special Allowance",
  "Additional Special Allowance",
  "CCA",
  "Uniform Allowance",
  "Conveyance Allowance",
  "Other Allowances",
];

const SUGGESTED_DEDUCTIONS = [
  "PF",
  "ESI",
  "Professional Tax",
  "TDS",
  "Other Deductions",
];

interface SalaryStructureEditorProps {
  components: SalaryComponentDraft[];
  mode: "draft" | "live";
  loading?: boolean;
  onDraftChange?: (next: SalaryComponentDraft[]) => void;
  onLiveAdd?: (item: SalaryComponentDraft) => Promise<void>;
  onLiveUpdate?: (id: string, item: Partial<SalaryComponentDraft>) => Promise<void>;
  onLiveDelete?: (id: string) => Promise<void>;
}

export function SalaryStructureEditor({
  components,
  mode,
  loading = false,
  onDraftChange,
  onLiveAdd,
  onLiveUpdate,
  onLiveDelete,
}: SalaryStructureEditorProps) {
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<"EARNING" | "DEDUCTION">("EARNING");
  const [newAmount, setNewAmount] = useState("");
  const [newEffectiveDate, setNewEffectiveDate] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValues, setEditValues] = useState<SalaryComponentDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const draftCounterRef = useRef(0);

  const earnings = components.filter((c) => c.component_type === "EARNING");
  const deductions = components.filter((c) => c.component_type === "DEDUCTION");

  const grossSalary = earnings
    .filter((c) => c.is_active)
    .reduce((sum, c) => sum + Number(c.amount || 0), 0);
  const totalDeductions = deductions
    .filter((c) => c.is_active)
    .reduce((sum, c) => sum + Number(c.amount || 0), 0);
  const netSalary = grossSalary - totalDeductions;

  const getKey = (c: SalaryComponentDraft, idx: number) =>
    c.id || c.localKey || `${c.component_type}-${c.name}-${idx}`;

  const handleAdd = async (
    nameOverride?: string,
    typeOverride?: "EARNING" | "DEDUCTION",
  ) => {
    const finalName = (nameOverride ?? newName).trim();
    const finalType = typeOverride ?? newType;
    const finalAmount = Number(nameOverride ? 0 : newAmount || 0);

    if (!finalName) return;
    if (isNaN(finalAmount) || finalAmount < 0) return;

    draftCounterRef.current += 1;
    const item: SalaryComponentDraft = {
      localKey: `draft-${draftCounterRef.current}-${finalName.toLowerCase().replace(/[^a-z0-9]/g, "")}`,
      name: finalName,
      component_type: finalType,
      amount: finalAmount,
      is_active: true,
      effective_date: newEffectiveDate || undefined,
    };

    if (mode === "draft" && onDraftChange) {
      onDraftChange([...components, item]);
      if (!nameOverride) {
        setNewName("");
        setNewAmount("");
        setNewEffectiveDate("");
      } else {
        setEditingId(item.localKey!);
        setEditValues(item);
      }
      return;
    }

    if (mode === "live" && onLiveAdd) {
      setBusy(true);
      try {
        await onLiveAdd(item);
        if (!nameOverride) {
          setNewName("");
          setNewAmount("");
          setNewEffectiveDate("");
        }
      } finally {
        setBusy(false);
      }
    }
  };

  const handleSaveEdit = async (targetKey: string) => {
    if (!editValues || !editValues.name.trim()) return;
    const sanitized: SalaryComponentDraft = {
      ...editValues,
      name: editValues.name.trim(),
      amount: Math.max(0, Number(editValues.amount || 0)),
    };

    if (mode === "draft" && onDraftChange) {
      onDraftChange(
        components.map((c, idx) => (getKey(c, idx) === targetKey ? sanitized : c)),
      );
      setEditingId(null);
      setEditValues(null);
      return;
    }

    if (mode === "live" && onLiveUpdate && editValues.id) {
      setBusy(true);
      try {
        await onLiveUpdate(editValues.id, sanitized);
        setEditingId(null);
        setEditValues(null);
      } finally {
        setBusy(false);
      }
    }
  };

  const handleToggleActive = async (c: SalaryComponentDraft, targetKey: string) => {
    if (mode === "draft" && onDraftChange) {
      onDraftChange(
        components.map((item, idx) =>
          getKey(item, idx) === targetKey ? { ...item, is_active: !item.is_active } : item,
        ),
      );
      return;
    }
    if (mode === "live" && onLiveUpdate && c.id) {
      setBusy(true);
      try {
        await onLiveUpdate(c.id, { is_active: !c.is_active });
      } finally {
        setBusy(false);
      }
    }
  };

  const handleDelete = async (c: SalaryComponentDraft, targetKey: string) => {
    if (mode === "draft" && onDraftChange) {
      onDraftChange(components.filter((item, idx) => getKey(item, idx) !== targetKey));
      return;
    }
    if (mode === "live" && onLiveDelete && c.id) {
      setBusy(true);
      try {
        await onLiveDelete(c.id);
      } finally {
        setBusy(false);
      }
    }
  };

  const renderGroup = (
    title: string,
    groupType: "EARNING" | "DEDUCTION",
    items: SalaryComponentDraft[],
    suggestions: string[],
  ) => {
    const isEarning = groupType === "EARNING";
    return (
      <div className="space-y-3 p-4 rounded-2xl border border-border bg-background/40">
        <div className="flex items-center justify-between">
          <h5
            className={cn(
              "text-xs font-black uppercase tracking-wider flex items-center gap-1.5",
              isEarning ? "text-emerald-600" : "text-rose-600",
            )}
          >
            {isEarning ? <Banknote className="w-4 h-4" /> : <MinusCircle className="w-4 h-4" />}
            {title} ({items.filter((i) => i.is_active).length} Active)
          </h5>
          <span className="text-xs font-black text-foreground">
            ₹
            {items
              .filter((i) => i.is_active)
              .reduce((s, i) => s + Number(i.amount || 0), 0)
              .toLocaleString("en-IN")}
          </span>
        </div>

        {/* Suggested Quick-Add Chips */}
        <div className="flex flex-wrap gap-1.5">
          {suggestions.map((sug) => {
            const exists = items.some((i) => i.name.toLowerCase() === sug.toLowerCase());
            return (
              <button
                key={sug}
                type="button"
                disabled={busy || loading || exists}
                onClick={() => handleAdd(sug, groupType)}
                className={cn(
                  "px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all",
                  exists
                    ? "bg-muted text-muted-foreground border-border/50 opacity-50 cursor-not-allowed"
                    : "bg-card hover:bg-accent text-foreground border-border cursor-pointer",
                )}
              >
                + {sug}
              </button>
            );
          })}
        </div>

        {/* Component Rows */}
        {items.length === 0 ? (
          <p className="text-xs text-muted-foreground italic py-2">
            No {title.toLowerCase()} components added yet. Use quick-add buttons above or custom component below.
          </p>
        ) : (
          <div className="space-y-2">
            {items.map((c, idx) => {
              const rowKey = getKey(c, idx);
              const isEditing = editingId === rowKey && editValues !== null;

              return (
                <div
                  key={rowKey}
                  className={cn(
                    "p-2.5 rounded-xl border flex flex-wrap items-center gap-2 transition-colors",
                    c.is_active ? "bg-card border-border" : "bg-muted/40 border-border/50 opacity-70",
                  )}
                >
                  {isEditing ? (
                    <>
                      <Input
                        value={editValues.name}
                        onChange={(e) => setEditValues({ ...editValues, name: e.target.value })}
                        placeholder="Component Name"
                        className="h-9 flex-1 min-w-[140px] text-xs"
                      />
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        value={editValues.amount}
                        onChange={(e) =>
                          setEditValues({ ...editValues, amount: Number(e.target.value || 0) })
                        }
                        placeholder="Amount"
                        className="h-9 w-28 text-xs font-mono"
                      />
                      <Input
                        type="date"
                        value={editValues.effective_date ? editValues.effective_date.split("T")[0] : ""}
                        onChange={(e) =>
                          setEditValues({ ...editValues, effective_date: e.target.value })
                        }
                        className="h-9 w-36 text-xs"
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        onClick={() => handleSaveEdit(rowKey)}
                        className="h-8 px-2.5 bg-emerald-600 hover:bg-emerald-500 text-white"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setEditingId(null);
                          setEditValues(null);
                        }}
                        className="h-8 px-2"
                      >
                        <X className="w-3.5 h-3.5" />
                      </Button>
                    </>
                  ) : (
                    <>
                      <div className="flex-1 min-w-[140px]">
                        <div className="text-xs font-bold text-foreground">{c.name}</div>
                        {c.effective_date && (
                          <div className="text-[10px] text-muted-foreground">
                            Effective: {new Date(c.effective_date).toLocaleDateString("en-IN")}
                          </div>
                        )}
                      </div>
                      <div className="text-xs font-mono font-black text-foreground">
                        ₹{Number(c.amount || 0).toLocaleString("en-IN")}
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleToggleActive(c, rowKey)}
                        className={cn(
                          "px-2 py-0.5 rounded-md text-[10px] font-black uppercase border",
                          c.is_active
                            ? "bg-emerald-500/10 text-emerald-600 border-emerald-500/20"
                            : "bg-muted text-muted-foreground border-border",
                        )}
                      >
                        {c.is_active ? "Active" : "Inactive"}
                      </button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => {
                          setEditingId(rowKey);
                          setEditValues({
                            ...c,
                            effective_date: c.effective_date
                              ? String(c.effective_date).split("T")[0]
                              : "",
                          });
                        }}
                        className="h-7 w-7 p-0 text-blue-600"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => handleDelete(c, rowKey)}
                        className="h-7 w-7 p-0 text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {renderGroup("Earnings", "EARNING", earnings, SUGGESTED_EARNINGS)}
      {renderGroup("Deductions", "DEDUCTION", deductions, SUGGESTED_DEDUCTIONS)}

      {/* Add Custom Component Form */}
      <div className="p-4 rounded-2xl border border-dashed border-border bg-muted/20 space-y-3">
        <span className="text-[11px] font-black uppercase tracking-wider text-muted-foreground block">
          Add Custom Component
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Component name (e.g. Site Allowance)"
            className="h-10 sm:col-span-4 text-xs bg-background"
          />
          <select
            value={newType}
            onChange={(e) => setNewType(e.target.value as "EARNING" | "DEDUCTION")}
            className="h-10 sm:col-span-3 px-3 rounded-xl border border-border bg-background text-xs font-bold"
          >
            <option value="EARNING">EARNING</option>
            <option value="DEDUCTION">DEDUCTION</option>
          </select>
          <Input
            type="number"
            step="0.01"
            min="0"
            value={newAmount}
            onChange={(e) => setNewAmount(e.target.value)}
            placeholder="Amount (₹)"
            className="h-10 sm:col-span-2 text-xs font-mono bg-background"
          />
          <Input
            type="date"
            value={newEffectiveDate}
            onChange={(e) => setNewEffectiveDate(e.target.value)}
            className="h-10 sm:col-span-2 text-xs bg-background"
            title="Optional Effective Date"
          />
          <Button
            type="button"
            disabled={busy || loading || !newName.trim()}
            onClick={() => handleAdd()}
            className="h-10 sm:col-span-1 bg-blue-600 hover:bg-blue-500 text-white rounded-xl"
          >
            <Plus className="w-4 h-4" />
          </Button>
        </div>
      </div>

      {/* Live Calculated Salary Summary */}
      <div className="grid grid-cols-3 gap-3 p-4 rounded-2xl bg-card border border-border">
        <div>
          <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground block">
            Gross Salary
          </span>
          <span className="text-base font-black text-emerald-600">
            ₹{grossSalary.toLocaleString("en-IN")}
          </span>
        </div>
        <div>
          <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground block">
            Total Deductions
          </span>
          <span className="text-base font-black text-rose-600">
            ₹{totalDeductions.toLocaleString("en-IN")}
          </span>
        </div>
        <div>
          <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground block">
            Net Salary
          </span>
          <span className="text-base font-black text-foreground">
            ₹{netSalary.toLocaleString("en-IN")}
          </span>
        </div>
      </div>
    </div>
  );
}
