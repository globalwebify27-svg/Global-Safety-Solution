"use client";

import { useEffect, useState, Suspense } from "react";
import { useAuthStore } from "@/store/auth";
import { API_BASE_URL } from "@/lib/config";
import { Button } from "@/components/ui/button";
import { 
  FileSpreadsheet, 
  Plus, 
  Search, 
  Filter, 
  FileText, 
  Download,
  Eye,
  Clock,
  CheckCircle2,
  AlertCircle,
  MoreVertical,
  Trash2,
  Calculator,
  User,
  Hash,
  Banknote,
  Mail,
  RefreshCw
} from "lucide-react";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { 
  DropdownMenu, 
  DropdownMenuContent, 
  DropdownMenuItem, 
  DropdownMenuTrigger 
} from "@/components/ui/dropdown-menu";
import { useSearchParams, useRouter } from "next/navigation";
import { toast } from "sonner";
import dynamic from "next/dynamic";
import { numberToWords } from "@/lib/numberToWords";
import {
  QuotationTerms,
  buildQuotationTermRows,
  getDefaultQuotationTerms,
  parseQuotationTermsFromNotes,
} from "@/lib/quotation-terms";

const RichTextEditor = dynamic(() => import("@/components/RichTextEditor"), { ssr: false });

interface QuoteItem {
  description: string;
  quantity: number;
  unit_price: number;
  uom?: string;
}

interface Quotation {
  id: string;
  quote_number: string;
  total_amount: number;
  status: string;
  date: string;
  lead_id?: string;
  client_id?: string;
  lead?: { company_name: string };
  client?: { name: string };
}

function QuotationsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const leadIdFromQuery = searchParams.get("leadId");

  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [leads, setLeads] = useState<any[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [openView, setOpenView] = useState(false);
  const [selectedQuote, setSelectedQuote] = useState<any>(null);
  const [downloadingQuoteId, setDownloadingQuoteId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const { token, user } = useAuthStore();
  const roleName = user?.roles?.[0]?.role?.name || "";
  const designation = (user?.designation || "").toUpperCase();
  const isClient = roleName === "CLIENT" || designation.includes("CLIENT");

  const [editMode, setEditMode] = useState(false);
  const [editQuoteId, setEditQuoteId] = useState<string | null>(null);
  const [reviseSourceQuoteId, setReviseSourceQuoteId] = useState<string | null>(null);
  const [reviseSourceQuoteNo, setReviseSourceQuoteNo] = useState<string | null>(null);
  const [orgSettings, setOrgSettings] = useState<{
    company_name?: string;
    address?: string;
    gst_number?: string;
    website?: string;
    bank_account_holder?: string;
    bank_name?: string;
    bank_branch?: string;
    bank_account_number?: string;
    bank_ifsc_code?: string;
  }>({});

  const createInitialFormData = () => ({
    lead_id: "",
    client_id: "",
    notes: "",
    billing_address: "",
    apply_gst: true,
    discount_type: "flat", // "flat" or "percent"
    discount_value: 0,
    quote_number: "",
    date: "",
    items: [{ description: "", quantity: 1, unit_price: 0, uom: "NOS" }] as QuoteItem[],
    terms_conditions: getDefaultQuotationTerms(true),
  });

  const [formData, setFormData] = useState(createInitialFormData);

  const calculateDiscountAmount = () => {
    const subtotal = calculateTotal();
    if (formData.discount_type === 'percent') {
      return (subtotal * (formData.discount_value || 0)) / 100;
    }
    return formData.discount_value || 0;
  };

  const buildSuggestedRevisedQuoteNumber = (originalQuoteNo: string) => {
    const clean = (originalQuoteNo || "").trim();
    if (!clean) return "";
    const existingSet = new Set(quotations.map((q) => (q.quote_number || "").trim().toUpperCase()));

    const makeCandidate = (revNum: number) => {
      if (/\/REV\d*-QUOT\//i.test(clean)) {
        return clean.replace(/\/REV\d*-QUOT\//i, `/REV${revNum}-QUOT/`);
      }
      if (/\/QUOT\//i.test(clean)) {
        return clean.replace(/\/QUOT\//i, revNum === 1 ? `/REV-QUOT/` : `/REV${revNum}-QUOT/`);
      }
      const base = clean.replace(/-REV\d*$/i, "");
      return `${base}-REV${revNum}`;
    };

    for (let rev = 1; rev <= 50; rev++) {
      const candidate = makeCandidate(rev);
      if (!existingSet.has(candidate.toUpperCase())) {
        return candidate;
      }
    }
    return "";
  };

  const mapQuoteToFormData = (
    quote: any,
    overrides?: { quote_number?: string; date?: string },
  ) => {
    const items = Array.isArray(quote.items) ? quote.items : [];
    const totalItemsAmount = items.reduce(
      (acc: number, item: any) => acc + Number(item.quantity) * Number(item.unit_price),
      0,
    );
    const savedDiscount = Number(quote.discount) || 0;

    let discountType = "flat";
    let discountValue = savedDiscount;

    if (savedDiscount > 0 && totalItemsAmount > 0) {
      const calculatedPct = Math.round((savedDiscount / totalItemsAmount) * 100);
      if (Math.abs((totalItemsAmount * calculatedPct) / 100 - savedDiscount) < 0.01) {
        discountType = "percent";
        discountValue = calculatedPct;
      }
    }

    const applyGst = Number(quote.tax_amount) > 0;
    const parsedTerms: QuotationTerms | null =
      quote.terms_conditions || parseQuotationTermsFromNotes(quote.notes);

    const resolvedTerms: QuotationTerms = parsedTerms
      ? {
          ...getDefaultQuotationTerms(applyGst),
          ...parsedTerms,
          additional_notes: parsedTerms.additional_notes || "",
        }
      : {
          ...getDefaultQuotationTerms(applyGst),
          additional_notes: quote.notes || "",
        };

    return {
      lead_id: quote.lead_id || "",
      client_id: quote.client_id || "",
      notes: quote.notes || "",
      billing_address: quote.billing_address || "",
      apply_gst: applyGst,
      discount_type: discountType,
      discount_value: discountValue,
      quote_number: overrides?.quote_number !== undefined ? overrides.quote_number : quote.quote_number || "",
      date:
        overrides?.date !== undefined
          ? overrides.date
          : quote.date
            ? String(quote.date).split("T")[0]
            : "",
      items:
        items.length > 0
          ? items.map((item: any) => ({
              description: item.description,
              quantity: item.quantity,
              unit_price: Number(item.unit_price),
              uom: item.uom || "NOS",
            }))
          : [{ description: "", quantity: 1, unit_price: 0, uom: "NOS" }],
      terms_conditions: resolvedTerms,
    };
  };

  const handleEditQuotation = (quote: any) => {
    setReviseSourceQuoteId(null);
    setReviseSourceQuoteNo(null);
    setEditMode(true);
    setEditQuoteId(quote.id);
    setFormData(mapQuoteToFormData(quote));
    setOpen(true);
  };

  const handleReviseQuotation = (quote: any) => {
    setEditMode(false);
    setEditQuoteId(null);
    setReviseSourceQuoteId(quote.id);
    setReviseSourceQuoteNo(quote.quote_number || null);
    const todayIso = new Date().toISOString().split("T")[0];
    const suggestedNo = buildSuggestedRevisedQuoteNumber(quote.quote_number || "");
    setFormData(
      mapQuoteToFormData(quote, {
        quote_number: suggestedNo,
        date: todayIso,
      }),
    );
    setOpen(true);
  };

  useEffect(() => {
    fetchData();
  }, [token]);

  // Handle leadId from query parameter
  useEffect(() => {
    if (leadIdFromQuery) {
      setFormData(prev => ({ ...prev, lead_id: leadIdFromQuery }));
      setOpen(true);
    }
  }, [leadIdFromQuery]);

  const fetchData = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const [qRes, lRes, cRes, sRes] = await Promise.all([
        fetch(`${API_BASE_URL}/quotations`, { headers: { Authorization: `Bearer ${token}` } }),
        fetch(`${API_BASE_URL}/leads`, { headers: { Authorization: `Bearer ${token}` } }),
        fetch(`${API_BASE_URL}/clients`, { headers: { Authorization: `Bearer ${token}` } }),
        fetch(`${API_BASE_URL}/settings`, { headers: { Authorization: `Bearer ${token}` } }),
      ]);
      const [qData, lData, cData, sData] = await Promise.all([
        qRes.json(),
        lRes.json(),
        cRes.json(),
        sRes.ok ? sRes.json().catch(() => ({})) : Promise.resolve({}),
      ]);
      if (Array.isArray(qData)) setQuotations(qData);
      if (Array.isArray(lData)) setLeads(lData);
      if (Array.isArray(cData)) setClients(cData);
      if (sData && typeof sData === "object") setOrgSettings(sData);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const addItem = () => {
    setFormData({
      ...formData,
      items: [...formData.items, { description: "", quantity: 1, unit_price: 0, uom: "NOS" }]
    });
  };

  const removeItem = (index: number) => {
    setFormData({
      ...formData,
      items: formData.items.filter((_, i) => i !== index)
    });
  };

  const updateItem = (index: number, field: keyof QuoteItem, value: string) => {
    const newItems = [...formData.items];
    const item = newItems[index];
    
    let parsedValue: any = value;
    if (field === 'quantity') parsedValue = parseInt(value) || 0;
    if (field === 'unit_price') parsedValue = parseFloat(value) || 0;
    
    newItems[index] = { ...item, [field]: field === 'description' || field === 'uom' ? value : parsedValue };
    setFormData({ ...formData, items: newItems });
  };

  const calculateTotal = () => {
    return formData.items.reduce((acc, item) => acc + (item.quantity * item.unit_price), 0);
  };

  const handleUpdateStatus = async (id: string, status: string) => {
    if (!token) return;
    const url = `${API_BASE_URL}/quotations/${id}/status`;
    console.log(`[DEBUG] Attempting status update: ${url} -> ${status}`);
    
    try {
      const res = await fetch(url, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ status })
      });

      if (res.ok) {
        toast.success(`Quotation marked as ${status.toLowerCase()}`);
        fetchData();
      } else {
        const errText = await res.text();
        console.error(`[ERROR] Server returned ${res.status}:`, errText);
        toast.error(`Server error: ${res.status}`);
      }
    } catch (e) {
      console.error("[FETCH ERROR] Failed to connect to backend:", e);
      toast.error("Network error: Backend unreachable. Ensure the NestJS server is running on port 3001.");
    }
  };

  const handleDeleteQuotation = async (id: string) => {
    if (!token || !confirm("Are you sure you want to delete this draft?")) return;
    try {
      const res = await fetch(`${API_BASE_URL}/quotations/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        toast.success("Draft deleted successfully");
        fetchData();
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleSendProposal = async (id: string) => {
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE_URL}/quotations/${id}/send-proposal`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const data = await res.json();
      if (res.ok) {
        toast.success(data.message || "Proposal email sent successfully!");
        fetchData();
      } else {
        toast.error(data.message || "Failed to send proposal email.");
      }
    } catch {
      toast.error("Error connecting to email service");
    }
  };

  const handleDownload = async (quote: Quotation, preview: boolean = false) => {
    if (!token) {
      toast.error("Please log in again to access quotation PDFs.");
      return;
    }

    setDownloadingQuoteId(quote.id);
    try {
      const res = await fetch(
        `${API_BASE_URL}/quotations/${quote.id}/pdf${preview ? "?view=true" : ""}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      );

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast.error(err.message || "Failed to generate quotation PDF.");
        return;
      }

      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      if (preview) {
        window.open(blobUrl, "_blank", "noopener,noreferrer");
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
      } else {
        const link = document.createElement("a");
        link.href = blobUrl;
        const safeQuoteNo = (quote.quote_number || "Quotation").replace(/[\/\\:*?"<>|\s]+/g, "-");
        link.download = `Quotation-${safeQuoteNo}.pdf`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
      }
    } catch {
      toast.error("Network error while generating quotation PDF.");
    } finally {
      setDownloadingQuoteId(null);
    }
  };

  const handleViewDetails = (quote: any) => {
    setSelectedQuote(quote);
    setOpenView(true);
  };

  const handleConvertQuotation = async (quote: any) => {
    if (!token || submitting) return;
    
    // Check if quote is sent or accepted
    if (quote.status === 'DRAFT') {
      toast.error("Please mark the quotation as SENT before converting.");
      return;
    }

    const isLeadConversion = !!quote.lead_id;
    const confirmMessage = isLeadConversion 
      ? "This will mark the quotation as ACCEPTED, automatically convert the lead to a client, and generate a Project/Invoice. Proceed?"
      : "This will mark the quotation as ACCEPTED and automatically generate a Project and an Invoice for this client. Proceed?";

    if (!confirm(confirmMessage)) return;

    setSubmitting(true);
    try {
      const res = await fetch(`${API_BASE_URL}/quotations/${quote.id}/convert`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        }
      });

      if (res.ok) {
        toast.success("Success! Operations Project and Invoice generated.");
        fetchData();
        router.push("/dashboard/operations");
      } else {
        const err = await res.json();
        toast.error(err.message || "Failed to finalize project conversion. Please check system logs.");
      }
    } catch (e) {
      toast.error("Network error.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateQuotation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || submitting) return;
    if (!formData.lead_id && !formData.client_id) {
      toast.error("Please select either a Lead or an Existing Client.");
      return;
    }
    setSubmitting(true);

    const payload = {
      lead_id: formData.lead_id || undefined,
      client_id: formData.client_id || undefined,
      notes: formData.terms_conditions?.additional_notes || formData.notes,
      terms_conditions: formData.terms_conditions,
      billing_address: formData.billing_address,
      apply_gst: formData.apply_gst,
      discount: calculateDiscountAmount(),
      quote_number: formData.quote_number || undefined,
      date: formData.date || undefined,
      items: formData.items
    };

    try {
      const isRevising = Boolean(reviseSourceQuoteId);
      const url = editMode
        ? `${API_BASE_URL}/quotations/${editQuoteId}`
        : isRevising
          ? `${API_BASE_URL}/quotations/${reviseSourceQuoteId}/revise`
          : `${API_BASE_URL}/quotations`;
      const method = editMode ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        setOpen(false);
        setFormData(createInitialFormData());
        setEditMode(false);
        setEditQuoteId(null);
        setReviseSourceQuoteId(null);
        setReviseSourceQuoteNo(null);
        toast.success(
          editMode
            ? "Proposal updated successfully!"
            : isRevising
              ? "Revised quotation created! Previous quotation marked as REVISED."
              : "Quotation generated successfully!",
        );
        fetchData();
      } else {
        const errData = await res.json().catch(() => ({}));
        const errMsg = errData.message 
          ? (Array.isArray(errData.message) ? errData.message.join(", ") : errData.message)
          : (editMode ? "Failed to update quotation." : isRevising ? "Failed to create revised quotation." : "Failed to generate quotation.");
        toast.error(errMsg);
      }
    } catch (e) {
      toast.error("Network error occurred.");
      console.error(e);
    } finally {
      setSubmitting(false);
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'DRAFT': return 'bg-muted text-muted-foreground ring-border';
      case 'SENT': return 'bg-blue-500/10 text-blue-600 dark:text-blue-400 ring-blue-500/20';
      case 'REVISED': return 'bg-amber-500/10 text-amber-600 dark:text-amber-400 ring-amber-500/20';
      case 'ACCEPTED': return 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 ring-emerald-500/20';
      case 'REJECTED': return 'bg-rose-500/10 text-rose-600 dark:text-rose-400 ring-rose-500/20';
      default: return 'bg-muted text-muted-foreground ring-border';
    }
  };

  return (
    <div className="space-y-8 pb-10">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-1">
          <h1 className="text-3xl lg:text-4xl font-black tracking-tight bg-clip-text text-transparent bg-gradient-to-r from-emerald-600 via-teal-500 to-blue-600">
            Quotation Hub
          </h1>
          <p className="text-muted-foreground font-medium text-sm lg:text-base">Generate and manage professional business proposals with ease.</p>
        </div>

        {!isClient && (
          <Dialog open={open} onOpenChange={(isOpen) => {
            setOpen(isOpen);
            if (!isOpen) {
              setFormData(createInitialFormData());
              setEditMode(false);
              setEditQuoteId(null);
              setReviseSourceQuoteId(null);
              setReviseSourceQuoteNo(null);
            }
          }}>
            <DialogTrigger render={<Button className="inline-flex items-center justify-center rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold shadow-xl shadow-emerald-500/20 px-8 h-12 transition-all active:scale-95 text-sm lg:text-base border-0" />}>
              <Plus className="w-5 h-5 mr-2" /> Draft New Proposal
            </DialogTrigger>
            <DialogContent className="sm:max-w-[800px] bg-card border-border text-foreground max-h-[90vh] overflow-y-auto rounded-[2rem]">
              <DialogHeader>
                <DialogTitle className="text-2xl font-bold">
                  {editMode
                    ? "Edit Professional Proposal"
                    : reviseSourceQuoteId
                      ? "Create Revised Quotation"
                      : "Create Professional Quotation"}
                </DialogTitle>
                <DialogDescription className="text-muted-foreground">
                  {reviseSourceQuoteId
                    ? `Pre-filled from ${reviseSourceQuoteNo || "previous quotation"}. Adjust rates or terms and save as a new revision.`
                    : "Define scope, pricing, terms, and commercial discounts for the client."}
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleCreateQuotation} className="space-y-6 mt-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <Label className="text-foreground/80">Select Lead / Opportunity</Label>
                    <select 
                      className="w-full bg-background border border-border rounded-xl h-11 px-3 text-sm focus:ring-2 focus:ring-emerald-500 text-foreground"
                      value={formData.lead_id}
                      onChange={(e) => {
                        setFormData({...formData, lead_id: e.target.value, client_id: "", billing_address: ""});
                      }}
                      disabled={!!formData.client_id}
                    >
                      <option value="">Choose an active lead...</option>
                      {leads.map(lead => (
                        <option key={lead.id} value={lead.id}>{lead.company_name} ({lead.contact_person})</option>
                      ))}
                    </select>
                  </div>
  
                  <div className="flex items-center justify-center pt-6 text-muted-foreground font-black text-xs">OR</div>
  
                  <div className="space-y-2">
                    <Label className="text-foreground/80">Select Existing Client</Label>
                    <select 
                      className="w-full bg-background border border-border rounded-xl h-11 px-3 text-sm focus:ring-2 focus:ring-emerald-500 text-foreground"
                      value={formData.client_id}
                      onChange={(e) => {
                        const cid = e.target.value;
                        const client = clients.find(c => c.id === cid);
                        let addr = "";
                        if (client) {
                          const parts = [
                            client.billing_address,
                            client.city,
                            client.state,
                            client.country,
                            client.pincode
                          ].filter(Boolean);
                          addr = parts.join(", ");
                        }
                        setFormData({...formData, client_id: cid, lead_id: "", billing_address: addr});
                      }}
                      disabled={!!formData.lead_id}
                    >
                      <option value="">Choose registered client...</option>
                      {clients.map(client => (
                        <option key={client.id} value={client.id}>{client.name}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <Label className="text-foreground/80">Billing Address</Label>
                    {(() => {
                      const selectedClient = clients.find(c => c.id === formData.client_id);
                      const savedAddresses = Array.isArray(selectedClient?.addresses) ? selectedClient.addresses : [];
                      if (savedAddresses.length <= 1) return null;
                      return (
                        <select
                          className="bg-background border border-border rounded-lg h-8 px-2.5 text-xs text-foreground"
                          value=""
                          onChange={(e) => {
                            const chosen = savedAddresses.find((a: any) => a.id === e.target.value);
                            if (!chosen) return;
                            const formatted = [
                              chosen.address_line,
                              chosen.city,
                              chosen.state,
                              chosen.country,
                              chosen.pincode,
                            ].filter(Boolean).join(", ");
                            setFormData({ ...formData, billing_address: formatted });
                          }}
                        >
                          <option value="">Switch saved client address...</option>
                          {savedAddresses.map((a: any) => (
                            <option key={a.id} value={a.id}>
                              {a.label || "Address"}{a.is_primary ? " (Primary)" : ""} - {[a.address_line, a.city].filter(Boolean).join(", ")}
                            </option>
                          ))}
                        </select>
                      );
                    })()}
                  </div>
                  <textarea 
                    placeholder="Enter client billing address..."
                    className="w-full bg-background border border-border rounded-xl p-3 text-sm focus:ring-2 focus:ring-emerald-500 text-foreground min-h-[80px]"
                    value={formData.billing_address}
                    onChange={(e) => setFormData({...formData, billing_address: e.target.value})}
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <Label className="text-foreground/80 font-bold text-xs uppercase tracking-wider">Quotation Number (Optional)</Label>
                    <Input 
                      placeholder="e.g. QT-2026-0001 (Leave empty to auto-generate)"
                      className="w-full bg-background border-border text-foreground h-11 text-sm rounded-xl"
                      value={formData.quote_number || ""}
                      onChange={(e) => setFormData({...formData, quote_number: e.target.value})}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label className="text-foreground/80 font-bold text-xs uppercase tracking-wider">Quotation Date (Optional)</Label>
                    <Input 
                      type="date"
                      className="w-full bg-background border-border text-foreground h-11 text-sm rounded-xl"
                      value={formData.date || ""}
                      onChange={(e) => setFormData({...formData, date: e.target.value})}
                    />
                  </div>
                </div>
  
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <Label className="text-lg font-bold text-foreground">Line Items</Label>
                  </div>
                  
                  <div className="space-y-3">
                    {formData.items.map((item, idx) => (
                      <div key={idx} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end bg-muted/50 p-4 rounded-2xl border border-border group relative">
                        <div className="absolute -top-2 -left-1 bg-emerald-600 text-white text-[10px] font-black rounded-full w-5 h-5 flex items-center justify-center shadow">{idx + 1}</div>
                        <div className="col-span-1 md:col-span-5 space-y-1.5">
                          <Label className="text-[10px] uppercase font-black text-muted-foreground">Description</Label>
                          <Input 
                            value={item.description}
                            onChange={(e) => updateItem(idx, 'description', e.target.value)}
                            placeholder="Safety Audit, Training, etc."
                            className="bg-background border-border h-10 text-sm rounded-lg text-foreground placeholder:text-muted-foreground/50"
                            required
                          />
                        </div>
                        <div className="col-span-1 md:col-span-2 space-y-1.5">
                          <Label className="text-[10px] uppercase font-black text-muted-foreground">Qty</Label>
                          <Input 
                            type="number"
                            value={item.quantity === 0 ? "" : item.quantity.toString()}
                            onChange={(e) => updateItem(idx, 'quantity', e.target.value)}
                            className="bg-background border-border h-10 text-sm rounded-lg text-foreground"
                            required
                          />
                        </div>
                        <div className="col-span-1 md:col-span-2 space-y-1.5">
                          <Label className="text-[10px] uppercase font-black text-muted-foreground">UOM</Label>
                          <Input 
                            value={item.uom || ""}
                            onChange={(e) => updateItem(idx, 'uom', e.target.value)}
                            placeholder="e.g. PCS, Nos"
                            className="bg-background border-border h-10 text-sm rounded-lg text-foreground"
                            required
                          />
                        </div>
                        <div className="col-span-1 md:col-span-2 space-y-1.5">
                          <Label className="text-[10px] uppercase font-black text-muted-foreground">Rate (₹)</Label>
                          <Input 
                            type="number"
                            value={item.unit_price === 0 ? "" : item.unit_price.toString()}
                            onChange={(e) => updateItem(idx, 'unit_price', e.target.value)}
                            className="bg-background border-border h-10 text-sm rounded-lg text-foreground"
                            required
                          />
                        </div>
                        <div className="col-span-1 flex justify-end md:justify-center pb-2">
                          <Button type="button" onClick={() => removeItem(idx)} variant="ghost" size="icon" className="text-destructive hover:text-destructive hover:bg-destructive/10 h-8 w-8 rounded-lg">
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
  
                  <div className="flex justify-start">
                    <Button type="button" onClick={addItem} variant="ghost" size="sm" className="text-emerald-600 hover:text-emerald-500 hover:bg-emerald-500/10 font-bold rounded-xl h-9 px-3">
                      <Plus className="w-4 h-4 mr-1" /> Add Item Row
                    </Button>
                  </div>
                </div>
  
                {/* Structured Terms & Conditions */}
                <div className="space-y-4 rounded-2xl border border-border bg-muted/20 p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <Label className="text-base font-bold text-foreground">Terms &amp; Conditions</Label>
                      <p className="text-[11px] text-muted-foreground">
                        Auto-populated standard terms. Edit any field to customize this quotation.
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setFormData({
                          ...formData,
                          terms_conditions: {
                            ...getDefaultQuotationTerms(formData.apply_gst),
                            additional_notes: formData.terms_conditions.additional_notes || "",
                          },
                        })
                      }
                      className="text-xs font-bold text-emerald-600 hover:text-emerald-500 hover:bg-emerald-500/10 h-8 px-3 rounded-lg"
                    >
                      Reset Defaults
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold text-foreground/80">
                        {orgSettings.gst_number ? `GST (${orgSettings.gst_number})` : "GST"}
                      </Label>
                      <Input
                        value={formData.terms_conditions.gst}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            terms_conditions: { ...formData.terms_conditions, gst: e.target.value },
                          })
                        }
                        placeholder="e.g. 18% Excluding"
                        className="bg-background border-border h-10 text-sm rounded-xl text-foreground"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold text-foreground/80">Quotation Validity</Label>
                      <Input
                        value={formData.terms_conditions.validity}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            terms_conditions: { ...formData.terms_conditions, validity: e.target.value },
                          })
                        }
                        placeholder="e.g. 30 days"
                        className="bg-background border-border h-10 text-sm rounded-xl text-foreground"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold text-foreground/80">Visit Charges</Label>
                      <Input
                        value={formData.terms_conditions.visit_charges}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            terms_conditions: { ...formData.terms_conditions, visit_charges: e.target.value },
                          })
                        }
                        placeholder="e.g. Added"
                        className="bg-background border-border h-10 text-sm rounded-xl text-foreground"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold text-foreground/80">Arrangement</Label>
                      <Input
                        value={formData.terms_conditions.arrangement}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            terms_conditions: { ...formData.terms_conditions, arrangement: e.target.value },
                          })
                        }
                        placeholder="e.g. NA."
                        className="bg-background border-border h-10 text-sm rounded-xl text-foreground"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold text-foreground/80">Completion of Work</Label>
                      <Input
                        value={formData.terms_conditions.completion_of_work}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            terms_conditions: { ...formData.terms_conditions, completion_of_work: e.target.value },
                          })
                        }
                        placeholder="e.g. Within 30 working days after issue of PO/WO."
                        className="bg-background border-border h-10 text-sm rounded-xl text-foreground"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold text-foreground/80">Vendor Code</Label>
                      <Input
                        value={formData.terms_conditions.vendor_code}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            terms_conditions: { ...formData.terms_conditions, vendor_code: e.target.value },
                          })
                        }
                        placeholder="e.g. NA"
                        className="bg-background border-border h-10 text-sm rounded-xl text-foreground"
                      />
                    </div>

                    <div className="md:col-span-2 space-y-1.5">
                      <Label className="text-xs font-bold text-foreground/80">Payment Terms</Label>
                      <textarea
                        value={formData.terms_conditions.payment}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            terms_conditions: { ...formData.terms_conditions, payment: e.target.value },
                          })
                        }
                        placeholder="e.g. 50% advance and 50% after share of soft copy and dispatch of hard copy."
                        className="w-full bg-background border border-border rounded-xl p-3 text-sm focus:ring-2 focus:ring-emerald-500 text-foreground min-h-[64px]"
                      />
                    </div>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-border/60">
                    <Label className="text-xs font-bold text-foreground/80">Additional / Special Notes (Optional)</Label>
                    <RichTextEditor
                      content={formData.terms_conditions.additional_notes || ""}
                      onChange={(html: string) =>
                        setFormData({
                          ...formData,
                          terms_conditions: { ...formData.terms_conditions, additional_notes: html },
                        })
                      }
                      placeholder="Any extra scope notes, exclusions, or special instructions..."
                    />
                  </div>
                </div>
  
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 border-t border-border pt-6 w-full">
                  {/* Left Side: Tax & Discount Controls */}
                  <div className="space-y-4">
                    <div className="flex items-center gap-2">
                      <input 
                        type="checkbox"
                        id="apply_gst"
                        checked={formData.apply_gst}
                        onChange={(e) => {
                          const nextApplyGst = e.target.checked;
                          const curGstText = (formData.terms_conditions.gst || "").trim();
                          const isDefaultGstText =
                            !curGstText ||
                            curGstText === "18% Excluding" ||
                            curGstText === "Not Applicable";
                          setFormData({
                            ...formData,
                            apply_gst: nextApplyGst,
                            terms_conditions: {
                              ...formData.terms_conditions,
                              gst: isDefaultGstText
                                ? nextApplyGst
                                  ? "18% Excluding"
                                  : "Not Applicable"
                                : curGstText,
                            },
                          });
                        }}
                        className="w-4 h-4 text-emerald-600 border-border rounded focus:ring-emerald-500 bg-background accent-emerald-600 cursor-pointer"
                      />
                      <label htmlFor="apply_gst" className="text-xs font-bold uppercase tracking-wider text-muted-foreground cursor-pointer select-none">
                        Apply 18% GST (9% CGST + 9% SGST)
                      </label>
                    </div>
  
                    <div className="space-y-2">
                      <Label className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Apply Commercial Discount</Label>
                      <div className="flex gap-2">
                        <select
                          className="bg-background border border-border rounded-xl h-10 px-2 text-xs focus:ring-2 focus:ring-emerald-500 text-foreground focus:outline-none"
                          value={formData.discount_type}
                          onChange={(e) => setFormData({ ...formData, discount_type: e.target.value, discount_value: 0 })}
                        >
                          <option value="flat">Flat (₹)</option>
                          <option value="percent">Percentage (%)</option>
                        </select>
                        <Input
                          type="number"
                          placeholder="Discount value..."
                          value={formData.discount_value === 0 ? "" : formData.discount_value.toString()}
                          onChange={(e) => setFormData({ ...formData, discount_value: Math.max(0, parseFloat(e.target.value) || 0) })}
                          className="bg-background border-border h-10 text-sm rounded-lg text-foreground w-full"
                        />
                      </div>
                    </div>
                  </div>
  
                  {/* Right Side: Financial Breakdown */}
                  <div className="flex flex-col items-end gap-2.5">
                    <div className="flex items-center gap-10 text-muted-foreground text-sm">
                      <span className="font-bold uppercase tracking-widest text-[10px]">Gross Subtotal:</span>
                      <span className="font-bold text-foreground tabular-nums">₹{calculateTotal().toLocaleString()}</span>
                    </div>
                    {calculateDiscountAmount() > 0 && (
                      <div className="flex items-center gap-10 text-rose-500 text-sm">
                        <span className="font-bold uppercase tracking-widest text-[10px]">Discount Applied:</span>
                        <span className="font-black tabular-nums">-₹{calculateDiscountAmount().toLocaleString()}</span>
                      </div>
                    )}
                    
                    <div className="flex items-center gap-10 text-muted-foreground text-sm font-semibold border-t border-border/30 pt-1.5 w-full justify-end">
                      <span className="font-bold uppercase tracking-widest text-[10px]">Taxable Value:</span>
                      <span className="font-black text-foreground tabular-nums">₹{Math.max(0, calculateTotal() - calculateDiscountAmount()).toLocaleString()}</span>
                    </div>
  
                    {formData.apply_gst && (
                      <div className="flex items-center gap-10 text-muted-foreground text-sm">
                        <span className="font-bold uppercase tracking-widest text-[10px]">GST (18%):</span>
                        <span className="font-bold text-foreground tabular-nums">₹{(Math.max(0, calculateTotal() - calculateDiscountAmount()) * 0.18).toLocaleString()}</span>
                      </div>
                    )}
                    
                    <div className="flex items-center gap-10 border-t-2 border-border pt-2 w-full justify-end">
                      <span className="text-sm font-black uppercase tracking-widest text-emerald-600">Grand Total:</span>
                      <span className="text-3xl font-black text-foreground tabular-nums">
                        ₹{(
                          Math.max(0, calculateTotal() - calculateDiscountAmount()) * (formData.apply_gst ? 1.18 : 1)
                        ).toLocaleString()}
                      </span>
                    </div>
                  </div>
                </div>
  
                <DialogFooter>
                  <Button type="submit" disabled={submitting} className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold w-full h-12 shadow-xl shadow-emerald-500/20 rounded-xl border-0">
                    {submitting 
                      ? (editMode ? "Updating Proposal..." : reviseSourceQuoteId ? "Saving Revised Quotation..." : "Generating Proposal...") 
                      : (editMode ? "Update & Save Proposal" : reviseSourceQuoteId ? "Save Revised Quotation" : "Finalize & Send Quotation")}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        )}
      </div>

      <div className="bg-card/40 border border-border rounded-[2.5rem] overflow-hidden shadow-sm backdrop-blur-md">
        <div className="overflow-x-auto">
          <table className="w-full text-left min-w-[800px] lg:min-w-0">
            <thead className="bg-muted border-b border-border">
              <tr>
                <th className="px-6 py-5 text-xs font-bold text-muted-foreground uppercase tracking-widest">Quote Details</th>
                <th className="px-6 py-5 text-xs font-bold text-muted-foreground uppercase tracking-widest">Recipient</th>
                <th className="px-6 py-5 text-xs font-bold text-muted-foreground uppercase tracking-widest hidden md:table-cell">Total Value</th>
                <th className="px-6 py-5 text-xs font-bold text-muted-foreground uppercase tracking-widest">Status</th>
                <th className="px-6 py-5 text-xs font-bold text-muted-foreground uppercase tracking-widest text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-6 py-12 text-center text-muted-foreground italic">Fetching proposal history...</td>
                </tr>
              ) : quotations.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-12 text-center text-muted-foreground italic">No quotations found in the hub.</td>
                </tr>
              ) : quotations.map((q) => (
                <tr key={q.id} className="hover:bg-accent/5 transition-colors group">
                  <td className="px-6 py-6">
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 flex items-center justify-center border border-emerald-500/20 group-hover:scale-110 transition-transform">
                        <Hash className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                      </div>
                      <div>
                        <div className="text-foreground font-bold text-base">{q.quote_number}</div>
                        <div className="text-muted-foreground text-[10px] font-black uppercase tracking-widest mt-0.5">
                          {new Date(q.date).toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' })}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-6">
                    <div className="text-foreground/90 font-bold">{q.lead?.company_name || q.client?.name || "Unknown"}</div>
                  </td>
                  <td className="px-6 py-6 hidden md:table-cell">
                    <div className="text-foreground font-black tabular-nums text-base">₹{Number(q.total_amount).toLocaleString()}</div>
                  </td>
                  <td className="px-6 py-6">
                    <span className={cn("px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-tighter ring-1", getStatusColor(q.status))}>
                      {q.status}
                    </span>
                  </td>
                  <td className="px-6 py-6 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <Button 
                        variant="ghost" 
                        size="icon" 
                        disabled={downloadingQuoteId === q.id}
                        onClick={() => handleDownload(q, true)}
                        title="Preview Quotation PDF"
                        className="text-muted-foreground hover:text-foreground hover:bg-accent/10 rounded-2xl w-10 h-10"
                      >
                        <Eye className="w-4 h-4" />
                      </Button>
                      <Button 
                        variant="ghost" 
                        size="icon" 
                        disabled={downloadingQuoteId === q.id}
                        onClick={() => handleDownload(q, false)}
                        title="Download Quotation PDF"
                        className="text-muted-foreground hover:text-foreground hover:bg-accent/10 rounded-2xl w-10 h-10"
                      >
                        <Download className="w-4 h-4" />
                      </Button>
                      
                       <DropdownMenu>
                        <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="text-foreground/70 hover:text-foreground hover:bg-emerald-500/10 rounded-2xl w-10 h-10 ring-1 ring-transparent hover:ring-emerald-500/20 transition-all" />}>
                            <MoreVertical className="w-5 h-5" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent className="bg-card border border-border text-foreground min-w-[200px] shadow-[0_20px_50px_rgba(0,0,0,0.15)] dark:shadow-2xl rounded-2xl p-2 z-50">

                          <DropdownMenuItem onClick={() => handleViewDetails(q)} className="hover:bg-emerald-500/10 cursor-pointer flex items-center gap-3 py-3 rounded-xl font-bold text-sm transition-colors">
                            <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /> View Details
                          </DropdownMenuItem>
                          {!isClient && (
                            <>
                              {q.status !== 'REVISED' && (
                                <DropdownMenuItem onClick={() => handleSendProposal(q.id)} className="hover:bg-blue-500/10 text-blue-600 dark:text-blue-400 cursor-pointer flex items-center gap-3 py-3 rounded-xl font-bold text-sm transition-colors">
                                  <Mail className="w-4 h-4 text-blue-500" /> Send Proposal Email
                                </DropdownMenuItem>
                              )}
                              {(q.status === 'SENT' || q.status === 'REJECTED') && (
                                <DropdownMenuItem onClick={() => handleReviseQuotation(q)} className="hover:bg-amber-500/10 text-amber-600 dark:text-amber-400 cursor-pointer flex items-center gap-3 py-3 rounded-xl font-bold text-sm transition-colors">
                                  <RefreshCw className="w-4 h-4 text-amber-500" /> Revise Quotation
                                </DropdownMenuItem>
                              )}
                              {(q.status === 'DRAFT' || q.status === 'SENT') && (
                                <DropdownMenuItem onClick={() => handleEditQuotation(q)} className="hover:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 cursor-pointer flex items-center gap-3 py-3 rounded-xl font-bold text-sm">
                                  <Calculator className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /> Edit Proposal
                                </DropdownMenuItem>
                              )}
                              {q.status === 'DRAFT' && (
                                <DropdownMenuItem onClick={() => handleUpdateStatus(q.id, 'SENT')} className="hover:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 cursor-pointer flex items-center gap-3 py-3 rounded-xl font-bold text-sm">
                                  <CheckCircle2 className="w-4 h-4" /> Mark as Sent
                                </DropdownMenuItem>
                              )}
                              {q.status === 'SENT' && (
                                 <DropdownMenuItem onClick={() => handleUpdateStatus(q.id, 'ACCEPTED')} className="hover:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 cursor-pointer flex items-center gap-3 py-3 rounded-xl font-bold text-sm">
                                  <CheckCircle2 className="w-4 h-4" /> Mark as Accepted
                                </DropdownMenuItem>
                              )}
                              {(q.status === 'SENT' || q.status === 'ACCEPTED') && (
                                 <DropdownMenuItem onClick={() => handleConvertQuotation(q)} className={cn("hover:bg-blue-500/10 text-blue-600 dark:text-blue-400 cursor-pointer flex items-center gap-3 py-3 rounded-xl font-bold text-sm", submitting && "opacity-50 pointer-events-none")}>
                                  <Banknote className="w-4 h-4" /> {q.client_id ? "Generate Project & Invoice" : "Convert Lead to Client & Project"}
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuItem onClick={() => handleDeleteQuotation(q.id)} className="hover:bg-rose-500/10 text-rose-600 cursor-pointer flex items-center gap-3 py-3 rounded-xl font-bold text-sm mt-1 border-t border-border transition-colors">
                                <Trash2 className="w-4 h-4" /> Delete Draft
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* View Details Dialog */}
      <Dialog open={openView} onOpenChange={setOpenView}>
        <DialogContent className="w-[95vw] sm:w-full sm:max-w-[800px] bg-card border-border text-foreground p-0 overflow-hidden shadow-2xl max-h-[90vh] flex flex-col rounded-[2rem]">
          {selectedQuote && (
            <div className="flex flex-col h-full max-h-[90vh] overflow-hidden">
              <div className="bg-gradient-to-r from-emerald-600 to-teal-600 p-8 text-white">
                <div className="flex justify-between items-start">
                  <div>
                    <h2 className="text-3xl font-black tracking-tighter">QUOTATION</h2>
                    <p className="text-emerald-100 font-mono text-sm">{selectedQuote.quote_number}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs uppercase font-bold tracking-widest text-emerald-200">Date Issued</p>
                    <p className="font-bold">{new Date(selectedQuote.date).toLocaleDateString()}</p>
                  </div>
                </div>
              </div>

              <div className="p-8 space-y-8 overflow-y-auto flex-1 glass-scrollbar">
                <div className="grid grid-cols-2 gap-10">
                  <div className="space-y-2">
                    <p className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">Issuer</p>
                    <div className="text-sm font-bold text-foreground">{orgSettings.company_name || "Global Safety Solution"}</div>
                    {orgSettings.address && (
                      <p className="text-xs text-muted-foreground leading-relaxed whitespace-pre-line">{orgSettings.address}</p>
                    )}
                    {orgSettings.gst_number && (
                      <p className="text-[11px] font-mono text-muted-foreground">GSTIN: {orgSettings.gst_number}</p>
                    )}
                  </div>
                  <div className="space-y-2 text-right">
                    <p className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">Recipient</p>
                    <div className="text-sm font-bold text-foreground">{selectedQuote.lead?.company_name || selectedQuote.client?.name}</div>
                    {(selectedQuote.billing_address || selectedQuote.client?.billing_address) && (
                      <p className="text-xs text-muted-foreground leading-relaxed whitespace-pre-line">{selectedQuote.billing_address || selectedQuote.client?.billing_address}</p>
                    )}
                    <p className="text-xs text-muted-foreground leading-relaxed">{selectedQuote.authorized_rep_name || selectedQuote.lead?.contact_person || "—"}</p>
                    {selectedQuote.authorized_rep_designation && (
                      <p className="text-xs text-muted-foreground">{selectedQuote.authorized_rep_designation}</p>
                    )}
                  </div>
                </div>

                <div className="border border-border rounded-2xl overflow-hidden shadow-sm">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-muted border-b border-border">
                      <tr>
                        <th className="px-4 py-3 font-bold text-muted-foreground w-12">SR</th>
                        <th className="px-4 py-3 font-bold text-muted-foreground">Description</th>
                        <th className="px-4 py-3 font-bold text-muted-foreground text-center">Qty</th>
                        <th className="px-4 py-3 font-bold text-muted-foreground text-center">UOM</th>
                        <th className="px-4 py-3 font-bold text-muted-foreground text-right">Rate</th>
                        <th className="px-4 py-3 font-bold text-muted-foreground text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {selectedQuote.items?.map((item: any, i: number) => (
                        <tr key={i} className="hover:bg-accent/5 transition-colors">
                          <td className="px-4 py-3 text-muted-foreground text-center font-mono text-xs">{i + 1}</td>
                          <td className="px-4 py-3 text-foreground/80 font-medium whitespace-pre-line">{item.description}</td>
                          <td className="px-4 py-3 text-muted-foreground text-center">{item.quantity}</td>
                          <td className="px-4 py-3 text-muted-foreground text-center">{item.uom || "NOS"}</td>
                          <td className="px-4 py-3 text-muted-foreground text-right">₹{Number(item.unit_price).toLocaleString()}</td>
                          <td className="px-4 py-3 text-foreground font-bold text-right">₹{Number(item.total).toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-muted/50 font-black text-right">
                      <tr>
                        <td colSpan={5} className="px-4 py-2 text-muted-foreground uppercase tracking-widest text-[10px]">Gross Subtotal</td>
                        <td className="px-4 py-2 text-foreground tabular-nums">₹{Number(selectedQuote.subtotal).toLocaleString()}</td>
                      </tr>
                      {Number(selectedQuote.discount) > 0 && (
                        <tr className="text-rose-600">
                          <td colSpan={5} className="px-4 py-2 uppercase tracking-widest text-[10px]">Discount Applied</td>
                          <td className="px-4 py-2 tabular-nums">-₹{Number(selectedQuote.discount).toLocaleString()}</td>
                        </tr>
                      )}
                      <tr>
                        <td colSpan={5} className="px-4 py-2 text-muted-foreground uppercase tracking-widest text-[10px]">Taxable Value</td>
                        <td className="px-4 py-2 text-foreground tabular-nums">₹{Math.max(0, Number(selectedQuote.subtotal) - Number(selectedQuote.discount)).toLocaleString()}</td>
                      </tr>
                      {Number(selectedQuote.cgst) > 0 && (
                        <tr>
                          <td colSpan={5} className="px-4 py-2 text-muted-foreground uppercase tracking-widest text-[10px]">CGST (9%)</td>
                          <td className="px-4 py-2 text-foreground tabular-nums">₹{Number(selectedQuote.cgst).toLocaleString()}</td>
                        </tr>
                      )}
                      {Number(selectedQuote.sgst) > 0 && (
                        <tr>
                          <td colSpan={5} className="px-4 py-2 text-muted-foreground uppercase tracking-widest text-[10px]">SGST (9%)</td>
                          <td className="px-4 py-2 text-foreground tabular-nums">₹{Number(selectedQuote.sgst).toLocaleString()}</td>
                        </tr>
                      )}
                      {Number(selectedQuote.igst) > 0 && (
                        <tr>
                          <td colSpan={5} className="px-4 py-2 text-muted-foreground uppercase tracking-widest text-[10px]">IGST (18%)</td>
                          <td className="px-4 py-2 text-foreground tabular-nums">₹{Number(selectedQuote.igst).toLocaleString()}</td>
                        </tr>
                      )}
                      {Number(selectedQuote.tax_amount) > 0 &&
                        Number(selectedQuote.cgst) === 0 &&
                        Number(selectedQuote.sgst) === 0 &&
                        Number(selectedQuote.igst) === 0 && (
                        <tr>
                          <td colSpan={5} className="px-4 py-2 text-muted-foreground uppercase tracking-widest text-[10px]">GST (18%)</td>
                          <td className="px-4 py-2 text-foreground tabular-nums">₹{Number(selectedQuote.tax_amount).toLocaleString()}</td>
                        </tr>
                      )}
                      <tr className="border-t border-border/80 bg-emerald-500/5 text-base font-black">
                        <td colSpan={5} className="px-4 py-4 uppercase tracking-widest text-[10px] text-emerald-600 dark:text-emerald-400">Grand Total</td>
                        <td className="px-4 py-4 text-emerald-600 dark:text-emerald-400 text-xl tabular-nums">₹{Number(selectedQuote.total_amount).toLocaleString()}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                <div className="space-y-2">
                  <p className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">Terms &amp; Conditions</p>
                  {(() => {
                    const parsed = selectedQuote.terms_conditions || parseQuotationTermsFromNotes(selectedQuote.notes);
                    if (parsed) {
                      const rows = buildQuotationTermRows(parsed, orgSettings.gst_number);
                      return (
                        <div className="space-y-3">
                          <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-2">
                            {rows.map((r) => (
                              <div key={r.label} className="grid grid-cols-1 sm:grid-cols-12 gap-1 text-xs">
                                <span className="sm:col-span-4 font-bold text-foreground">{r.label}:</span>
                                <span className="sm:col-span-8 text-muted-foreground">{r.value}</span>
                              </div>
                            ))}
                          </div>
                          {parsed.additional_notes && (
                            <div
                              className="text-xs text-muted-foreground prose prose-xs max-w-none [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:list-decimal [&_ol]:pl-4 [&_li]:my-0.5"
                              dangerouslySetInnerHTML={{ __html: parsed.additional_notes }}
                            />
                          )}
                        </div>
                      );
                    }
                    if (selectedQuote.notes) {
                      return (
                        <div className="text-xs text-muted-foreground prose prose-xs max-w-none [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:list-decimal [&_ol]:pl-4 [&_li]:my-0.5" dangerouslySetInnerHTML={{ __html: selectedQuote.notes }} />
                      );
                    }
                    return (
                      <p className="text-xs text-muted-foreground italic">Standard professional terms apply. This quotation is valid for 30 days from the date of issue.</p>
                    );
                  })()}
                </div>
              </div>

              <div className="p-6 border-t border-border bg-muted/30 flex justify-end gap-3">
                <Button variant="ghost" onClick={() => setOpenView(false)} className="text-muted-foreground hover:text-foreground">Close</Button>
                <Button
                  variant="outline"
                  disabled={downloadingQuoteId === selectedQuote.id}
                  onClick={() => handleDownload(selectedQuote, true)}
                  className="font-bold border-border"
                >
                  <Eye className="w-4 h-4 mr-2" /> Preview PDF
                </Button>
                <Button
                  disabled={downloadingQuoteId === selectedQuote.id}
                  onClick={() => handleDownload(selectedQuote, false)}
                  className="bg-emerald-600 hover:bg-emerald-500 font-bold border-0 text-white shadow-lg shadow-emerald-600/20"
                >
                  <Download className="w-4 h-4 mr-2" /> {downloadingQuoteId === selectedQuote.id ? "Generating..." : "Download PDF"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>


            {/* Hidden Print Area */}
      <div id="quotation-print-area" className="hidden">
        {selectedQuote && (
          <div style={{ padding: '40px', fontFamily: '"Helvetica Neue", Helvetica, Arial, sans-serif', color: '#333', backgroundColor: '#fff', width: '100%', boxSizing: 'border-box', border: '1px solid #0f172a', position: 'relative' }}>
            {/* Header */}
            <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '20px' }}>
              <tbody>
                <tr>
                  <td style={{ verticalAlign: 'top', width: '65%' }}>
                    <div style={{ fontSize: '24px', fontWeight: 'bold', color: '#0f172a', letterSpacing: '-0.5px', textTransform: 'uppercase' }}>{orgSettings.company_name || 'Global Safety Solution'}</div>
                    <div style={{ fontSize: '10px', color: '#475569', marginTop: '5px', lineHeight: '1.4' }}>
                      {orgSettings.address && <>{orgSettings.address}<br/></>}
                      {orgSettings.website && <>Website: {orgSettings.website}<br/></>}
                      {orgSettings.gst_number && <><strong>GSTIN: {orgSettings.gst_number}</strong> | </>}ISO: 9001:2015
                    </div>
                  </td>
                  <td style={{ verticalAlign: 'top', textAlign: 'right', width: '35%' }}>
                    <img src="/logo.webp" alt="Logo" style={{ height: '60px', objectFit: 'contain', marginBottom: '5px', display: 'inline-block' }} />
                  </td>
                </tr>
              </tbody>
            </table>

            <hr style={{ border: 'none', borderTop: '2px solid #b8860b', marginBottom: '15px' }}/>

            {/* Quotation Title Banner */}
            <div style={{ backgroundColor: '#0f172a', color: '#ffffff', fontSize: '14px', fontWeight: 'bold', textAlign: 'center', padding: '6px 0', marginBottom: '25px', textTransform: 'uppercase', letterSpacing: '1px' }}>
              Quotation Proposal
            </div>

            {/* Metadata layout (two columns) */}
            <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '30px', fontSize: '11px' }}>
              <tbody>
                <tr>
                  <td style={{ verticalAlign: 'top', width: '50%', paddingRight: '20px' }}>
                    <div style={{ fontSize: '11px', fontWeight: 'bold', color: '#0f172a', textTransform: 'uppercase', marginBottom: '8px', borderBottom: '1px solid #e2e8f0', paddingBottom: '3px' }}>Quotation Details</div>
                    <table style={{ width: '100%', borderCollapse: 'collapse', lineHeight: '1.6' }}>
                      <tbody>
                        <tr>
                          <td style={{ color: '#475569', width: '30%' }}><strong>Quote No:</strong></td>
                          <td style={{ color: '#0f172a', fontWeight: 'bold' }}>{selectedQuote.quote_number}</td>
                        </tr>
                        <tr>
                          <td style={{ color: '#475569' }}><strong>Date:</strong></td>
                          <td style={{ color: '#0f172a' }}>{new Date(selectedQuote.date).toLocaleDateString('en-IN')}</td>
                        </tr>
                        {selectedQuote.valid_until && (
                          <tr>
                            <td style={{ color: '#475569' }}><strong>Valid Upto:</strong></td>
                            <td style={{ color: '#0f172a' }}>{new Date(selectedQuote.valid_until).toLocaleDateString('en-IN')}</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </td>
                  <td style={{ verticalAlign: 'top', width: '50%' }}>
                    <div style={{ fontSize: '11px', fontWeight: 'bold', color: '#0f172a', textTransform: 'uppercase', marginBottom: '8px', borderBottom: '1px solid #e2e8f0', paddingBottom: '3px' }}>Bill To (Client / Lead)</div>
                    <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#b8860b' }}>{selectedQuote.lead?.company_name || selectedQuote.client?.name}</div>
                    <div style={{ fontSize: '11px', color: '#334155', marginTop: '4px', lineHeight: '1.5' }}>
                      <strong>Address:</strong> {selectedQuote.billing_address || selectedQuote.client?.billing_address || 'N/A'}<br/>
                      <strong>Attn:</strong> {selectedQuote.authorized_rep_name || selectedQuote.lead?.contact_person || 'Authorized Representative'}<br/>
                      <strong>Email:</strong> {selectedQuote.client?.email || selectedQuote.lead?.email || 'N/A'}<br/>
                      <strong>Phone:</strong> {selectedQuote.client?.phone || selectedQuote.lead?.phone || 'N/A'}
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>

            {/* Items Table */}
            <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '25px', fontSize: '11px', border: '1px solid #e2e8f0' }}>
              <thead>
                <tr style={{ backgroundColor: '#0f172a', color: '#fff' }}>
                  <th style={{ padding: '8px 10px', textAlign: 'center', width: '8%', border: '1px solid #0f172a' }}>S.No</th>
                  <th style={{ padding: '8px 10px', textAlign: 'left', width: '47%', border: '1px solid #0f172a' }}>Description</th>
                  <th style={{ padding: '8px 10px', textAlign: 'center', width: '10%', border: '1px solid #0f172a' }}>Qty</th>
                  <th style={{ padding: '8px 10px', textAlign: 'center', width: '10%', border: '1px solid #0f172a' }}>UOM</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right', width: '12%', border: '1px solid #0f172a' }}>Rate (INR)</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right', width: '13%', border: '1px solid #0f172a' }}>Total (INR)</th>
                </tr>
              </thead>
              <tbody>
                {selectedQuote.items?.map((item: any, i: number) => (
                  <tr key={i} style={{ backgroundColor: i % 2 === 0 ? '#fff' : '#f8fafc' }}>
                    <td style={{ padding: '8px 10px', textAlign: 'center', border: '1px solid #e2e8f0' }}>{i + 1}</td>
                    <td style={{ padding: '8px 10px', border: '1px solid #e2e8f0', wordBreak: 'break-word', whiteSpace: 'pre-line' }}>{item.description}</td>
                    <td style={{ padding: '8px 10px', textAlign: 'center', border: '1px solid #e2e8f0' }}>{item.quantity}</td>
                    <td style={{ padding: '8px 10px', textAlign: 'center', border: '1px solid #e2e8f0' }}>{item.uom || 'Nos'}</td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', border: '1px solid #e2e8f0' }}>{Number(item.unit_price).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', border: '1px solid #e2e8f0', fontWeight: 'bold' }}>{Number(item.total).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={5} style={{ padding: '6px 10px', textAlign: 'right', border: '1px solid #e2e8f0', color: '#475569', fontWeight: 'bold' }}>Subtotal:</td>
                  <td style={{ padding: '6px 10px', textAlign: 'right', border: '1px solid #e2e8f0', fontWeight: 'bold', color: '#0f172a' }}>{Number(selectedQuote.subtotal).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                </tr>
                {Number(selectedQuote.discount) > 0 && (
                  <tr style={{ color: '#b91c1c' }}>
                    <td colSpan={5} style={{ padding: '6px 10px', textAlign: 'right', border: '1px solid #e2e8f0', fontWeight: 'bold' }}>Discount Applied:</td>
                    <td style={{ padding: '6px 10px', textAlign: 'right', border: '1px solid #e2e8f0', fontWeight: 'bold' }}>-{Number(selectedQuote.discount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                  </tr>
                )}
                {Number(selectedQuote.cgst) > 0 && (
                  <tr>
                    <td colSpan={5} style={{ padding: '6px 10px', textAlign: 'right', border: '1px solid #e2e8f0', color: '#475569' }}>CGST:</td>
                    <td style={{ padding: '6px 10px', textAlign: 'right', border: '1px solid #e2e8f0' }}>{Number(selectedQuote.cgst).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                  </tr>
                )}
                {Number(selectedQuote.sgst) > 0 && (
                  <tr>
                    <td colSpan={5} style={{ padding: '6px 10px', textAlign: 'right', border: '1px solid #e2e8f0', color: '#475569' }}>SGST:</td>
                    <td style={{ padding: '6px 10px', textAlign: 'right', border: '1px solid #e2e8f0' }}>{Number(selectedQuote.sgst).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                  </tr>
                )}
                {Number(selectedQuote.igst) > 0 && (
                  <tr>
                    <td colSpan={5} style={{ padding: '6px 10px', textAlign: 'right', border: '1px solid #e2e8f0', color: '#475569' }}>IGST:</td>
                    <td style={{ padding: '6px 10px', textAlign: 'right', border: '1px solid #e2e8f0' }}>{Number(selectedQuote.igst).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                  </tr>
                )}
                <tr style={{ backgroundColor: '#f8fafc', fontWeight: 'bold', fontSize: '12px', color: '#0f172a' }}>
                  <td colSpan={5} style={{ padding: '8px 10px', textAlign: 'right', border: '1px solid #cbd5e1', textTransform: 'uppercase', color: '#b8860b' }}>Grand Total:</td>
                  <td style={{ padding: '8px 10px', textAlign: 'right', border: '1px solid #cbd5e1', fontSize: '13px', color: '#0f172a' }}>INR {Number(selectedQuote.total_amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                </tr>
              </tfoot>
            </table>

            {/* Amount in Words */}
            <div style={{ fontSize: '11px', marginBottom: '25px', padding: '10px', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
              <strong>Amount in Words:</strong> <span style={{ textTransform: 'capitalize', color: '#0f172a' }}>{numberToWords(Number(selectedQuote.total_amount))}</span>
            </div>

            {/* Notes & Signatures layout */}
            <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: '30px', fontSize: '11px', pageBreakInside: 'avoid' }}>
              <tbody>
                <tr>
                  <td style={{ width: '55%', verticalAlign: 'top', paddingRight: '20px' }}>
                    <div style={{ fontSize: '11px', fontWeight: 'bold', color: '#0f172a', marginBottom: '5px', borderBottom: '1px solid #e2e8f0', paddingBottom: '3px', textTransform: 'uppercase' }}>Terms & Conditions / Special Notes</div>
                    {selectedQuote.notes ? (
                      <div 
                        className="prose prose-xs max-w-none [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:list-decimal [&_ol]:pl-4 [&_li]:my-0.5"
                        style={{ lineHeight: '1.5', color: '#334155' }} 
                        dangerouslySetInnerHTML={{ __html: selectedQuote.notes }} 
                      />
                    ) : (
                      <div style={{ lineHeight: '1.5', color: '#334155' }}>
                        <p style={{ margin: '3px 0' }}>1. This quotation is valid for 30 days from the date of issue.</p>
                        <p style={{ margin: '3px 0' }}>2. 50% advance payment required along with the work order. Balance within 15 days of service delivery.</p>
                        <p style={{ margin: '3px 0' }}>3. Standard statutory taxes (GST) are charged as applicable.</p>
                      </div>
                    )}
                    <div style={{ fontStyle: 'italic', fontSize: '9.5px', color: '#b8860b', marginTop: '15px' }}>Thank you for your business!</div>
                  </td>
                  <td style={{ width: '45%', textAlign: 'right', verticalAlign: 'top', position: 'relative' }}>
                    <div style={{ fontWeight: 'bold', color: '#0f172a', marginBottom: '5px', textAlign: 'center', display: 'inline-block', width: '200px' }}>For M/s Global Safety Solution</div>
                    
                    <div style={{ height: '70px', margin: '5px 0', textAlign: 'center' }}>
                      <img src="/default-stamp-signature.png" alt="Stamp and Signature" style={{ height: '65px', objectFit: 'contain', display: 'inline-block' }} />
                    </div>

                    {(orgSettings.bank_account_holder || orgSettings.bank_name || orgSettings.bank_account_number || orgSettings.bank_ifsc_code) && (
                      <div style={{ marginTop: '10px', paddingTop: '8px', borderTop: '1px solid #e2e8f0', textAlign: 'left', fontSize: '10px', color: '#334155', lineHeight: '1.5', display: 'inline-block', width: '220px' }}>
                        <div style={{ fontWeight: 'bold', color: '#0f172a', marginBottom: '3px' }}>Bank Account Details:</div>
                        {orgSettings.bank_account_holder && <div><strong>A/c Holder:</strong> {orgSettings.bank_account_holder}</div>}
                        {orgSettings.bank_name && <div><strong>Bank Name:</strong> {orgSettings.bank_name}{orgSettings.bank_branch ? `, ${orgSettings.bank_branch}` : ''}</div>}
                        {orgSettings.bank_account_number && <div><strong>A/c No.:</strong> {orgSettings.bank_account_number}</div>}
                        {orgSettings.bank_ifsc_code && <div><strong>IFSC Code:</strong> {orgSettings.bank_ifsc_code}</div>}
                      </div>
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export default function QuotationsPage() {
  return (
    <Suspense fallback={
      <div className="flex flex-col items-center justify-center min-h-[400px] space-y-4">
        <div className="w-10 h-10 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
        <div className="text-muted-foreground animate-pulse font-bold tracking-widest uppercase text-[10px]">
          Initialising Quotation Hub...
        </div>
      </div>
    }>
      <QuotationsContent />
    </Suspense>
  );
}
