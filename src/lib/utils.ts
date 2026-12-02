import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function isValidEmailFormat(email: string): boolean {
  const trimmed = email.trim();
  if (trimmed.length < 5 || trimmed.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

export function getGoogleMapsUrl(lat?: number | null, lng?: number | null): string | null {
  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng)
  ) {
    return null;
  }
  return `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

export function toValidDate(dateInput: Date | string | null | undefined): Date | null {
  if (!dateInput) return null;
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

function createSafeFormatter(
  locale: string,
  options: Intl.DateTimeFormatOptions,
  timezone = 'Africa/Cairo'
): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: timezone });
  } catch {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'Africa/Cairo' });
  }
}

export function formatCairoTime(
  dateInput: Date | string | null | undefined,
  timezone = 'Africa/Cairo'
): string {
  const date = toValidDate(dateInput);
  if (!date) return '—';

  return createSafeFormatter(
    'ar-EG',
    {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    },
    timezone
  ).format(date);
}

export function formatCairoDateTime(
  dateInput: Date | string | null | undefined,
  timezone = 'Africa/Cairo'
): string {
  const date = toValidDate(dateInput);
  if (!date) return '—';

  return createSafeFormatter(
    'ar-EG',
    {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    },
    timezone
  ).format(date);
}

export function formatDurationMinutes(minutes: number | null | undefined): string {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0) return '—';
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h === 0) return `${m} دقيقة`;
  if (m === 0) return `${h} ساعة`;
  return `${h} س ${m} د`;
}

export function parseTimeToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 540; // 09:00 fallback
  return h * 60 + m;
}

export function getCairoDateString(date = new Date(), timezone = 'Africa/Cairo'): string {
  const parts = createSafeFormatter(
    'en-CA',
    {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    },
    timezone
  ).formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  return `${map.year}-${map.month}-${map.day}`;
}

export function downloadCsv(filename: string, headers: string[], rows: string[][]): void {
  const escapeCell = (val: string) => {
    const clean = String(val ?? '').replace(/\r?\n/g, ' ');
    if (clean.includes(',') || clean.includes('"') || clean.includes(';')) {
      return `"${clean.replace(/"/g, '""')}"`;
    }
    return clean;
  };

  const csvContent =
    '\uFEFF' +
    [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
