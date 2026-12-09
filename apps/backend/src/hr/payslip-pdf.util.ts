import * as fs from 'fs';
import * as path from 'path';

export interface PayslipLineItem {
  name: string;
  amount: number;
}

export interface PayslipAttendanceData {
  total_days: number;
  present: number;
  weekly_off: number;
  week_off_present: number;
  absent: number;
  od_wfh: number;
  el: number;
  lwp: number;
  rhp: number;
  half_leave: number;
  comp_off: number;
  payable_days: number;
}

export interface PayslipPdfData {
  company: {
    name: string;
    cinNumber?: string | null;
    address: string;
    logoBuffer?: Buffer | null;
  };
  period: {
    monthName: string;
    year: number;
  };
  employee: {
    employeeId: string;
    name: string;
    designation: string;
    department: string;
    doj: string;
    grade: string;
    pfNumber: string;
    esiNumber: string;
    bankAccountNumber: string;
    bankName: string;
    uanNumber: string;
    attendanceText: string;
    panNumber: string;
  };
  actuals: PayslipLineItem[];
  earnings: PayslipLineItem[];
  deductions: PayslipLineItem[];
  totals: {
    totalActuals: number;
    grossEarnings: number;
    totalDeductions: number;
    netSalary: number;
  };
  attendance: PayslipAttendanceData;
  jurisdiction?: string | null;
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];

const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : '');
}

function threeDigits(n: number): string {
  if (n === 0) return '';
  if (n < 100) return twoDigits(n);
  return `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ` ${twoDigits(n % 100)}` : ''}`;
}

/**
 * Converts a numeric INR value into Indian English words matching:
 * "Rupees Forty One Thousand Nine Hundred Ninety Three Only."
 */
export function amountInWordsINR(amount: number): string {
  const numVal = Number(amount || 0);
  if (!isFinite(numVal) || numVal === 0) {
    return 'Rupees Zero Only.';
  }

  const isNeg = numVal < 0;
  const abs = Math.abs(numVal);
  const whole = Math.floor(abs);
  const paise = Math.round((abs - whole) * 100);

  let words = '';
  const crore = Math.floor(whole / 10000000);
  const lakh = Math.floor((whole % 10000000) / 100000);
  const thousand = Math.floor((whole % 100000) / 1000);
  const remainder = whole % 1000;

  if (crore > 0) words += `${twoDigits(crore)} Crore `;
  if (lakh > 0) words += `${twoDigits(lakh)} Lakh `;
  if (thousand > 0) words += `${twoDigits(thousand)} Thousand `;
  if (remainder > 0) words += `${threeDigits(remainder)}`;

  words = words.trim() || 'Zero';
  const paiseSuffix = paise > 0 ? ` and ${twoDigits(paise)} Paise` : '';
  return `${isNeg ? 'Minus ' : ''}Rupees ${words}${paiseSuffix} Only.`;
}

