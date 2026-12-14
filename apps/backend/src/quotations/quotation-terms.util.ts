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

export const QUOTATION_TERMS_MARKER_PREFIX = '<!--GSS_TERMS:';
export const QUOTATION_TERMS_MARKER_SUFFIX = '-->';

export function getDefaultQuotationTerms(applyGst: boolean = true): QuotationTerms {
  return {
    gst: applyGst ? '18% Excluding' : 'Not Applicable',
    validity: '30 days',
    visit_charges: 'Added',
    arrangement: 'NA.',
    payment: '50% advance and 50% after share of soft copy and dispatch of hard copy.',
    completion_of_work: 'Within 30 working days after issue of PO/WO.',
    vendor_code: 'NA',
    additional_notes: '',
  };
}

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizeQuotationTerms(
  input: Partial<QuotationTerms> | null | undefined,
  applyGst: boolean = true,
): QuotationTerms {
  const defaults = getDefaultQuotationTerms(applyGst);
  if (!input || typeof input !== 'object') {
    return defaults;
  }

  const pick = (val: unknown, fallback: string): string => {
    if (typeof val !== 'string') return fallback;
    return val.trim();
  };

  return {
    gst: input.gst !== undefined ? pick(input.gst, defaults.gst) : defaults.gst,
    validity: input.validity !== undefined ? pick(input.validity, defaults.validity) : defaults.validity,
    visit_charges:
      input.visit_charges !== undefined
        ? pick(input.visit_charges, defaults.visit_charges)
        : defaults.visit_charges,
    arrangement:
      input.arrangement !== undefined
        ? pick(input.arrangement, defaults.arrangement)
        : defaults.arrangement,
    payment: input.payment !== undefined ? pick(input.payment, defaults.payment) : defaults.payment,
    completion_of_work:
      input.completion_of_work !== undefined
        ? pick(input.completion_of_work, defaults.completion_of_work)
        : defaults.completion_of_work,
    vendor_code:
      input.vendor_code !== undefined
        ? pick(input.vendor_code, defaults.vendor_code)
        : defaults.vendor_code,
    additional_notes:
      typeof input.additional_notes === 'string' ? input.additional_notes.trim() : '',
  };
}

export function buildQuotationTermRows(
  terms: QuotationTerms,
  gstNumber?: string | null,
): Array<{ label: string; value: string }> {
  const cleanGstNo = String(gstNumber || '').trim();
  const rows: Array<{ label: string; value: string }> = [
    {
      label: cleanGstNo ? `GST (${cleanGstNo})` : 'GST',
      value: terms.gst,
    },
    { label: 'Quotation validity', value: terms.validity },
    { label: 'Visit Charges', value: terms.visit_charges },
    { label: 'Arrangement', value: terms.arrangement },
    { label: 'Payment', value: terms.payment },
    { label: 'Completion of work', value: terms.completion_of_work },
    { label: 'Vendor Code', value: terms.vendor_code },
  ];

  return rows.filter((r) => String(r.value || '').trim().length > 0);
}

export function serializeQuotationTermsToNotes(
  input: Partial<QuotationTerms>,
  gstNumber?: string | null,
  applyGst: boolean = true,
): string {
  const terms = normalizeQuotationTerms(input, applyGst);
  const rows = buildQuotationTermRows(terms, gstNumber);

  const listItemsHtml = rows
    .map((r) => `<li><strong>${escapeHtml(r.label)}:</strong> ${escapeHtml(r.value)}</li>`)
    .join('');

  const htmlParts: string[] = [];
  if (listItemsHtml) {
    htmlParts.push(`<ul>${listItemsHtml}</ul>`);
  }
  if (terms.additional_notes) {
    htmlParts.push(terms.additional_notes);
  }

  const safeJson = JSON.stringify(terms).replace(/-->/g, '--\\u003E');
  return `${htmlParts.join('\n')}\n${QUOTATION_TERMS_MARKER_PREFIX}${safeJson}${QUOTATION_TERMS_MARKER_SUFFIX}`.trim();
}

export function parseQuotationTermsFromNotes(
  notes: string | null | undefined,
): QuotationTerms | null {
  if (!notes || typeof notes !== 'string') return null;
  const startIdx = notes.indexOf(QUOTATION_TERMS_MARKER_PREFIX);
  if (startIdx === -1) return null;

  const jsonStart = startIdx + QUOTATION_TERMS_MARKER_PREFIX.length;
  const endIdx = notes.indexOf(QUOTATION_TERMS_MARKER_SUFFIX, jsonStart);
  if (endIdx === -1) return null;

  const rawJson = notes.slice(jsonStart, endIdx).trim();
  if (!rawJson) return null;

  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      gst: typeof parsed.gst === 'string' ? parsed.gst : '',
      validity: typeof parsed.validity === 'string' ? parsed.validity : '',
      visit_charges: typeof parsed.visit_charges === 'string' ? parsed.visit_charges : '',
      arrangement: typeof parsed.arrangement === 'string' ? parsed.arrangement : '',
      payment: typeof parsed.payment === 'string' ? parsed.payment : '',
      completion_of_work:
        typeof parsed.completion_of_work === 'string' ? parsed.completion_of_work : '',
      vendor_code: typeof parsed.vendor_code === 'string' ? parsed.vendor_code : '',
      additional_notes:
        typeof parsed.additional_notes === 'string' ? parsed.additional_notes : '',
    };
  } catch {
    return null;
  }
}

export function stripQuotationTermsMarker(notes: string | null | undefined): string {
  if (!notes || typeof notes !== 'string') return '';
  return notes
    .replace(/<!--GSS_TERMS:[\s\S]*?-->/g, '')
    .trim();
}

export function htmlToPlainLines(html: string | null | undefined): string[] {
  const cleaned = stripQuotationTermsMarker(html)
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<\/li>/gi, '')
    .replace(/<p[^>]*>/gi, '\n')
    .replace(/<\/p>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

  return cleaned
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}
