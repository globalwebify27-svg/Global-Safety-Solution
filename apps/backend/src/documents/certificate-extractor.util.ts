import * as path from 'path';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
} from 'pdf-lib';
import { computeCertificateStatus, toIstDateString } from '../common/utils/date-utils';

export interface SimpleClientRef {
  id: string;
  name: string;
}

export interface SimpleProjectRef {
  id: string;
  name: string;
  client_id: string;
}

export interface ExtractedCertificatePreview {
  certificate_name: string;
  file_type: 'PDF' | 'IMAGE' | 'DOC';
  certificate_number: string;
  certificate_type: string;
  issuing_authority: string;
  notification_lead_days: number;
  client_id: string;
  project_id: string;
  detected_client_name: string;
  detected_project_name: string;
  client_match_status: 'MATCHED' | 'NOT_FOUND' | 'UNSPECIFIED';
  issue_date: string;
  expiry_date: string;
  notes: string;
  computed_status: 'ACTIVE' | 'EXPIRING' | 'EXPIRED';
  days_remaining: number | null;
  extraction_mode: 'PDF_TEXT' | 'SCANNED_OR_IMAGE' | 'FILENAME_ONLY';
  is_scanned_fallback: boolean;
  warnings: string[];
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

export function normalizeOrgName(input: string): string {
  return String(input || '')
    .toLowerCase()
    .replace(/\bm\s*\/\s*s\.?\b/gi, ' ')
    .replace(/\b(private\s+limited|pvt\.?\s*ltd\.?|limited|ltd\.?|llp|inc\.?|corp\.?)\b/gi, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function parseFlexibleDateToIso(raw: string): string | null {
  if (!raw) return null;
  const s = raw.trim().replace(/(\d+)(st|nd|rd|th)\b/gi, '$1');

  // 1. YYYY-MM-DD or YYYY/MM/DD
  let m = s.match(/\b(19\d{2}|20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // 2. DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  m = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](19\d{2}|20\d{2})\b/);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    const y = Number(m[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // 3. DD MMM YYYY or DD MMMM YYYY (e.g., 10 May 2023)
  m = s.match(/\b(\d{1,2})\s+([A-Za-z]{3,9})[,\s]+(19\d{2}|20\d{2})\b/);
  if (m) {
    const d = Number(m[1]);
    const mo = MONTH_MAP[m[2].toLowerCase()];
    const y = Number(m[3]);
    if (mo && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // 4. MMM DD, YYYY (e.g., May 10, 2023)
  m = s.match(/\b([A-Za-z]{3,9})\s+(\d{1,2})[,\s]+(19\d{2}|20\d{2})\b/);
  if (m) {
    const mo = MONTH_MAP[m[1].toLowerCase()];
    const d = Number(m[2]);
    const y = Number(m[3]);
    if (mo && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  return null;
}

function decodePdfLiteralString(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1];
      if (next === 'n') {
        out += '\n';
        i++;
      } else if (next === 'r') {
        out += '\r';
        i++;
      } else if (next === 't') {
        out += '\t';
        i++;
      } else if (next === '(' || next === ')' || next === '\\') {
        out += next;
        i++;
      } else if (/[0-7]/.test(next)) {
        const oct = raw.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0] || '';
        out += String.fromCharCode(parseInt(oct, 8));
        i += oct.length;
      } else {
        out += next;
        i++;
      }
    } else {
      out += ch;
    }
  }
  return out;
}

function parseToUnicodeCMap(cmapText: string): Map<number, string> {
  const map = new Map<number, string>();

  const bfCharBlocks = cmapText.match(/beginbfchar[\s\S]*?endbfchar/g) || [];
  for (const block of bfCharBlocks) {
    const pairs = block.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g);
    for (const pair of pairs) {
      const src = parseInt(pair[1], 16);
      const dstHex = pair[2];
      let decoded = '';
      for (let i = 0; i + 3 < dstHex.length; i += 4) {
        decoded += String.fromCharCode(parseInt(dstHex.slice(i, i + 4), 16));
      }
      if (!decoded && dstHex.length === 2) {
        decoded = String.fromCharCode(parseInt(dstHex, 16));
      }
      if (decoded) map.set(src, decoded);
    }
  }

  const bfRangeBlocks = cmapText.match(/beginbfrange[\s\S]*?endbfrange/g) || [];
  for (const block of bfRangeBlocks) {
    const ranges = block.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g);
    for (const r of ranges) {
      const start = parseInt(r[1], 16);
      const end = parseInt(r[2], 16);
      let dst = parseInt(r[3], 16);
      if (end - start <= 512) {
        for (let code = start; code <= end; code++) {
          map.set(code, String.fromCharCode(dst));
          dst++;
        }
      }
    }
  }

  return map;
}

function decodePdfHexString(hexRaw: string, cmap?: Map<number, string>): string {
  const clean = hexRaw.replace(/[^0-9A-Fa-f]/g, '');
  if (!clean) return '';

  // UTF-16BE BOM check
  if (clean.toUpperCase().startsWith('FEFF') && clean.length >= 8) {
    let out = '';
    for (let i = 4; i + 3 < clean.length; i += 4) {
      out += String.fromCharCode(parseInt(clean.slice(i, i + 4), 16));
    }
    return out;
  }

  if (cmap && cmap.size > 0 && clean.length % 4 === 0) {
    let mapped = '';
    for (let i = 0; i + 3 < clean.length; i += 4) {
      const code = parseInt(clean.slice(i, i + 4), 16);
      mapped += cmap.get(code) ?? (code >= 32 && code <= 126 ? String.fromCharCode(code) : '');
    }
    if (mapped.trim()) return mapped;
  }

  let ascii = '';
  for (let i = 0; i + 1 < clean.length; i += 2) {
    const code = parseInt(clean.slice(i, i + 2), 16);
    if (cmap && cmap.has(code)) {
      ascii += cmap.get(code);
    } else if (code >= 32 && code <= 126) {
      ascii += String.fromCharCode(code);
    }
  }
  return ascii;
}

function extractTextTokensFromContentStream(
  content: string,
  fontCmaps: Map<string, Map<number, string>>,
): string {
  const lines: string[] = [];
  let currentCmap: Map<number, string> | undefined;

  const btBlocks = content.match(/BT[\s\S]*?ET/g) || [content];
  for (const block of btBlocks) {
    let lineBuf = '';
    // Match font changes (/F1 10 Tf), literal strings (...), hex strings <...>, and line breaks
    const tokenRegex =
      /\/([A-Za-z0-9_+.-]+)\s+[\d.]+\s+Tf|\((?:\\.|[^\\()])*\)|<([0-9A-Fa-f\s]+)>|\b(?:Td|TD|T\*|Tm)\b/g;

    let match: RegExpExecArray | null;
    while ((match = tokenRegex.exec(block)) !== null) {
      const tok = match[0];
      if (match[1]) {
        currentCmap = fontCmaps.get(match[1]);
      } else if (tok === 'T*' || tok === 'Td' || tok === 'TD' || tok === 'Tm') {
        if (lineBuf.trim()) {
          lines.push(lineBuf.trim());
          lineBuf = '';
        }
      } else if (tok.startsWith('(') && tok.endsWith(')')) {
        lineBuf += decodePdfLiteralString(tok.slice(1, -1));
      } else if (tok.startsWith('<') && tok.endsWith('>')) {
        lineBuf += decodePdfHexString(match[2] || '', currentCmap);
      }
    }
    if (lineBuf.trim()) {
      lines.push(lineBuf.trim());
    }
  }

  return lines.join('\n');
}

/**
 * Zero-dependency Tier-1 PDF text & metadata extractor powered by pdf-lib's stream decoder.
 */
export async function extractTextFromPdfBuffer(buffer: Buffer): Promise<{
  text: string;
  title: string;
  pageCount: number;
}> {
  const pdfDoc = await PDFDocument.load(buffer, {
    ignoreEncryption: true,
    updateMetadata: false,
  });

  const title = (pdfDoc.getTitle() || '').trim();
  const pages = pdfDoc.getPages();
  const maxPages = Math.min(pages.length, 5);
  const extractedPages: string[] = [];

  for (let i = 0; i < maxPages; i++) {
    const page = pages[i];
    const context = page.doc.context;

    // Collect ToUnicode CMaps from page Resources -> Font if present
    const fontCmaps = new Map<string, Map<number, string>>();
    try {
      const resources = page.node.lookupMaybe(PDFName.of('Resources'), PDFDict);
      const fonts = resources?.lookupMaybe(PDFName.of('Font'), PDFDict);
      if (fonts) {
        for (const [key, val] of fonts.entries()) {
          const fontDict = val instanceof PDFRef ? context.lookup(val) : val;
          if (fontDict instanceof PDFDict) {
            const toUniRef = fontDict.get(PDFName.of('ToUnicode'));
            const toUniStream = toUniRef instanceof PDFRef ? context.lookup(toUniRef) : toUniRef;
            if (toUniStream instanceof PDFRawStream) {
              const decodedBytes = decodePDFRawStream(toUniStream).decode();
              const cmapStr = Buffer.from(decodedBytes).toString('latin1');
              const parsed = parseToUnicodeCMap(cmapStr);
              if (parsed.size > 0) {
                fontCmaps.set(key.decodeText(), parsed);
              }
            }
          }
        }
      }
    } catch {
      // Continue without CMaps if font dictionary uses non-standard structure
    }

    const contents = page.node.get(PDFName.of('Contents'));
    const streamRefs: PDFStream[] = [];
    const lookedUp = contents instanceof PDFRef ? context.lookup(contents) : contents;
    if (lookedUp instanceof PDFRawStream) {
      streamRefs.push(lookedUp);
    } else if (lookedUp instanceof PDFArray) {
      for (let j = 0; j < lookedUp.size(); j++) {
        const item = context.lookup(lookedUp.get(j));
        if (item instanceof PDFRawStream) {
          streamRefs.push(item);
        }
      }
    }

    let rawContent = '';
    for (const s of streamRefs) {
      try {
        if (s instanceof PDFRawStream) {
          const decoded = decodePDFRawStream(s).decode();
          rawContent += Buffer.from(decoded).toString('latin1') + '\n';
        }
      } catch {
        // Fallback silently on unsupported filter
      }
    }

    if (rawContent) {
      const pageText = extractTextTokensFromContentStream(rawContent, fontCmaps);
      if (pageText.trim()) extractedPages.push(pageText);
    }
  }

  return {
    text: extractedPages.join('\n'),
    title,
    pageCount: pages.length,
  };
}

function cleanFilenameToTitle(originalName: string): string {
  const base = path.basename(originalName || 'Certificate', path.extname(originalName || ''));
  return base.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Historical Certificate';
}

function detectFileType(originalName: string, mimetype?: string): 'PDF' | 'IMAGE' | 'DOC' {
  const ext = path.extname(originalName || '').toLowerCase();
  const mime = String(mimetype || '').toLowerCase();
  if (ext === '.pdf' || mime.includes('pdf')) return 'PDF';
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext) || mime.startsWith('image/')) {
    return 'IMAGE';
  }
  return 'DOC';
}

function inferCertificateType(text: string, fallbackName: string): string {
  const combined = `${text}\n${fallbackName}`.toLowerCase();
  if (/\b(crane|hoist|lifting|slings|shackle|gantry|forklift|chain pulley|tpi)\b/.test(combined)) {
    return 'TPI Lifting';
  }
  if (/\b(fire\s*noc|fire\s*safety|extinguisher|hydrant)\b/.test(combined)) {
    return 'Fire Safety';
  }
  if (/\b(calibrat|nabl|gauge|weighing|load cell|micrometer)\b/.test(combined)) {
    return 'Calibration';
  }
  if (/\b(pressure vessel|boiler|compressor|air receiver)\b/.test(combined)) {
    return 'Pressure Vessel';
  }
  if (/\b(electrical|earthing|megger|panel)\b/.test(combined)) {
    return 'Electrical Safety';
  }
  return 'Safety Certificate';
}

function matchClientAndProject(
  text: string,
  filename: string,
  clients: SimpleClientRef[],
  projects: SimpleProjectRef[],
): {
  clientId: string;
  projectId: string;
  detectedClientName: string;
  detectedProjectName: string;
  matchStatus: 'MATCHED' | 'NOT_FOUND' | 'UNSPECIFIED';
} {
  let detectedClientName = '';
  let detectedProjectName = '';

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    if (!detectedClientName) {
      const m = line.match(
        /^(?:Client(?:\s*Name)?|Issued\s*To|Customer(?:\s*Name)?|Organization|Company(?:\s*Name)?|Name\s*(?:&|and)\s*Address\s*of\s*(?:Client|Occupier|Owner))\s*[:\-]\s*(.+)$/i,
      );
      if (m && m[1].trim().length >= 2) {
        detectedClientName = m[1].trim().replace(/^M\s*\/\s*s\.?\s*/i, '').slice(0, 120);
      } else {
        const msMatch = line.match(/\bM\s*\/\s*s\.?\s+([A-Za-z0-9&.,\-\s]{3,80})/i);
        if (msMatch && !/global safety solution/i.test(msMatch[1])) {
          detectedClientName = msMatch[1].trim();
        }
      }
    }

    if (!detectedProjectName) {
      const pm = line.match(
        /^(?:Project(?:\s*Name)?|Site(?:\s*Name)?|Location|Plant|Work\s*Order)\s*[:\-]\s*(.+)$/i,
      );
      if (pm && pm[1].trim().length >= 2) {
        detectedProjectName = pm[1].trim().slice(0, 120);
      }
    }
  }

