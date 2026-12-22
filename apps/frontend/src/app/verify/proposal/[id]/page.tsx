"use client";

import { useEffect, useState, Suspense } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { API_BASE_URL } from "@/lib/config";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ShieldCheck,
  ShieldAlert,
  FileText,
  Download,
  Eye,
  CheckCircle2,
  Building2,
  Calendar,
  AlertTriangle,
} from "lucide-react";
import { toast } from "sonner";
import {
  QuotationTerms,
  buildQuotationTermRows,
  parseQuotationTermsFromNotes,
} from "@/lib/quotation-terms";

interface ProposalItem {
  id: string;
  description: string;
  quantity: number;
  uom: string;
  unit_price: number;
  total: number;
}

interface PublicProposal {
  id: string;
  quote_number: string;
  date: string;
  valid_until?: string | null;
  status: string;
  subtotal: number;
  discount: number;
  tax_amount: number;
  cgst: number;
  sgst: number;
  igst: number;
  total_amount: number;
  notes?: string | null;
  terms_conditions?: QuotationTerms | null;
  organization?: {
    company_name?: string;
    address?: string;
    gst_number?: string;
    website?: string;
  };
  billing_address?: string | null;
  authorized_rep_name?: string | null;
  authorized_rep_designation?: string | null;
  recipient?: {
    name: string;
    contact_person?: string | null;
  };
  items: ProposalItem[];
}

function ProposalVerificationContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const id = String(params?.id || "");
  const token = searchParams.get("token") || "";
  const action = (searchParams.get("action") || "review").toLowerCase();

  const [proposal, setProposal] = useState<PublicProposal | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [acceptedBy, setAcceptedBy] = useState("");
  const [accepting, setAccepting] = useState(false);

  useEffect(() => {
    const loadProposal = async () => {
      if (!id || !token) {
        setError("Missing or invalid proposal authorization token.");
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `${API_BASE_URL}/public/quotations/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}`,
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            data?.message || "Unauthorized or expired proposal link.",
          );
        }
        setProposal(data);
        if (data?.recipient?.contact_person) {
          setAcceptedBy(data.recipient.contact_person);
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Unable to verify quotation proposal.";
        setError(message);
      } finally {
        setLoading(false);
      }
    };

    loadProposal();
  }, [id, token]);

  const handleAcceptProposal = async () => {
    if (!id || !token || !proposal) return;
    setAccepting(true);
    try {
      const res = await fetch(
        `${API_BASE_URL}/public/quotations/${encodeURIComponent(id)}/accept`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token,
            accepted_by: acceptedBy.trim() || undefined,
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.message || "Failed to accept proposal.");
        return;
      }
      if (data?.quotation) {
        setProposal(data.quotation);
      } else {
        setProposal({ ...proposal, status: "ACCEPTED" });
      }
      toast.success(data?.message || "Proposal accepted successfully!");
    } catch {
      toast.error("Network error while confirming proposal acceptance.");
    } finally {
      setAccepting(false);
    }
  };

  const handleOpenPdf = (view: boolean) => {
    if (!id || !token) return;
    const url = `${API_BASE_URL}/public/quotations/${encodeURIComponent(id)}/pdf?token=${encodeURIComponent(token)}${view ? "&view=true" : ""}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const isAccepted = proposal?.status === "ACCEPTED";
  const isRevised = proposal?.status === "REVISED";
  const isRejectedOrVoid =
    proposal?.status === "REJECTED" ||
    proposal?.status === "VOID" ||
    isRevised;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 py-10 px-4 flex flex-col items-center justify-center">
      <div className="w-full max-w-4xl space-y-6">
        <div className="text-center space-y-1">
          <p className="text-xs font-black uppercase tracking-widest text-emerald-400">
            {proposal?.organization?.company_name || "Global Safety Solution"} • Proposal Portal
          </p>
          <h1 className="text-2xl sm:text-3xl font-black text-white">
            Quotation Proposal Review &amp; Authorization
          </h1>
          {proposal?.organization?.address && (
            <p className="text-xs text-slate-400 max-w-2xl mx-auto">
              {proposal.organization.address}
              {proposal.organization.gst_number ? ` • GSTIN: ${proposal.organization.gst_number}` : ""}
            </p>
          )}
        </div>

        <div className="bg-slate-900/80 border border-slate-800 rounded-3xl overflow-hidden shadow-2xl">
          {loading ? (
            <div className="p-16 flex flex-col items-center justify-center space-y-4">
              <div className="w-10 h-10 border-4 border-emerald-500/30 border-t-emerald-500 rounded-full animate-spin" />
              <p className="text-sm text-slate-400 font-semibold">
                Validating secure proposal token...
              </p>
            </div>
          ) : error ? (
            <div className="p-12 text-center space-y-5">
              <div className="w-16 h-16 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center mx-auto">
                <ShieldAlert className="w-8 h-8 text-rose-400" />
              </div>
              <div className="space-y-2">
                <h2 className="text-xl font-bold text-rose-400">
                  Access Denied / Invalid Proposal Link
                </h2>
                <p className="text-sm text-slate-400 max-w-md mx-auto">
                  {error}
                </p>
              </div>
            </div>
          ) : proposal ? (
            <div className="divide-y divide-slate-800">
              <div className="bg-gradient-to-r from-emerald-600 to-teal-700 p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-widest text-emerald-100">
                    Official Quotation
                  </p>
                  <h2 className="text-2xl font-black text-white">
                    {proposal.quote_number}
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider ${
                      isAccepted
                        ? "bg-white text-emerald-700"
                        : isRejectedOrVoid
                          ? "bg-rose-500 text-white"
                          : "bg-slate-950/40 text-white border border-white/20"
                    }`}
                  >
                    {proposal.status}
                  </span>
                  <Button
                    variant="outline"
                    onClick={() => handleOpenPdf(true)}
                    className="bg-white/10 hover:bg-white/20 text-white border-white/25 font-bold"
                  >
                    <Eye className="w-4 h-4 mr-2" /> Preview PDF
                  </Button>
                  <Button
                    onClick={() => handleOpenPdf(false)}
                    className="bg-white text-emerald-800 hover:bg-emerald-50 font-bold"
                  >
                    <Download className="w-4 h-4 mr-2" /> Download PDF
                  </Button>
                </div>
              </div>

              <div className="p-6 sm:p-8 space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                  <div className="bg-slate-950/50 border border-slate-800 rounded-2xl p-4 space-y-1">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
                      <Building2 className="w-4 h-4 text-emerald-400" />
                      Prepared For
                    </div>
                    <p className="text-base font-bold text-white">
                      {proposal.recipient?.name || "Valued Client"}
                    </p>
                    {proposal.recipient?.contact_person && (
                      <p className="text-xs text-slate-400">
                        Attn: {proposal.recipient.contact_person}
                      </p>
                    )}
                    {proposal.billing_address && (
                      <p className="text-xs text-slate-400 whitespace-pre-line">
                        {proposal.billing_address}
                      </p>
                    )}
                  </div>

                  <div className="bg-slate-950/50 border border-slate-800 rounded-2xl p-4 space-y-1">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
                      <Calendar className="w-4 h-4 text-emerald-400" />
                      Proposal Timeline
                    </div>
                    <p className="text-sm text-slate-200">
                      <strong>Issued:</strong>{" "}
                      {new Date(proposal.date).toLocaleDateString("en-IN")}
                    </p>
                    {proposal.valid_until && (
                      <p className="text-sm text-slate-200">
                        <strong>Valid Until:</strong>{" "}
                        {new Date(proposal.valid_until).toLocaleDateString(
                          "en-IN",
                        )}
                      </p>
                    )}
                    <p className="text-sm text-emerald-400 font-bold pt-1">
                      Grand Total: ₹
                      {Number(proposal.total_amount).toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                      })}
                    </p>
                  </div>
                </div>

                <div className="border border-slate-800 rounded-2xl overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-950/80 text-slate-400 text-xs uppercase">
                      <tr>
                        <th className="px-4 py-3">#</th>
                        <th className="px-4 py-3">Description</th>
                        <th className="px-4 py-3 text-center">Qty</th>
                        <th className="px-4 py-3 text-center">UOM</th>
                        <th className="px-4 py-3 text-right">Rate</th>
                        <th className="px-4 py-3 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {proposal.items.map((item, idx) => (
                        <tr key={item.id || idx}>
                          <td className="px-4 py-3 text-slate-400 font-mono text-xs">
                            {idx + 1}
                          </td>
                          <td className="px-4 py-3 text-slate-100 font-medium">
                            {item.description}
                          </td>
                          <td className="px-4 py-3 text-center text-slate-300">
                            {item.quantity}
                          </td>
                          <td className="px-4 py-3 text-center text-slate-400">
                            {item.uom || "NOS"}
                          </td>
                          <td className="px-4 py-3 text-right text-slate-300">
                            ₹{Number(item.unit_price).toLocaleString("en-IN")}
                          </td>
                          <td className="px-4 py-3 text-right font-bold text-white">
                            ₹{Number(item.total).toLocaleString("en-IN")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-slate-950/60 text-sm">
                      <tr>
                        <td
                          colSpan={5}
                          className="px-4 py-2 text-right text-slate-400 font-semibold"
                        >
                          Subtotal
                        </td>
                        <td className="px-4 py-2 text-right font-bold text-slate-200">
                          ₹{Number(proposal.subtotal).toLocaleString("en-IN")}
                        </td>
                      </tr>
                      {Number(proposal.discount) > 0 && (
                        <tr>
                          <td
                            colSpan={5}
                            className="px-4 py-2 text-right text-rose-400 font-semibold"
                          >
                            Discount
                          </td>
                          <td className="px-4 py-2 text-right font-bold text-rose-400">
                            -₹{Number(proposal.discount).toLocaleString("en-IN")}
                          </td>
                        </tr>
                      )}
                      {Number(proposal.tax_amount) > 0 && (
                        <tr>
                          <td
                            colSpan={5}
                            className="px-4 py-2 text-right text-slate-400 font-semibold"
                          >
                            GST / Taxes
                          </td>
                          <td className="px-4 py-2 text-right font-bold text-slate-200">
                            ₹
                            {Number(proposal.tax_amount).toLocaleString("en-IN")}
                          </td>
                        </tr>
                      )}
                      <tr className="border-t border-slate-700">
                        <td
                          colSpan={5}
                          className="px-4 py-3 text-right font-black text-emerald-400 uppercase text-xs tracking-wider"
                        >
                          Grand Total
                        </td>
                        <td className="px-4 py-3 text-right font-black text-lg text-emerald-400">
                          ₹
                          {Number(proposal.total_amount).toLocaleString(
                            "en-IN",
                            { minimumFractionDigits: 2 },
                          )}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {(proposal.terms_conditions || proposal.notes) && (
                  <div className="bg-slate-950/40 border border-slate-800 rounded-2xl p-4 space-y-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-2">
                      <FileText className="w-4 h-4 text-emerald-400" />
                      Terms &amp; Conditions
                    </p>
                    {(() => {
                      const parsed =
                        proposal.terms_conditions || parseQuotationTermsFromNotes(proposal.notes);
                      if (parsed) {
                        const rows = buildQuotationTermRows(
                          parsed,
                          proposal.organization?.gst_number,
                        );
                        return (
                          <div className="space-y-3">
                            <div className="space-y-1.5">
                              {rows.map((r) => (
                                <div key={r.label} className="grid grid-cols-1 sm:grid-cols-12 gap-1 text-xs">
                                  <span className="sm:col-span-4 font-semibold text-slate-200">{r.label}:</span>
                                  <span className="sm:col-span-8 text-slate-300">{r.value}</span>
                                </div>
                              ))}
                            </div>
                            {parsed.additional_notes && (
                              <div
                                className="text-xs text-slate-300 prose prose-invert max-w-none [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:list-decimal [&_ol]:pl-4 pt-2 border-t border-slate-800"
                                dangerouslySetInnerHTML={{ __html: parsed.additional_notes }}
                              />
                            )}
                          </div>
                        );
                      }
                      return (
                        <div
                          className="text-xs text-slate-300 prose prose-invert max-w-none [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:list-decimal [&_ol]:pl-4"
                          dangerouslySetInnerHTML={{ __html: proposal.notes || "" }}
                        />
                      );
                    })()}
                  </div>
                )}

                {isAccepted ? (
                  <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-6 flex items-center gap-4">
                    <ShieldCheck className="w-10 h-10 text-emerald-400 shrink-0" />
                    <div>
                      <h3 className="text-lg font-bold text-emerald-300">
                        Proposal Accepted
                      </h3>
                      <p className="text-xs text-slate-300">
                        This quotation proposal ({proposal.quote_number}) has
                        been formally accepted. Our team will proceed with your
                        onboarding and scheduling.
                      </p>
                    </div>
                  </div>
                ) : isRejectedOrVoid ? (
                  <div className="bg-rose-500/10 border border-rose-500/30 rounded-2xl p-6 flex items-center gap-4">
                    <AlertTriangle className="w-8 h-8 text-rose-400 shrink-0" />
                    <div>
                      <h3 className="text-base font-bold text-rose-300">
                        {isRevised ? "Quotation Superseded (REVISED)" : `Proposal Closed (${proposal.status})`}
                      </h3>
                      <p className="text-xs text-slate-300">
                        {isRevised
                          ? "This quotation has been revised and superseded by an updated proposal. Please use the latest revised quotation link."
                          : "This quotation can no longer be accepted online."}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div
                    className={`rounded-2xl p-6 border space-y-4 ${
                      action === "accept"
                        ? "bg-emerald-500/10 border-emerald-500/40"
                        : "bg-slate-950/60 border-slate-800"
                    }`}
                  >
                    <div className="space-y-1">
                      <h3 className="text-base font-bold text-white flex items-center gap-2">
                        <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                        Accept Quotation Proposal
                      </h3>
                      <p className="text-xs text-slate-400">
                        {action === "accept"
                          ? "Confirm your name below and click Accept Proposal to finalize approval."
                          : "Ready to proceed? Enter your name and approve this quotation proposal."}
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-3">
                      <Input
                        value={acceptedBy}
                        onChange={(e) => setAcceptedBy(e.target.value)}
                        placeholder="Authorized Representative Name"
                        className="bg-slate-900 border-slate-700 text-white"
                      />
                      <Button
                        disabled={accepting}
                        onClick={handleAcceptProposal}
                        className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold px-8 shrink-0"
                      >
                        <CheckCircle2 className="w-4 h-4 mr-2" />
                        {accepting ? "Confirming..." : "Accept Proposal"}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default function PublicProposalVerifyPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-950 flex items-center justify-center text-slate-300">
          Loading proposal...
        </div>
      }
    >
      <ProposalVerificationContent />
    </Suspense>
  );
}
