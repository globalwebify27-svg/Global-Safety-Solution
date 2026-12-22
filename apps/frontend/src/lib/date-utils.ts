/**
 * Normalizes validity period strings to canonical labels used in the Edit Certificate UI.
 */
export function normalizeValidityLabel(validityPeriod?: string | null): string {
  const vp = (validityPeriod || "").trim().toLowerCase();
  if (vp === "2y" || vp === "2 year" || vp === "2 years") return "2 Years";
  if (vp === "3y" || vp === "3 year" || vp === "3 years") return "3 Years";
  if (
    vp === "1/2y" ||
    vp === "1/2 year" ||
    vp === "0.5y" ||
    vp === "6m" ||
    vp === "6 month" ||
    vp === "6 months"
  ) {
    return "6 Months";
  }
  return "1 Year";
}

function addMonthsUtcClamped(
  year: number,
  monthIndex0: number,
  day: number,
  monthsToAdd: number,
): { year: number; monthIndex0: number; day: number } {
  const totalMonths = year * 12 + monthIndex0 + monthsToAdd;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex0 = ((totalMonths % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(
    Date.UTC(targetYear, targetMonthIndex0 + 1, 0),
  ).getUTCDate();
  return {
    year: targetYear,
    monthIndex0: targetMonthIndex0,
    day: Math.min(day, lastDayOfTargetMonth),
  };
}

/**
 * Computes YYYY-MM-DD expiry date using Issue Date + Validity Period - 1 Day.
 * Example: 2026-12-22 + 1 Year => 2027-12-21.
 */
export function computeExpiryDateString(
  issueDateInput?: string | Date | null,
  validityPeriod?: string | null,
): string {
  let baseDateStr = "";
  if (typeof issueDateInput === "string" && /^\d{4}-\d{2}-\d{2}/.test(issueDateInput.trim())) {
    baseDateStr = issueDateInput.trim().substring(0, 10);
  } else if (issueDateInput) {
    const parsed = new Date(issueDateInput);
    if (!isNaN(parsed.getTime())) {
      const y = parsed.getFullYear();
      const m = String(parsed.getMonth() + 1).padStart(2, "0");
      const d = String(parsed.getDate()).padStart(2, "0");
      baseDateStr = `${y}-${m}-${d}`;
    }
  }

  if (!baseDateStr) {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    baseDateStr = `${y}-${m}-${d}`;
  }

  const [year, month1, day] = baseDateStr.split("-").map(Number);
  const monthIndex0 = month1 - 1;
  const vp = (validityPeriod || "1y").trim().toLowerCase();

  let monthsToAdd = 12;
  if (vp === "2y" || vp === "2 year" || vp === "2 years") {
    monthsToAdd = 24;
  } else if (vp === "3y" || vp === "3 year" || vp === "3 years") {
    monthsToAdd = 36;
  } else if (
    vp === "1/2y" ||
    vp === "1/2 year" ||
    vp === "0.5y" ||
    vp === "6m" ||
    vp === "6 month" ||
    vp === "6 months"
  ) {
    monthsToAdd = 6;
  }

  const target = addMonthsUtcClamped(year, monthIndex0, day, monthsToAdd);
  const result = new Date(Date.UTC(target.year, target.monthIndex0, target.day - 1));
  return result.toISOString().split("T")[0];
}
