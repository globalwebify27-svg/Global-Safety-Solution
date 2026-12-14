export interface QuotationTerms {
  gst: string;
  validity: string;
  visit_charges: string;
  arrangement: string;
  payment: string;
  completion_of_work: string;
  vendor_code: string;
  additional_notes?: string;
}

export const QUOTATION_TERMS_MARKER_PREFIX = "<!--GSS_TERMS:";
export const QUOTATION_TERMS_MARKER_SUFFIX = "-->";

export function getDefaultQuotationTerms(applyGst: boolean = true): QuotationTerms {
  return {
    gst: applyGst ? "18% Excluding" : "Not Applicable",
    validity: "30 days",
    visit_charges: "Added",
    arrangement: "NA.",
    payment: "50% advance and 50% after share of soft copy and dispatch of hard copy.",
    completion_of_work: "Within 30 working days after issue of PO/WO.",
    vendor_code: "NA",
    additional_notes: "",
  };
}

export function parseQuotationTermsFromNotes(
  notes: string | null | undefined,
): QuotationTerms | null {
  if (!notes || typeof notes !== "string") return null;
  const startIdx = notes.indexOf(QUOTATION_TERMS_MARKER_PREFIX);
  if (startIdx === -1) return null;

  const jsonStart = startIdx + QUOTATION_TERMS_MARKER_PREFIX.length;
  const endIdx = notes.indexOf(QUOTATION_TERMS_MARKER_SUFFIX, jsonStart);
  if (endIdx === -1) return null;

  const rawJson = notes.slice(jsonStart, endIdx).trim();
  if (!rawJson) return null;

  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== "object") return null;
    return {
      gst: typeof parsed.gst === "string" ? parsed.gst : "",
      validity: typeof parsed.validity === "string" ? parsed.validity : "",
      visit_charges: typeof parsed.visit_charges === "string" ? parsed.visit_charges : "",
      arrangement: typeof parsed.arrangement === "string" ? parsed.arrangement : "",
      payment: typeof parsed.payment === "string" ? parsed.payment : "",
      completion_of_work:
        typeof parsed.completion_of_work === "string" ? parsed.completion_of_work : "",
      vendor_code: typeof parsed.vendor_code === "string" ? parsed.vendor_code : "",
      additional_notes:
        typeof parsed.additional_notes === "string" ? parsed.additional_notes : "",
    };
  } catch {
    return null;
  }
}

export function buildQuotationTermRows(
  terms: QuotationTerms,
  gstNumber?: string | null,
): Array<{ label: string; value: string }> {
  const cleanGstNo = String(gstNumber || "").trim();
  const rows: Array<{ label: string; value: string }> = [
    {
      label: cleanGstNo ? `GST (${cleanGstNo})` : "GST",
      value: terms.gst,
    },
    { label: "Quotation validity", value: terms.validity },
    { label: "Visit Charges", value: terms.visit_charges },
    { label: "Arrangement", value: terms.arrangement },
    { label: "Payment", value: terms.payment },
    { label: "Completion of work", value: terms.completion_of_work },
    { label: "Vendor Code", value: terms.vendor_code },
  ];

  return rows.filter((r) => String(r.value || "").trim().length > 0);
}
