"use client";

import { useRef, useState } from "react";
import { API_BASE_URL } from "@/lib/config";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Eye,
  History,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  UploadCloud,
  UserPlus,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export interface VaultClientOption {
  id: string;
  name: string;
}

export interface VaultProjectOption {
  id: string;
  name: string;
  client_id?: string;
}

interface PreviewRowItem {
  rowKey: string;
  file: File;
  original_filename: string;
  file_size: number;
  valid: boolean;
  error?: string;
  is_duplicate: boolean;
  certificate_name: string;
  file_type: "PDF" | "IMAGE" | "DOC";
  certificate_number: string;
  certificate_type: string;
  issuing_authority: string;
  notification_lead_days: string;
  client_id: string;
  project_id: string;
  detected_client_name: string;
  detected_project_name: string;
  client_match_status: "MATCHED" | "NOT_FOUND" | "UNSPECIFIED";
  issue_date: string;
  expiry_date: string;
  notes: string;
  extraction_mode: "PDF_TEXT" | "SCANNED_OR_IMAGE" | "FILENAME_ONLY";
  is_scanned_fallback: boolean;
  warnings: string[];
}

interface HistoricalBulkUploadModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  token: string | null;
  clients: VaultClientOption[];
  projects: VaultProjectOption[];
  onClientCreated: (client: VaultClientOption) => void;
  onUploadedSuccess: () => void;
}

function computeClientStatusPreview(
  expiryDate: string,
  leadDaysStr: string,
): "ACTIVE" | "EXPIRING" | "EXPIRED" {
  if (!expiryDate) return "ACTIVE";
  const expParts = expiryDate.split("-").map(Number);
  if (expParts.length !== 3) return "ACTIVE";
  const now = new Date();
  const istNow = new Date(now.getTime() + 330 * 60 * 1000);
  const expUtc = Date.UTC(expParts[0], expParts[1] - 1, expParts[2]);
  const todayUtc = Date.UTC(
    istNow.getUTCFullYear(),
    istNow.getUTCMonth(),
    istNow.getUTCDate(),
  );
  const diffDays = Math.round((expUtc - todayUtc) / (1000 * 60 * 60 * 24));
  const lead = Number(leadDaysStr || 30);
  if (diffDays < 0) return "EXPIRED";
  if (diffDays <= (isNaN(lead) ? 30 : lead)) return "EXPIRING";
  return "ACTIVE";
}