  let matchedClient: SimpleClientRef | undefined;
  if (detectedClientName) {
    const normDetected = normalizeOrgName(detectedClientName);
    matchedClient = clients.find((c) => {
      const normC = normalizeOrgName(c.name);
      return (
        normC &&
        (normC === normDetected ||
          (normDetected.length >= 4 && normC.includes(normDetected)) ||
          (normC.length >= 4 && normDetected.includes(normC)))
      );
    });
  }

  // Filename fallback match against existing client list
  if (!matchedClient) {
    const normFile = normalizeOrgName(cleanFilenameToTitle(filename));
    matchedClient = clients.find((c) => {
      const normC = normalizeOrgName(c.name);
      return normC.length >= 4 && normFile.includes(normC);
    });
    if (matchedClient && !detectedClientName) {
      detectedClientName = matchedClient.name;
    }
  }

  let matchedProject: SimpleProjectRef | undefined;
  const candidateProjects = matchedClient
    ? projects.filter((p) => p.client_id === matchedClient!.id)
    : projects;

  if (detectedProjectName) {
    const normProj = normalizeOrgName(detectedProjectName);
    matchedProject = candidateProjects.find((p) => {
      const normP = normalizeOrgName(p.name);
      return (
        normP &&
        (normP === normProj ||
          (normProj.length >= 4 && normP.includes(normProj)) ||
          (normP.length >= 4 && normProj.includes(normP)))
      );
    });
  }

