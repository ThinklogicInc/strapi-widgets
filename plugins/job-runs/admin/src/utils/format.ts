/**
 * Formatting for the admin pages, as decided in the v0.4.1 review (Q1, Q2, Q7): relative times in
 * lists and absolute ones in details (the viewer's timezone, with the UTC offset), compact
 * durations, shortened IDs. Plain `Intl`: no date library.
 */

const pad = (n: number) => String(n).padStart(2, '0');

/** `2026-12-01 11:52:50 (UTC−6)` in the viewer's timezone. */
export const absoluteTime = (iso: string, timeZone?: string) => {
  const date = new Date(iso);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'shortOffset',
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value])
  );
  // `shortOffset` gives "GMT-6", "GMT+5:30", or "GMT" (sometimes "GMT+0") for UTC itself.
  const raw = String(parts.timeZoneName ?? 'GMT').replace(/^GMT/, 'UTC');
  const offset = raw === 'UTC+0' || raw === 'UTC-0' ? 'UTC' : raw.replace('-', '−');
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} (${offset})`;
};

/** `11:52:50.529`: a log line's time to the millisecond, in the viewer's timezone (run detail). */
export const logTime = (iso: string, timeZone?: string) => {
  const date = new Date(iso);
  const time = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(date);
  return `${time}.${String(date.getUTCMilliseconds()).padStart(3, '0')}`;
};

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
  ['second', 1000],
];

/** "5 minutes ago", "in 2 hours" (the locale's wording), "now" under 5 seconds. */
export const relativeTime = (iso: string, locale = 'en', now = Date.now()) => {
  const diff = new Date(iso).getTime() - now;
  if (Math.abs(diff) < 5000)
    return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(0, 'second');
  const [unit, size] = UNITS.find(([, ms]) => Math.abs(diff) >= ms) ?? ['second', 1000];
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(
    Math.round(diff / size),
    unit
  );
};

/** `850 ms`, `12.4 s`, `1m 23s`, `1h 02m` (Q2). */
export const duration = (ms: number) => {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1).replace(/\.0$/, '')} s`;
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m ${pad(Math.floor((ms % 60_000) / 1000))}s`;
  return `${Math.floor(minutes / 60)}h ${pad(minutes % 60)}m`;
};

/** `01M8SB…TYC6`: first 6 and last 4 characters of a run ID (Q7). */
export const shortRunId = (runId: string) =>
  runId.length > 12 ? `${runId.slice(0, 6)}…${runId.slice(-4)}` : runId;

/** Cut to `max` characters with "…" (host names: 24, Q7). */
export const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

const isNumber = (part: string) => /^\d+$/.test(part);

/**
 * A cron expression in words for the common shapes ("Every 15 minutes", "Daily at 02:00",
 * "Mondays at 06:00", "Hourly"), or `null` to show the expression itself. Strapi cron takes 5 or 6
 * fields (seconds first). No cron library: the plugin has no runtime dependencies.
 */
export const scheduleInWords = (expression: string): string | null => {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5 && fields.length !== 6) return null;
  const [second, minute, hour, day, month, weekday] =
    fields.length === 6 ? fields : ['0', ...fields];
  if (day !== '*' || month !== '*' || second === undefined) return null;
  if (second !== '0') {
    return second === '*' && minute === '*' && hour === '*' && weekday === '*'
      ? 'Every second'
      : null;
  }
  const every = /^\*\/(\d+)$/;
  if (weekday === '*' && hour === '*' && minute && every.test(minute)) {
    const n = Number(every.exec(minute)?.[1]);
    return n === 1 ? 'Every minute' : `Every ${n} minutes`;
  }
  if (weekday === '*' && hour === '*' && minute === '*') return 'Every minute';
  if (weekday === '*' && hour === '*' && minute === '0') return 'Hourly';
  if (weekday === '*' && hour && every.test(hour) && minute === '0') {
    return `Every ${Number(every.exec(hour)?.[1])} hours`;
  }
  if (!minute || !hour || !isNumber(minute) || !isNumber(hour)) return null;
  const at = `${pad(Number(hour))}:${pad(Number(minute))}`;
  if (weekday === '*') return `Daily at ${at}`;
  const DAYS = [
    'Sundays',
    'Mondays',
    'Tuesdays',
    'Wednesdays',
    'Thursdays',
    'Fridays',
    'Saturdays',
  ];
  if (weekday && isNumber(weekday) && Number(weekday) <= 7)
    return `${DAYS[Number(weekday) % 7]} at ${at}`;
  if (weekday === '1-5') return `Weekdays at ${at}`;
  return null;
};

/** `512 bytes`, `5 KB`, `19.5 KB`, `1.2 MB` (1 KB = 1,024 bytes, like `maxDataBytes`). */
export const bytes = (n: number) => {
  if (n < 1024) return `${n} bytes`;
  const [value, unit] = n < 1024 * 1024 ? [n / 1024, 'KB'] : [n / (1024 * 1024), 'MB'];
  return `${value.toFixed(1).replace(/\.0$/, '')} ${unit}`;
};