export function HistoricalBulkUploadModal({
  open,
  onOpenChange,
  token,
  clients,
  projects,
  onClientCreated,
  onUploadedSuccess,
}: HistoricalBulkUploadModalProps) {
  const [rows, setRows] = useState<PreviewRowItem[]>([]);
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);

  // Batch Apply-to-All controls
  const [batchClientId, setBatchClientId] = useState("");
  const [batchAuthority, setBatchAuthority] = useState("");
  const [batchLeadDays, setBatchLeadDays] = useState("30");

  // Quick Create Client inline sub-dialog
  const [quickClientModalOpen, setQuickClientModalOpen] = useState(false);
  const [targetRowKey, setTargetRowKey] = useState<string | null>(null);
  const [matchNamePattern, setMatchNamePattern] = useState("");
  const [creatingClient, setCreatingClient] = useState(false);
  const [quickClientForm, setQuickClientForm] = useState({
    name: "",
    email: "",
    phone: "",
    city: "",
  });

  const rowCounterRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !token) return;
    const selectedFiles = Array.from(fileList);
    setParsing(true);

    try {
      const fd = new FormData();
      selectedFiles.forEach((f) => fd.append("files", f));

      const res = await fetch(
        `${API_BASE_URL}/documents/historical-certificate/parse-preview`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
        },
      );

      const data = await res.json();
      if (!res.ok) {
        toast.error(data.message || "Failed to analyze certificate files.");
        return;
      }

      const parsedItems = Array.isArray(data.items) ? data.items : [];
      const newRows: PreviewRowItem[] = parsedItems.map(
        (item: Record<string, unknown>, idx: number) => {
          rowCounterRef.current += 1;
          const fileObj = selectedFiles[idx];
          return {
            rowKey: `hist-row-${rowCounterRef.current}`,
            file: fileObj,
            original_filename: String(item.original_filename || fileObj?.name || ""),
            file_size: Number(item.file_size || fileObj?.size || 0),
            valid: Boolean(item.valid),
            error: item.error ? String(item.error) : undefined,
            is_duplicate: Boolean(item.is_duplicate),
            certificate_name: String(item.certificate_name || ""),
            file_type: (item.file_type as "PDF" | "IMAGE" | "DOC") || "PDF",
            certificate_number: String(item.certificate_number || ""),
            certificate_type: String(item.certificate_type || "Safety Certificate"),
            issuing_authority: String(item.issuing_authority || ""),
            notification_lead_days: String(item.notification_lead_days ?? 30),
            client_id: String(item.client_id || ""),
            project_id: String(item.project_id || ""),
            detected_client_name: String(item.detected_client_name || ""),
            detected_project_name: String(item.detected_project_name || ""),
            client_match_status:
              (item.client_match_status as "MATCHED" | "NOT_FOUND" | "UNSPECIFIED") ||
              "UNSPECIFIED",
            issue_date: String(item.issue_date || ""),
            expiry_date: String(item.expiry_date || ""),
            notes: String(item.notes || ""),
            extraction_mode:
              (item.extraction_mode as "PDF_TEXT" | "SCANNED_OR_IMAGE" | "FILENAME_ONLY") ||
              "FILENAME_ONLY",
            is_scanned_fallback: Boolean(item.is_scanned_fallback),
            warnings: Array.isArray(item.warnings) ? item.warnings.map(String) : [],
          };
        },
      );

      setRows((prev) => [...prev, ...newRows]);
      toast.success(
        `Analyzed ${newRows.length} file${newRows.length === 1 ? "" : "s"} — review extracted details below.`,
      );
    } catch {
      toast.error("Network error while extracting certificate details.");
    } finally {
      setParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const updateRow = (rowKey: string, patch: Partial<PreviewRowItem>) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.rowKey !== rowKey) return r;
        const next = { ...r, ...patch };
        if (patch.client_id !== undefined) {
          if (patch.client_id) {
            next.client_match_status = "MATCHED";
            // Clear project_id if it belongs to another client
            const proj = projects.find((p) => p.id === next.project_id);
            if (proj && proj.client_id && proj.client_id !== patch.client_id) {
              next.project_id = "";
            }
          } else {
            next.client_match_status = next.detected_client_name
              ? "NOT_FOUND"
              : "UNSPECIFIED";
            next.project_id = "";
          }
        }
        return next;
      }),
    );
  };

  const removeRow = (rowKey: string) => {
    setRows((prev) => prev.filter((r) => r.rowKey !== rowKey));
  };

  const previewLocalFile = (file: File) => {
    const url = URL.createObjectURL(file);
    window.open(url, "_blank", "noopener,noreferrer");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const handleApplyBatchDefaults = () => {
    setRows((prev) =>
      prev.map((r) => ({
        ...r,
        ...(batchClientId
          ? { client_id: batchClientId, client_match_status: "MATCHED" as const }
          : {}),
        ...(batchAuthority.trim() ? { issuing_authority: batchAuthority.trim() } : {}),
        ...(batchLeadDays !== "" ? { notification_lead_days: batchLeadDays } : {}),
      })),
    );
    toast.success("Applied batch defaults to preview rows.");
  };

  const openQuickCreateClient = (row: PreviewRowItem) => {
    setTargetRowKey(row.rowKey);
    const detectedName = row.detected_client_name || "";
    setMatchNamePattern(detectedName.trim().toLowerCase());
    setQuickClientForm({
      name: detectedName,
      email: "",
      phone: "",
      city: "",
    });
    setQuickClientModalOpen(true);
  };

  const handleQuickCreateClientSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !quickClientForm.name.trim()) return;
    setCreatingClient(true);
    try {
      const payload: Record<string, string | boolean> = {
        name: quickClientForm.name.trim(),
        is_active: true,
      };
      if (quickClientForm.email.trim()) payload.email = quickClientForm.email.trim();
      if (quickClientForm.phone.trim()) payload.phone = quickClientForm.phone.trim();
      if (quickClientForm.city.trim()) payload.city = quickClientForm.city.trim();

      const res = await fetch(`${API_BASE_URL}/clients`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      const created = await res.json();
      if (!res.ok) {
        toast.error(created.message || "Failed to create client.");
        return;
      }

      onClientCreated({ id: created.id, name: created.name });

      // Link target row AND all other rows with same detected client name
      setRows((prev) =>
        prev.map((r) => {
          const sameDetected =
            matchNamePattern &&
            r.detected_client_name.trim().toLowerCase() === matchNamePattern;
          if (r.rowKey === targetRowKey || (sameDetected && !r.client_id)) {
            return {
              ...r,
              client_id: created.id,
              client_match_status: "MATCHED",
              warnings: r.warnings.filter((w) => !w.includes("was not found in the website")),
            };
          }
          return r;
        }),
      );

      toast.success(`Created client "${created.name}" and linked matching certificate(s).`);
      setQuickClientModalOpen(false);
    } catch {
      toast.error("Network error while creating client.");
    } finally {
      setCreatingClient(false);
    }
  };

  const handleCommitAll = async () => {
    if (!token) return;
    const validRows = rows.filter((r) => r.valid);
    if (validRows.length === 0) {
      toast.error("No valid certificate files to upload.");
      return;
    }

    for (const r of validRows) {
      if (!r.certificate_name.trim()) {
        toast.error(`Certificate Name is required for "${r.original_filename}".`);
        return;
      }
      if (r.issue_date && r.expiry_date && r.expiry_date < r.issue_date) {
        toast.error(
          `Expiry Date cannot be earlier than Issue Date for "${r.certificate_name}".`,
        );
        return;
      }
    }

    setCommitting(true);
    try {
      const fd = new FormData();
      const itemsPayload = validRows.map((r) => ({
        certificate_name: r.certificate_name.trim(),
        file_type: r.file_type,
        certificate_number: r.certificate_number.trim(),
        certificate_type: r.certificate_type.trim(),
        issuing_authority: r.issuing_authority.trim(),
        notification_lead_days: Number(r.notification_lead_days || 30),
        client_id: r.client_id,
        project_id: r.project_id,
        issue_date: r.issue_date,
        expiry_date: r.expiry_date,
        notes: r.notes,
      }));

      validRows.forEach((r) => fd.append("files", r.file));
      fd.append("items", JSON.stringify(itemsPayload));

      const res = await fetch(
        `${API_BASE_URL}/documents/historical-certificate/bulk`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
        },
      );

      const data = await res.json();
      if (!res.ok) {
        toast.error(data.message || "Bulk upload failed.");
        return;
      }

      const failedIndices = new Set<number>(
        (data.failed || []).map((f: { index: number }) => f.index),
      );

      if (data.succeeded_count > 0) {
        toast.success(
          `Uploaded ${data.succeeded_count} historical certificate${
            data.succeeded_count === 1 ? "" : "s"
          } & synced to Compliance!`,
        );
        onUploadedSuccess();
      }

      if (data.failed_count > 0) {
        const failedMap = new Map<number, string>(
          (data.failed || []).map((f: { index: number; error: string }) => [
            f.index,
            f.error,
          ]),
        );
        const remainingValid = validRows
          .filter((_, idx) => failedIndices.has(idx))
          .map((r, idx) => ({
            ...r,
            error: failedMap.get(idx) || "Upload failed",
          }));
        setRows(remainingValid);
        toast.error(
          `${data.failed_count} file(s) failed and remain in the preview list for correction.`,
        );
      } else {
        setRows([]);
        onOpenChange(false);
      }
    } catch {
      toast.error("Network error while committing historical certificates.");
    } finally {
      setCommitting(false);
    }
  };

  const validCount = rows.filter((r) => r.valid).length;
  const unresolvedCount = rows.filter(
    (r) => r.valid && r.client_match_status === "NOT_FOUND" && !r.client_id,
  ).length;

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!committing && !parsing) onOpenChange(nextOpen);
        }}
      >
        <DialogContent className="sm:max-w-[1120px] w-[96vw] bg-card border-border text-foreground shadow-2xl rounded-3xl max-h-[92vh] flex flex-col p-0 overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-emerald-500 via-teal-500 to-blue-600 shrink-0" />

          <div className="p-5 sm:p-6 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
            <div>
              <DialogTitle className="text-xl sm:text-2xl font-black flex items-center gap-2.5">
                <History className="w-6 h-6 text-emerald-600" />
                Smart Historical Certificate Upload (Single &amp; Bulk)
              </DialogTitle>
              <DialogDescription className="text-xs sm:text-sm text-muted-foreground mt-1">
                Upload 1 or multiple certificates (2022–2025+). Tier-1 extraction pre-fills certificate metadata from digital PDFs and detects missing clients before committing.
              </DialogDescription>
            </div>
            <div className="relative shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,image/*"
                onChange={(e) => handleFilesSelected(e.target.files)}
                className="hidden"
              />
              <Button
                type="button"
                disabled={parsing || committing}
                onClick={() => fileInputRef.current?.click()}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl gap-2 h-10 px-4"
              >
                {parsing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                {rows.length > 0 ? "Add More Files" : "Select 1 or Multiple Files"}
              </Button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
            {rows.length === 0 ? (
              <div
                onClick={() => !parsing && fileInputRef.current?.click()}
                className="border-2 border-dashed border-border hover:border-emerald-500/60 rounded-2xl p-12 text-center cursor-pointer transition-all bg-muted/10 hover:bg-emerald-500/5"
              >
                {parsing ? (
                  <div className="flex flex-col items-center gap-3">
                    <Loader2 className="w-10 h-10 animate-spin text-emerald-600" />
                    <p className="text-sm font-bold">Extracting certificate metadata...</p>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-3">
                    <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center">
                      <UploadCloud className="w-7 h-7" />
                    </div>
                    <div>
                      <p className="text-base font-bold text-foreground">
                        Click to choose 1 or multiple historical certificates (PDF / Image)
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">
                        Digital PDFs automatically extract Certificate Name, Number, Type, Authority, Issue/Expiry Dates &amp; Client/Project links into an editable preview list.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                {/* Batch Controls Bar */}
                <div className="rounded-2xl border border-border bg-muted/20 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      <Sparkles className="w-4 h-4 text-emerald-600" />
                      Batch Defaults (Apply to all rows if needed)
                    </div>
                    {unresolvedCount > 0 && (
                      <span className="text-xs font-bold text-amber-600 bg-amber-500/10 border border-amber-500/20 px-2.5 py-1 rounded-lg">
                        {unresolvedCount} row(s) detected a client not yet in the website
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                    <div className="space-y-1">
                      <Label className="text-[11px]">Link All to Client</Label>
                      <select
                        value={batchClientId}
                        onChange={(e) => setBatchClientId(e.target.value)}
                        className="w-full h-9 px-2.5 text-xs bg-background border border-border rounded-lg"
                      >
                        <option value="">-- Keep per row --</option>
                        {clients.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Issuing Authority</Label>
                      <Input
                        value={batchAuthority}
                        onChange={(e) => setBatchAuthority(e.target.value)}
                        placeholder="e.g. Global Safety Solution"
                        className="h-9 text-xs bg-background"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Lead Time (Days)</Label>
                      <Input
                        type="number"
                        min={0}
                        value={batchLeadDays}
                        onChange={(e) => setBatchLeadDays(e.target.value)}
                        className="h-9 text-xs font-mono bg-background"
                      />
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleApplyBatchDefaults}
                      className="h-9 text-xs font-bold"
                    >
                      Apply to All ({rows.length})
                    </Button>
                  </div>
                </div>

                {/* Editable Preview List */}
                <div className="space-y-4">
                  {rows.map((row, index) => {
                    const liveStatus = computeClientStatusPreview(
                      row.expiry_date,
                      row.notification_lead_days,
                    );
                    const filteredProjects = projects.filter(
                      (p) => !row.client_id || !p.client_id || p.client_id === row.client_id,
                    );
                    const needsClientCreation =
                      row.valid && !row.client_id && Boolean(row.detected_client_name);

                    return (
                      <div
                        key={row.rowKey}
                        className={cn(
                          "rounded-2xl border p-4 space-y-4 transition-all",
                          !row.valid || row.error
                            ? "border-rose-500/40 bg-rose-500/5"
                            : needsClientCreation
                              ? "border-amber-500/40 bg-amber-500/5"
                              : "border-border bg-background/60",
                        )}
                      >
                        {/* Row Header */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/60">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="text-xs font-black text-muted-foreground">
                              #{index + 1}
                            </span>
                            <span className="text-xs font-bold text-foreground truncate max-w-[260px]">
                              {row.original_filename}
                            </span>
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-muted text-muted-foreground">
                              {row.file_type} • {(row.file_size / 1024).toFixed(0)} KB
                            </span>
                            <span
                              className={cn(
                                "text-[10px] font-bold uppercase px-2 py-0.5 rounded border",
                                liveStatus === "ACTIVE"
                                  ? "bg-emerald-500/10 text-emerald-600 border-emerald-500/20"
                                  : liveStatus === "EXPIRING"
                                    ? "bg-amber-500/10 text-amber-600 border-amber-500/20"
                                    : "bg-rose-500/10 text-rose-600 border-rose-500/20",
                              )}
                            >
                              {liveStatus}
                            </span>
                            {row.extraction_mode === "PDF_TEXT" ? (
                              <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-blue-500/10 text-blue-600">
                                Auto-Extracted PDF
                              </span>
                            ) : (
                              <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-500/10 text-amber-600">
                                Manual Verify ({row.file_type})
                              </span>
                            )}
                            {row.is_duplicate && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-rose-500/10 text-rose-600 border border-rose-500/20">
                                Possible Duplicate No.
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => previewLocalFile(row.file)}
                              className="h-7 px-2.5 text-[11px]"
                            >
                              <Eye className="w-3.5 h-3.5 mr-1" /> Preview File
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => removeRow(row.rowKey)}
                              className="h-7 px-2 text-rose-600 hover:bg-rose-500/10"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </div>

                        {row.error && (
                          <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-600 font-semibold flex items-center gap-2">
                            <AlertTriangle className="w-4 h-4 shrink-0" />
                            {row.error}
                          </div>
                        )}

                        {needsClientCreation && (
                          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-400 font-semibold">
                              <Building2 className="w-4 h-4 shrink-0" />
                              <span>
                                Client not available on website:{" "}
                                <strong>&ldquo;{row.detected_client_name}&rdquo;</strong>. Want to create this client now?
                              </span>
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => openQuickCreateClient(row)}
                              className="bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold h-8 px-3 shrink-0"
                            >
                              <UserPlus className="w-3.5 h-3.5 mr-1.5" /> Create Client
                            </Button>
                          </div>
                        )}

                        {row.valid && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                            <div className="space-y-1 lg:col-span-2">
                              <Label className="text-[11px]">Certificate Name *</Label>
                              <Input
                                value={row.certificate_name}
                                onChange={(e) =>
                                  updateRow(row.rowKey, { certificate_name: e.target.value })
                                }
                                placeholder="Certificate title"
                                className="h-9 text-xs bg-background"
                              />
                            </div>

                            <div className="space-y-1">
                              <Label className="text-[11px]">File Type</Label>
                              <select
                                value={row.file_type}
                                onChange={(e) =>
                                  updateRow(row.rowKey, {
                                    file_type: e.target.value as "PDF" | "IMAGE" | "DOC",
                                  })
                                }
                                className="w-full h-9 px-2.5 text-xs bg-background border border-border rounded-lg"
                              >
                                <option value="PDF">PDF</option>
                                <option value="IMAGE">IMAGE</option>
                                <option value="DOC">DOC</option>
                              </select>
                            </div>

                            <div className="space-y-1">
                              <Label className="text-[11px]">Certificate Number</Label>
                              <Input
                                value={row.certificate_number}
                                onChange={(e) =>
                                  updateRow(row.rowKey, { certificate_number: e.target.value })
                                }
                                placeholder="e.g. GSS/2023/0142"
                                className="h-9 text-xs font-mono bg-background"
                              />
                            </div>

                            <div className="space-y-1">
                              <Label className="text-[11px]">Certificate Type</Label>
                              <Input
                                value={row.certificate_type}
                                onChange={(e) =>
                                  updateRow(row.rowKey, { certificate_type: e.target.value })
                                }
                                placeholder="TPI Lifting / Fire NOC"
                                className="h-9 text-xs bg-background"
                              />
                            </div>

                            <div className="space-y-1">
                              <Label className="text-[11px]">Issuing Authority</Label>
                              <Input
                                value={row.issuing_authority}
                                onChange={(e) =>
                                  updateRow(row.rowKey, { issuing_authority: e.target.value })
                                }
                                placeholder="Authority / Agency"
                                className="h-9 text-xs bg-background"
                              />
                            </div>

                            <div className="space-y-1">
                              <Label className="text-[11px]">Lead Time (Days)</Label>
                              <Input
                                type="number"
                                min={0}
                                value={row.notification_lead_days}
                                onChange={(e) =>
                                  updateRow(row.rowKey, {
                                    notification_lead_days: e.target.value,
                                  })
                                }
                                className="h-9 text-xs font-mono bg-background"
                              />
                            </div>

                            <div className="space-y-1">
                              <Label className="text-[11px] flex items-center justify-between">
                                <span>Link to Client</span>
                                {!row.client_id && (
                                  <button
                                    type="button"
                                    onClick={() => openQuickCreateClient(row)}
                                    className="text-[10px] text-emerald-600 font-bold hover:underline"
                                  >
                                    + New
                                  </button>
                                )}
                              </Label>
                              <select
                                value={row.client_id}
                                onChange={(e) =>
                                  updateRow(row.rowKey, { client_id: e.target.value })
                                }
                                className="w-full h-9 px-2.5 text-xs bg-background border border-border rounded-lg"
                              >
                                <option value="">None (Unlinked / Internal)</option>
                                {clients.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="space-y-1">
                              <Label className="text-[11px]">Link to Project</Label>
                              <select
                                value={row.project_id}
                                onChange={(e) =>
                                  updateRow(row.rowKey, { project_id: e.target.value })
                                }
                                className="w-full h-9 px-2.5 text-xs bg-background border border-border rounded-lg"
                              >
                                <option value="">None / General</option>
                                {filteredProjects.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="space-y-1 grid grid-cols-2 gap-2">
                              <div className="space-y-1">
                                <Label className="text-[11px]">Issue Date</Label>
                                <Input
                                  type="date"
                                  value={row.issue_date}
                                  onChange={(e) =>
                                    updateRow(row.rowKey, { issue_date: e.target.value })
                                  }
                                  className="h-9 text-xs bg-background px-2"
                                />
                              </div>
                              <div className="space-y-1">
                                <Label className="text-[11px]">Expiry Date</Label>
                                <Input
                                  type="date"
                                  value={row.expiry_date}
                                  onChange={(e) =>
                                    updateRow(row.rowKey, { expiry_date: e.target.value })
                                  }
                                  className="h-9 text-xs bg-background px-2"
                                />
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          <DialogFooter className="p-4 sm:p-6 border-t border-border bg-muted/20 flex items-center justify-between gap-3 shrink-0">
            <div className="text-xs text-muted-foreground">
              {rows.length > 0 ? (
                <>
                  Ready to upload <strong>{validCount}</strong> certificate(s) with automatic Compliance sync.
                </>
              ) : (
                "Supports single or batch historical certificate import."
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={committing || parsing}
                onClick={() => onOpenChange(false)}
                className="rounded-xl text-xs font-bold"
              >
                Close
              </Button>
              {validCount > 0 && (
                <Button
                  type="button"
                  disabled={committing || parsing}
                  onClick={handleCommitAll}
                  className="bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold px-5 gap-2"
                >
                  {committing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  {committing
                    ? "Uploading & Syncing..."
                    : `Upload & Sync (${validCount})`}
                </Button>
              )}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Inline Quick Create Client Dialog */}
      <Dialog open={quickClientModalOpen} onOpenChange={setQuickClientModalOpen}>
        <DialogContent className="sm:max-w-[440px] bg-card border-border text-foreground rounded-2xl shadow-2xl p-6">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-emerald-600" /> Quick Create Missing Client
            </DialogTitle>
            <DialogDescription className="text-xs">
              Create this historical client in the registry and link matching certificates immediately without losing your preview list.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleQuickCreateClientSubmit} className="space-y-4 mt-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Client / Organization Name *</Label>
              <Input
                required
                value={quickClientForm.name}
                onChange={(e) =>
                  setQuickClientForm({ ...quickClientForm, name: e.target.value })
                }
                placeholder="e.g. ABC Infrastructure Pvt Ltd"
                className="h-10 bg-background"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Email (For Renewal Alerts)</Label>
                <Input
                  type="email"
                  value={quickClientForm.email}
                  onChange={(e) =>
                    setQuickClientForm({ ...quickClientForm, email: e.target.value })
                  }
                  placeholder="safety@client.com"
                  className="h-10 bg-background"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Phone</Label>
                <Input
                  value={quickClientForm.phone}
                  onChange={(e) =>
                    setQuickClientForm({ ...quickClientForm, phone: e.target.value })
                  }
                  placeholder="+91 98..."
                  className="h-10 bg-background"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">City / Location</Label>
              <Input
                value={quickClientForm.city}
                onChange={(e) =>
                  setQuickClientForm({ ...quickClientForm, city: e.target.value })
                }
                placeholder="e.g. Jamshedpur"
                className="h-10 bg-background"
              />
            </div>
            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setQuickClientModalOpen(false)}
                className="rounded-xl text-xs"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={creatingClient}
                className="bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold gap-1.5"
              >
                {creatingClient && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Create &amp; Link Client
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
