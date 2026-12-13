const RUPIAH_FORMATTER = new Intl.NumberFormat("id-ID", {
  maximumFractionDigits: 0,
});

const TIMEZONE_SHORT_LABELS: Record<string, string> = {
  "Asia/Jakarta": "WIB",
  "Asia/Makassar": "WITA",
  "Asia/Jayapura": "WIT",
};

export const ALLOWED_TIMEZONES = [
  { value: "Asia/Jakarta", label: "Asia/Jakarta (WIB)" },
  { value: "Asia/Makassar", label: "Asia/Makassar (WITA)" },
  { value: "Asia/Jayapura", label: "Asia/Jayapura (WIT)" },
] as const;

export type AllowedTimezone = (typeof ALLOWED_TIMEZONES)[number]["value"];

export function formatRupiah(amount: number): string {
  if (!Number.isFinite(amount)) {
    return "Rp0";
  }
  const rounded = Math.trunc(amount);
  if (rounded < 0) {
    return `-Rp${RUPIAH_FORMATTER.format(Math.abs(rounded))}`;
  }
  return `Rp${RUPIAH_FORMATTER.format(rounded)}`;
}

export function formatDateTimeId(
  iso: string | null | undefined,
  timeZone = "Asia/Jakarta",
): string {
  if (!iso) {
    return "—";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }

  const datePart = new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone,
  }).format(date);

  const timePart = new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone,
  })
    .format(date)
    .replace(":", ".");

  const tzLabel = TIMEZONE_SHORT_LABELS[timeZone] ?? "WIB";
  return `${datePart}, ${timePart} ${tzLabel}`;
}

export function formatDateId(
  iso: string | null | undefined,
  timeZone = "Asia/Jakarta",
): string {
  if (!iso) {
    return "—";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }

  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone,
  }).format(date);
}

export function formatTimezoneLabel(timeZone: string): string {
  return TIMEZONE_SHORT_LABELS[timeZone] ?? timeZone;
}

export function toDateInputValue(iso: string | null | undefined): string {
  if (!iso) {
    return "";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function dateInputToIsoEndOfDay(dateValue: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
    return null;
  }
  const parsed = new Date(`${dateValue}T23:59:59+07:00`);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed.toISOString();
}
