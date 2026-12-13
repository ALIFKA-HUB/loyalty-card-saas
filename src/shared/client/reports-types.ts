export interface MerchantReportByOutlet {
  outlet_id: string;
  outlet_name: string;
  new_members: number;
  eligible: number;
  returned: number;
  pending: number;
  return_rate: number | null;
  paid_sales: number;
  redemptions: number;
}

export interface MerchantReportData {
  new_members: number;
  paid_sales: number;
  redemptions: number;
  eligible: number;
  returned: number;
  pending: number;
  return_rate: number | null;
  ready_at: string | null;
  as_of: string;
  by_origin_outlet: MerchantReportByOutlet[];
}

export interface AdminPilotCohort {
  cohort: number;
  size: number;
  matured: number;
  returned: number;
  return_rate: number | null;
  ready_at: string | null;
  as_of: string;
}

const PERCENT_FORMATTER = new Intl.NumberFormat("id-ID", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export function formatPercentId(value: number): string {
  if (!Number.isFinite(value)) {
    return "0,0";
  }
  return PERCENT_FORMATTER.format(value);
}

export function currentJakartaMonth(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());

  const year = parts.find((p) => p.type === "year")?.value ?? "2026";
  const month = parts.find((p) => p.type === "month")?.value ?? "12";
  return `${year}-${month}`;
}

export function shiftMonth(ym: string, deltaMonths: number): string {
  if (!MONTH_PATTERN.test(ym)) {
    return currentJakartaMonth();
  }
  const [yearRaw, monthRaw] = ym.split("-");
  const year = Number.parseInt(yearRaw ?? "2026", 10);
  const month = Number.parseInt(monthRaw ?? "1", 10);
  const target = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  const nextYear = target.getUTCFullYear();
  const nextMonth = String(target.getUTCMonth() + 1).padStart(2, "0");
  return `${nextYear}-${nextMonth}`;
}