  const matchStatus: 'MATCHED' | 'NOT_FOUND' | 'UNSPECIFIED' = matchedClient
    ? 'MATCHED'
    : detectedClientName
      ? 'NOT_FOUND'
      : 'UNSPECIFIED';

  return {
    clientId: matchedClient?.id || '',
    projectId: matchedProject?.id || '',
    detectedClientName,
    detectedProjectName,
    matchStatus,
  };
}

/**
 * Extracts certificate fields from an uploaded PDF or image buffer (Tier 1 offline parser)
 * without writing any permanent DB records.
 */
export async function parseCertificateMetadata(params: {
  buffer: Buffer;
  originalName: string;
  mimetype?: string;
  clients: SimpleClientRef[];
  projects: SimpleProjectRef[];
}): Promise<ExtractedCertificatePreview> {
  const { buffer, originalName, mimetype, clients, projects } = params;
  const fileType = detectFileType(originalName, mimetype);
  const warnings: string[] = [];

  let extractedText = '';
  let pdfTitle = '';
  let extractionMode: 'PDF_TEXT' | 'SCANNED_OR_IMAGE' | 'FILENAME_ONLY' = 'FILENAME_ONLY';

  if (fileType === 'PDF') {
    try {
      const pdfParsed = await extractTextFromPdfBuffer(buffer);
      extractedText = pdfParsed.text || '';
      pdfTitle = pdfParsed.title || '';
      if (extractedText.replace(/\s+/g, '').length >= 25) {
        extractionMode = 'PDF_TEXT';
      } else {
        extractionMode = 'SCANNED_OR_IMAGE';
        warnings.push('Scanned/image-only PDF detected — verify fields manually.');
      }
    } catch {
      extractionMode = 'SCANNED_OR_IMAGE';
      warnings.push('Could not extract embedded text from PDF — please fill or verify fields manually.');
    }
  } else {
    extractionMode = 'SCANNED_OR_IMAGE';
    warnings.push('Image file uploaded — enter or verify certificate details manually.');
  }

  const lines = extractedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // 1. Certificate Number
  let certificateNumber = '';
  const certNoPatterns = [
    /(?:Certificate\s*(?:No\.?|Number)|Cert\.?\s*(?:No\.?|#)|Ref\.?\s*(?:No\.?|Number)|Report\s*(?:No\.?|Number))\s*[:#\-]?\s*([A-Z0-9][A-Z0-9\/\-_.]{2,40})/i,
    /\b(GSS\/[A-Z0-9\/\-]{3,40})\b/i,
  ];
  for (const pat of certNoPatterns) {
    const m = extractedText.match(pat);
    if (m && m[1]) {
      certificateNumber = m[1].trim();
      break;
    }
  }
  if (!certificateNumber) {
    const fnMatch = originalName.match(/\b([A-Z]{2,6}[-_\/]?\d{4}[-_\/]?\d{2,6})\b/i);
    if (fnMatch) certificateNumber = fnMatch[1].replace(/_/g, '/');
  }

  // 2. Issuing Authority
  let issuingAuthority = '';
  for (const line of lines) {
    const m = line.match(
      /^(?:Issuing\s*Authority|Issued\s*By|Certifying\s*(?:Authority|Agency|Body)|Testing\s*Agency)\s*[:\-]\s*(.+)$/i,
    );
    if (m && m[1].trim().length >= 2) {
      issuingAuthority = m[1].trim().slice(0, 120);
      break;
    }
  }
  if (!issuingAuthority && /global\s+safety\s+solution/i.test(extractedText)) {
    issuingAuthority = 'Global Safety Solution';
  }

  // 3. Issue Date & Expiry Date
  let issueDate = '';
  let expiryDate = '';

  const rangeMatch = extractedText.match(
    /(?:valid|validity)\s*(?:from|period)\s*[:\-]?\s*([^\n]{6,25}?)\s*(?:to|till|upto|until|-)\s*([^\n]{6,25})/i,
  );
  if (rangeMatch) {
    issueDate = parseFlexibleDateToIso(rangeMatch[1]) || '';
    expiryDate = parseFlexibleDateToIso(rangeMatch[2]) || '';
  }

  for (const line of lines) {
    if (!issueDate && /\b(date\s*of\s*issue|issue\s*date|issued\s*on|date\s*of\s*test|test\s*date|inspection\s*date|dated)\b/i.test(line)) {
      issueDate = parseFlexibleDateToIso(line) || '';
    }
    if (!expiryDate && /\b(valid\s*(?:up\s*to|upto|till|until)|expiry\s*date|date\s*of\s*expiry|next\s*due(?:\s*date)?|due\s*date)\b/i.test(line)) {
      expiryDate = parseFlexibleDateToIso(line) || '';
    }
  }

  // 4. Explicit Certificate Type label or heuristic classification
  let certificateType = '';
  for (const line of lines) {
    const m = line.match(/^(?:Certificate\s*Type|Compliance\s*Category|Equipment\s*Type)\s*[:\-]\s*(.+)$/i);
    if (m && m[1].trim().length >= 2) {
      certificateType = m[1].trim().slice(0, 90);
      break;
    }
  }
  const fallbackName = cleanFilenameToTitle(originalName);
  if (!certificateType) {
    certificateType = inferCertificateType(extractedText, fallbackName);
  }

  // 5. Certificate Name
  let certificateName = '';
  const headingLine = lines.find((l) =>
    /^(?:Certificate\s+of\b|Form\s+\d+|Safety\s+Certificate\b|Load\s+Test\s+Certificate\b|Calibration\s+Certificate\b|Fire\s+Safety\b)/i.test(
      l,
    ),
  );
  if (headingLine && headingLine.length <= 120) {
    certificateName = headingLine;
  } else if (pdfTitle && pdfTitle.length >= 4 && !/microsoft word|untitled/i.test(pdfTitle)) {
    certificateName = pdfTitle.slice(0, 120);
  } else {
    certificateName = fallbackName;
  }

  // 6. Notification Lead Days
  let notificationLeadDays = 30;
  const leadMatch = extractedText.match(/notification\s*lead(?:\s*time|\s*days)?\s*[:\-]?\s*(\d{1,3})/i);
  if (leadMatch) {
    const parsedLead = Number(leadMatch[1]);
    if (!isNaN(parsedLead) && parsedLead >= 0 && parsedLead <= 365) {
      notificationLeadDays = parsedLead;
    }
  }

  // 7. Client & Project Match
  const { clientId, projectId, detectedClientName, detectedProjectName, matchStatus } =
    matchClientAndProject(extractedText, originalName, clients, projects);

  if (matchStatus === 'NOT_FOUND' && detectedClientName) {
    warnings.push(`Client "${detectedClientName}" was not found in the website registry.`);
  }

  // 8. Computed IST Status
  const normalizedIssue = issueDate ? toIstDateString(issueDate) || issueDate : '';
  const normalizedExpiry = expiryDate ? toIstDateString(expiryDate) || expiryDate : '';
  const statusInfo = computeCertificateStatus(normalizedExpiry || null, notificationLeadDays);

  if (normalizedIssue && normalizedExpiry && normalizedExpiry < normalizedIssue) {
    warnings.push('Extracted expiry date is earlier than issue date — please review.');
  }

  return {
    certificate_name: certificateName,
    file_type: fileType,
    certificate_number: certificateNumber,
    certificate_type: certificateType,
    issuing_authority: issuingAuthority,
    notification_lead_days: notificationLeadDays,
    client_id: clientId,
    project_id: projectId,
    detected_client_name: detectedClientName,
    detected_project_name: detectedProjectName,
    client_match_status: matchStatus,
    issue_date: normalizedIssue,
    expiry_date: normalizedExpiry,
    notes: '',
    computed_status: statusInfo.status,
    days_remaining: statusInfo.daysRemaining,
    extraction_mode: extractionMode,
    is_scanned_fallback: extractionMode === 'SCANNED_OR_IMAGE',
    warnings,
  };
}
