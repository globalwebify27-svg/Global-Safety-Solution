function addMonthsUtcClamped(year: number, monthIndex0: number, day: number, monthsToAdd: number): { year: number; monthIndex0: number; day: number } {
  const totalMonths = year * 12 + monthIndex0 + monthsToAdd;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex0 = ((totalMonths % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex0 + 1, 0)).getUTCDate();
  return {
    year: targetYear,
    monthIndex0: targetMonthIndex0,
    day: Math.min(day, lastDayOfTargetMonth),
  };
}

export function computeExpiryDate(issueDateInput: Date | string, validityPeriod: string): Date {
  const issueDateStr = toIstDateString(issueDateInput) || getTodayIstDateString();
  const [year, month1, day] = issueDateStr.split('-').map(Number);
  const monthIndex0 = month1 - 1;

  const vp = (validityPeriod || '1y').trim().toLowerCase();
  let monthsToAdd = 12;

  if (vp === '1y' || vp === '1 year' || vp === '1 years') {
    monthsToAdd = 12;
  } else if (vp === '2y' || vp === '2 year' || vp === '2 years') {
    monthsToAdd = 24;
  } else if (vp === '3y' || vp === '3 year' || vp === '3 years') {
    monthsToAdd = 36;
  } else if (
    vp === '1/2y' ||
    vp === '1/2 year' ||
    vp === '0.5y' ||
    vp === '6m' ||
    vp === '6 month' ||
    vp === '6 months'
  ) {
    monthsToAdd = 6;
  }

  const target = addMonthsUtcClamped(year, monthIndex0, day, monthsToAdd);
  // Issue Date + Validity Period - 1 Day (stored as UTC midnight matching @db.Date)
  return new Date(Date.UTC(target.year, target.monthIndex0, target.day - 1));
}

export type CertificateLifecycleStatus = 'ACTIVE' | 'EXPIRING' | 'EXPIRED';

const IST_OFFSET_MS = 330 * 60 * 1000; // UTC+05:30 (Asia/Kolkata)

/**
 * Returns the calendar date (YYYY-MM-DD) in Asia/Kolkata (IST).
 */
export function getTodayIstDateString(now: Date = new Date()): string {
  const istShifted = new Date(now.getTime() + IST_OFFSET_MS);
  const y = istShifted.getUTCFullYear();
  const m = String(istShifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(istShifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Extracts a YYYY-MM-DD calendar date without UTC/local midnight off-by-one drift.
 * - For date-only strings ("2026-06-15") or Prisma @db.Date midnight-UTC Dates ("2026-06-15T00:00:00.000Z"),
 *   returns "2026-06-15".
 * - For arbitrary timestamps, converts to Asia/Kolkata calendar date.
 */
export function toIstDateString(input: Date | string | null | undefined): string | null {
  if (!input) return null;
  if (typeof input === 'string') {
    const clean = input.trim();
    const dateOnlyMatch = clean.match(/^(\d{4}-\d{2}-\d{2})$/);
    if (dateOnlyMatch) return dateOnlyMatch[1];
    const midnightUtcMatch = clean.match(/^(\d{4}-\d{2}-\d{2})T00:00:00(?:\.000)?Z$/);
    if (midnightUtcMatch) return midnightUtcMatch[1];
  }

  const parsed = input instanceof Date ? input : new Date(input);
  if (isNaN(parsed.getTime())) return null;

  // Prisma returns MySQL @db.Date columns as UTC 00:00:00.000Z Date objects
  if (
    parsed.getUTCHours() === 0 &&
    parsed.getUTCMinutes() === 0 &&
    parsed.getUTCSeconds() === 0 &&
    parsed.getUTCMilliseconds() === 0
  ) {
    const y = parsed.getUTCFullYear();
    const m = String(parsed.getUTCMonth() + 1).padStart(2, '0');
    const d = String(parsed.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  return getTodayIstDateString(parsed);
}

/**
 * Computes signed calendar day difference: (expiryDate - todayInIST).
 * 0 = expires today, positive = days remaining, negative = days overdue.
 */
export function diffDaysFromIstToday(
  expiryInput: Date | string,
  now: Date = new Date(),
): number | null {
  const expiryStr = toIstDateString(expiryInput);
  if (!expiryStr) return null;
  const todayStr = getTodayIstDateString(now);

  const [ey, em, ed] = expiryStr.split('-').map(Number);
  const [ty, tm, td] = todayStr.split('-').map(Number);
  const expUtc = Date.UTC(ey, em - 1, ed);
  const todayUtc = Date.UTC(ty, tm - 1, td);

  return Math.round((expUtc - todayUtc) / (1000 * 60 * 60 * 24));
}

/**
 * Computes normalized lifecycle status (`ACTIVE`, `EXPIRING`, `EXPIRED`) using IST dates.
 */
export function computeCertificateStatus(
  expiryInput: Date | string | null | undefined,
  leadDays: number | null | undefined = 30,
  now: Date = new Date(),
): { status: CertificateLifecycleStatus; daysRemaining: number | null } {
  if (!expiryInput) {
    return { status: 'ACTIVE', daysRemaining: null };
  }

  const daysRemaining = diffDaysFromIstToday(expiryInput, now);
  if (daysRemaining === null) {
    return { status: 'ACTIVE', daysRemaining: null };
  }

  const normalizedLead =
    typeof leadDays === 'number' && !isNaN(leadDays) && leadDays >= 0 ? leadDays : 30;

  if (daysRemaining < 0) {
    return { status: 'EXPIRED', daysRemaining };
  }
  if (daysRemaining <= normalizedLead) {
    return { status: 'EXPIRING', daysRemaining };
  }
  return { status: 'ACTIVE', daysRemaining };
}