export function formatInrAmount(amount: number): string {
  return Number(amount || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatAttendanceCount(val: number): string {
  return Number(val || 0).toFixed(2);
}

export function loadDefaultCompanyLogoBuffer(): Buffer | null {
  const candidates = [
    path.join(__dirname, 'assets', 'gss-logo.png'),
    path.join(__dirname, '..', 'assets', 'gss-logo.png'),
    path.join(process.cwd(), 'assets', 'gss-logo.png'),
    path.join(process.cwd(), 'dist', 'assets', 'gss-logo.png'),
    path.join(process.cwd(), 'src', 'assets', 'gss-logo.png'),
    path.join(process.cwd(), 'apps', 'backend', 'src', 'assets', 'gss-logo.png'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        return fs.readFileSync(p);
      }
    } catch {
      // Ignore unreadable path candidate
    }
  }
  return null;
}

/**
 * Generates a single-page A4 portrait corporate Payslip PDF following PaySlipFormat9.
 */
export function buildPayslipPdfBuffer(data: PayslipPdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const _PDFDocument = require('pdfkit');
    const PDFDocument = _PDFDocument?.default || _PDFDocument;

    const marginX = 28;
    const marginTop = 26;
    const pageWidth = 595.28; // A4 portrait width in pt
    const pageHeight = 841.89; // A4 portrait height in pt
    const contentWidth = pageWidth - marginX * 2; // 539.28pt

    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: marginTop, bottom: 20, left: marginX, right: marginX },
      autoFirstPage: true,
    });

    const buffers: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => buffers.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(buffers)));
    doc.on('error', (err: Error) => reject(err));

    const borderColor = '#1e293b';
    const gridColor = '#94a3b8';
    const headerFill = '#f1f5f9';
    const netFill = '#ecfdf5';
    const textDark = '#0f172a';
    const textMuted = '#475569';

    let y = marginTop;

    // -----------------------------------------------------------------
    // SECTION A: Company Information Header Box
    // -----------------------------------------------------------------
    const logoColW = 96;
    const companyTextColW = contentWidth - logoColW;
    const compNameText = (data.company.name || 'Global Safety Solution').trim();
    const cinText = data.company.cinNumber ? `CIN No.: ${data.company.cinNumber.trim()}` : '';
    const addrText = (data.company.address || '').trim();

    doc.font('Helvetica-Bold').fontSize(13);
    const nameH = doc.heightOfString(compNameText, { width: companyTextColW - 16, align: 'center' });
    doc.font('Helvetica').fontSize(8.5);
    const cinH = cinText ? doc.heightOfString(cinText, { width: companyTextColW - 16, align: 'center' }) + 2 : 0;
    const addrH = addrText ? doc.heightOfString(addrText, { width: companyTextColW - 16, align: 'center' }) + 2 : 0;

    const headerHeight = Math.max(66, Math.ceil(nameH + cinH + addrH + 18));

    // Draw outer box + divider between logo & company text
    doc.lineWidth(0.9).strokeColor(borderColor);
    doc.rect(marginX, y, contentWidth, headerHeight).stroke();
    doc
      .moveTo(marginX + logoColW, y)
      .lineTo(marginX + logoColW, y + headerHeight)
      .stroke();

    if (data.company.logoBuffer) {
      try {
        doc.image(data.company.logoBuffer, marginX + 10, y + 7, {
          fit: [logoColW - 20, headerHeight - 14],
          align: 'center',
          valign: 'center',
        });
      } catch {
        // Fallback silently if custom logo fails image decode
      }
    }

    let textCursorY = y + Math.max(8, (headerHeight - (nameH + cinH + addrH)) / 2);
    doc.fillColor(textDark).font('Helvetica-Bold').fontSize(13);
    doc.text(compNameText, marginX + logoColW + 8, textCursorY, {
      width: companyTextColW - 16,
      align: 'center',
    });
    textCursorY += nameH + 3;

    if (cinText) {
      doc.fillColor(textDark).font('Helvetica-Bold').fontSize(8.5);
      doc.text(cinText, marginX + logoColW + 8, textCursorY, {
        width: companyTextColW - 16,
        align: 'center',
      });
      textCursorY += cinH;
    }

    if (addrText) {
      doc.fillColor(textMuted).font('Helvetica').fontSize(8);
      doc.text(addrText, marginX + logoColW + 8, textCursorY, {
        width: companyTextColW - 16,
        align: 'center',
      });
    }

    y += headerHeight;

    // Month Banner
    const bannerH = 22;
    doc.rect(marginX, y, contentWidth, bannerH).fillAndStroke(headerFill, borderColor);
    doc.fillColor(textDark).font('Helvetica-Bold').fontSize(10);
    doc.text(
      `Salary Slip for the Month of ${data.period.monthName} ${data.period.year}`,
      marginX + 8,
      y + 6,
      { width: contentWidth - 16, align: 'center' },
    );
    y += bannerH;

    // -----------------------------------------------------------------
    // SECTION B: Employee Information Grid (4 balanced columns)
    // -----------------------------------------------------------------
    const empColWidths = [92, 177.64, 92, 177.64];
    const empRows: Array<[string, string, string, string]> = [
      ['Employee ID', data.employee.employeeId || 'N/A', 'DOJ', data.employee.doj || 'N/A'],
      ['Employee Name', data.employee.name || 'N/A', 'Grade', data.employee.grade || 'N/A'],
      ['Designation', data.employee.designation || 'N/A', 'PF No.', data.employee.pfNumber || 'N/A'],
      ['Department', data.employee.department || 'N/A', 'ESI No.', data.employee.esiNumber || 'N/A'],
      ['Bank A/c No.', data.employee.bankAccountNumber || 'N/A', 'Bank Name', data.employee.bankName || 'N/A'],
      ['UAN No.', data.employee.uanNumber || 'N/A', 'PAN No.', data.employee.panNumber || 'N/A'],
      ['Attendance', data.employee.attendanceText || '0.00 out of 0', '', ''],
    ];

    doc.fontSize(8);
    for (let rIdx = 0; rIdx < empRows.length; rIdx++) {
      const [l1, v1, l2, v2] = empRows[rIdx];
      const isAttendanceRow = rIdx === empRows.length - 1;

      doc.font('Helvetica-Bold').fontSize(8);
      const hL1 = doc.heightOfString(l1, { width: empColWidths[0] - 8 });
      const hL2 = l2 ? doc.heightOfString(l2, { width: empColWidths[2] - 8 }) : 0;

      doc.font('Helvetica').fontSize(8);
      const val1W = isAttendanceRow
        ? empColWidths[1] + empColWidths[2] + empColWidths[3] - 12
        : empColWidths[1] - 12;
      const hV1 = doc.heightOfString(`: ${v1}`, { width: val1W });
      const hV2 = l2 ? doc.heightOfString(`: ${v2}`, { width: empColWidths[3] - 12 }) : 0;

      const rowH = Math.max(17, Math.ceil(Math.max(hL1, hL2, hV1, hV2) + 6));

      // Draw row box & vertical separators
      doc.lineWidth(0.5).strokeColor(gridColor);
      doc.rect(marginX, y, contentWidth, rowH).stroke();

      let xCursor = marginX + empColWidths[0];
      doc.moveTo(xCursor, y).lineTo(xCursor, y + rowH).stroke();
      if (!isAttendanceRow) {
        xCursor += empColWidths[1];
        doc.moveTo(xCursor, y).lineTo(xCursor, y + rowH).stroke();
        xCursor += empColWidths[2];
        doc.moveTo(xCursor, y).lineTo(xCursor, y + rowH).stroke();
      }

      // Render left pair
      doc.fillColor(textDark).font('Helvetica-Bold').fontSize(8);
      doc.text(l1, marginX + 5, y + 4, { width: empColWidths[0] - 8 });
      doc.font('Helvetica').fontSize(8);
      doc.text(`: ${v1}`, marginX + empColWidths[0] + 5, y + 4, { width: val1W });

      // Render right pair
      if (!isAttendanceRow) {
        const rightStartX = marginX + empColWidths[0] + empColWidths[1];
        doc.font('Helvetica-Bold').fontSize(8);
        doc.text(l2, rightStartX + 5, y + 4, { width: empColWidths[2] - 8 });
        doc.font('Helvetica').fontSize(8);
        doc.text(`: ${v2}`, rightStartX + empColWidths[2] + 5, y + 4, {
          width: empColWidths[3] - 12,
        });
      }

      y += rowH;
    }

    // Small gap before Section C table
    y += 6;

    // -----------------------------------------------------------------
    // SECTION C: 3 Side-by-Side Tables (Actuals | Earnings | Deductions)
    // -----------------------------------------------------------------
    // Columns: [Actuals Name, Amt, Earnings Name, Amt, Deductions Name, Amt]
    const salCols = [103.76, 76, 103.76, 76, 103.76, 76]; // Sum = 539.28pt

    const salHeaderH = 20;
    doc.lineWidth(0.8).strokeColor(borderColor);
    doc.rect(marginX, y, contentWidth, salHeaderH).fillAndStroke(headerFill, borderColor);

    const headerLabels = [
      { label: 'Actuals', align: 'left' as const },
      { label: 'Amount(Rs)', align: 'right' as const },
      { label: 'Earnings', align: 'left' as const },
      { label: 'Amount(Rs)', align: 'right' as const },
      { label: 'Deductions', align: 'left' as const },
      { label: 'Amount(Rs)', align: 'right' as const },
    ];

    let colX = marginX;
    doc.fillColor(textDark).font('Helvetica-Bold').fontSize(8.5);
    for (let i = 0; i < salCols.length; i++) {
      if (i > 0) {
        doc
          .lineWidth(i === 2 || i === 4 ? 0.9 : 0.5)
          .strokeColor(i === 2 || i === 4 ? borderColor : gridColor)
          .moveTo(colX, y)
          .lineTo(colX, y + salHeaderH)
          .stroke();
      }
      doc.text(headerLabels[i].label, colX + 4, y + 6, {
        width: salCols[i] - 8,
        align: headerLabels[i].align,
      });
      colX += salCols[i];
    }
    y += salHeaderH;

    // Determine dynamic compact scaling so long component lists always stay on 1 A4 page
    const rowCount = Math.max(data.actuals.length, data.earnings.length, data.deductions.length, 1);
    const fixedBottomReserve = 120; // Total + Net/Words + Attendance + Footer Note
    const availableForRows = Math.max(120, pageHeight - 24 - y - fixedBottomReserve);
    const bodyFontSize = rowCount > 14 ? 7.2 : rowCount > 10 ? 7.8 : 8.2;
    const rowPadY = rowCount > 14 ? 3 : 5;

    // Pre-measure all rows cleanly
    doc.font('Helvetica').fontSize(bodyFontSize);
    const measuredHeights: number[] = [];
    for (let i = 0; i < rowCount; i++) {
      const a = data.actuals[i];
      const e = data.earnings[i];
      const d = data.deductions[i];
      const hA = a ? doc.heightOfString(a.name, { width: salCols[0] - 8 }) : 0;
      const hE = e ? doc.heightOfString(e.name, { width: salCols[2] - 8 }) : 0;
      const hD = d ? doc.heightOfString(d.name, { width: salCols[4] - 8 }) : 0;
      measuredHeights.push(Math.max(15, Math.ceil(Math.max(hA, hE, hD) + rowPadY)));
    }

    const totalMeasuredH = measuredHeights.reduce((s, h) => s + h, 0);
    const scaleFactor =
      totalMeasuredH > availableForRows ? Math.max(0.72, availableForRows / totalMeasuredH) : 1;

    const effectiveFontSize =
      scaleFactor < 1 ? Math.max(6.5, Number((bodyFontSize * scaleFactor).toFixed(1))) : bodyFontSize;

    for (let i = 0; i < rowCount; i++) {
      const rowH = Math.max(12, Math.floor(measuredHeights[i] * scaleFactor));
      const a = data.actuals[i];
      const e = data.earnings[i];
      const d = data.deductions[i];

      // Row outer & internal grid lines
      doc.lineWidth(0.4).strokeColor(gridColor);
      doc.rect(marginX, y, contentWidth, rowH).stroke();

      let xC = marginX;
      for (let c = 1; c < salCols.length; c++) {
        xC += salCols[c - 1];
        doc
          .lineWidth(c === 2 || c === 4 ? 0.9 : 0.4)
          .strokeColor(c === 2 || c === 4 ? borderColor : gridColor)
          .moveTo(xC, y)
          .lineTo(xC, y + rowH)
          .stroke();
      }

      doc.fillColor(textDark).font('Helvetica').fontSize(effectiveFontSize);
      const textTopY = y + Math.max(2, rowPadY / 2);

      let cx = marginX;
      if (a) {
        doc.text(a.name, cx + 4, textTopY, { width: salCols[0] - 8 });
        doc.text(formatInrAmount(a.amount), cx + salCols[0] + 4, textTopY, {
          width: salCols[1] - 8,
          align: 'right',
        });
      }
      cx += salCols[0] + salCols[1];

      if (e) {
        doc.text(e.name, cx + 4, textTopY, { width: salCols[2] - 8 });
        doc.text(formatInrAmount(e.amount), cx + salCols[2] + 4, textTopY, {
          width: salCols[3] - 8,
          align: 'right',
        });
      }
      cx += salCols[2] + salCols[3];

      if (d) {
        doc.text(d.name, cx + 4, textTopY, { width: salCols[4] - 8 });
        doc.text(formatInrAmount(d.amount), cx + salCols[4] + 4, textTopY, {
          width: salCols[5] - 8,
          align: 'right',
        });
      }

      y += rowH;
    }

    // -----------------------------------------------------------------
    // SECTION D: Salary Totals Row (Total | Gross | Deduction)
    // -----------------------------------------------------------------
    const totalsH = 20;
    doc.lineWidth(0.8).strokeColor(borderColor);
    doc.rect(marginX, y, contentWidth, totalsH).fillAndStroke(headerFill, borderColor);

    let tx = marginX;
    doc.fillColor(textDark).font('Helvetica-Bold').fontSize(8.5);

    const summaryPairs: Array<[string, string, number, number]> = [
      ['Total', formatInrAmount(data.totals.totalActuals), salCols[0], salCols[1]],
      ['Gross', formatInrAmount(data.totals.grossEarnings), salCols[2], salCols[3]],
      ['Deduction', formatInrAmount(data.totals.totalDeductions), salCols[4], salCols[5]],
    ];

    summaryPairs.forEach(([lbl, val, w1, w2], idx) => {
      if (idx > 0) {
        doc.lineWidth(0.9).strokeColor(borderColor).moveTo(tx, y).lineTo(tx, y + totalsH).stroke();
      }
      doc
        .lineWidth(0.4)
        .strokeColor(gridColor)
        .moveTo(tx + w1, y)
        .lineTo(tx + w1, y + totalsH)
        .stroke();

      doc.text(lbl, tx + 4, y + 6, { width: w1 - 8, align: 'left' });
      doc.text(val, tx + w1 + 4, y + 6, { width: w2 - 8, align: 'right' });
      tx += w1 + w2;
    });
    y += totalsH;

    // -----------------------------------------------------------------
    // SECTION E: Amount in Words + Net Salary
    // -----------------------------------------------------------------
    const wordsColW = salCols[0] + salCols[1] + salCols[2] + salCols[3]; // 359.52pt
    const netLabelW = salCols[4];
    const netValW = salCols[5];
    const wordsText = `In Word: ${amountInWordsINR(data.totals.netSalary)}`;
    const netFormatted = `Rs. ${formatInrAmount(data.totals.netSalary)}`;

    doc.font('Helvetica-Bold').fontSize(8.2);
    const wordsTextH = doc.heightOfString(wordsText, { width: wordsColW - 10 });
    const netRowH = Math.max(24, Math.ceil(wordsTextH + 10));

    // Left 4-col merged box for In Word
    doc.lineWidth(0.8).strokeColor(borderColor);
    doc.rect(marginX, y, wordsColW, netRowH).stroke();

    // Right 2 cols shaded for Net Salary
    doc.rect(marginX + wordsColW, y, netLabelW + netValW, netRowH).fillAndStroke(netFill, borderColor);
    doc
      .lineWidth(0.5)
      .strokeColor(gridColor)
      .moveTo(marginX + wordsColW + netLabelW, y)
      .lineTo(marginX + wordsColW + netLabelW, y + netRowH)
      .stroke();

    doc.fillColor(textDark).font('Helvetica-Bold').fontSize(8.2);
    doc.text(wordsText, marginX + 5, y + Math.max(5, (netRowH - wordsTextH) / 2), {
      width: wordsColW - 10,
    });

    doc.font('Helvetica-Bold').fontSize(8.5);
    doc.text('Net Salary', marginX + wordsColW + 4, y + (netRowH - 9) / 2, {
      width: netLabelW - 8,
      align: 'left',
    });
    doc.font('Helvetica-Bold').fontSize(8.5);
    doc.text(netFormatted, marginX + wordsColW + netLabelW + 4, y + (netRowH - 9) / 2, {
      width: netValW - 8,
      align: 'right',
    });
    y += netRowH;

    // -----------------------------------------------------------------
    // SECTION F: Attendance Summary Row
    // -----------------------------------------------------------------
    const att = data.attendance;
    const attLine = [
      `P: ${formatAttendanceCount(att.present)}`,
      `W/Off: ${formatAttendanceCount(att.weekly_off)}`,
      `WOP: ${formatAttendanceCount(att.week_off_present)}`,
      `A: ${formatAttendanceCount(att.absent)}`,
      `OD/WFH: ${formatAttendanceCount(att.od_wfh)}`,
      `EL: ${formatAttendanceCount(att.el)}`,
      `LWP: ${formatAttendanceCount(att.lwp)}`,
      `RHP: ${formatAttendanceCount(att.rhp)}`,
      `HL: ${formatAttendanceCount(att.half_leave)}`,
      `C/Off: ${formatAttendanceCount(att.comp_off)}`,
    ].join('   ');

    doc.font('Helvetica').fontSize(7.8);
    const attTextH = doc.heightOfString(attLine, { width: contentWidth - 12 });
    const attRowH = Math.max(20, Math.ceil(attTextH + 8));

    doc.lineWidth(0.8).strokeColor(borderColor);
    doc.rect(marginX, y, contentWidth, attRowH).stroke();
    doc.fillColor(textDark).font('Helvetica-Bold').fontSize(7.6);
    doc.text(attLine, marginX + 6, y + (attRowH - attTextH) / 2, {
      width: contentWidth - 12,
      align: 'center',
    });
    y += attRowH + 10;

    // -----------------------------------------------------------------
    // SECTION G: Footer Declaration
    // -----------------------------------------------------------------
    const trimmedJurisdiction = (data.jurisdiction || '').trim();
    const jurisdictionSentence = trimmedJurisdiction
      ? `Subject to ${trimmedJurisdiction} Jurisdiction.`
      : 'Subject to applicable company jurisdiction.';

    doc.fillColor(textDark).font('Helvetica-Bold').fontSize(8);
    doc.text('Note:', marginX, y);
    y += 11;
    doc.fillColor(textMuted).font('Helvetica').fontSize(8);
    doc.text(
      `This is a Computer Generated salary slip hence no signature required. ${jurisdictionSentence}`,
      marginX,
      y,
      { width: contentWidth },
    );

    doc.end();
  });
}
