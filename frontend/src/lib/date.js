const IST_TIMEZONE = 'Asia/Kolkata';

/**
 * Format a UTC ISO string or Date in Indian Standard Time (IST).
 */
export function formatIST(value, options = {}) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';

  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: IST_TIMEZONE,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      ...options,
    }).format(date) + ' IST'
  );
}

/**
 * Convert an HTML datetime-local value (interpreted as IST) to a UTC ISO string.
 * Example: "2026-12-10T17:30" -> "2026-12-10T12:00:00.000Z"
 */
export function istInputToUtcIso(localDateTimeStr) {
  if (!localDateTimeStr) return null;
  const normalized = localDateTimeStr.length === 16 ? `${localDateTimeStr}:00` : localDateTimeStr;
  const date = new Date(`${normalized}+05:30`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

/**
 * Convert a UTC ISO string to an HTML datetime-local string in IST (YYYY-MM-DDTHH:mm).
 */
export function utcIsoToIstInput(utcIso) {
  if (!utcIso) return '';
  const date = new Date(utcIso);
  if (Number.isNaN(date.getTime())) return '';

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const get = (type) => parts.find((p) => p.type === type)?.value || '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}`;
}
