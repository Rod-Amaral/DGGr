import dayjs, { type Dayjs } from 'dayjs';
import advancedFormat from 'dayjs/plugin/advancedFormat';
import calendar from 'dayjs/plugin/calendar';
import duration from 'dayjs/plugin/duration';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import relativeTime from 'dayjs/plugin/relativeTime';
import utc from 'dayjs/plugin/utc';
import { regexTime } from './regex';

dayjs.extend(advancedFormat);
dayjs.extend(calendar);
dayjs.extend(duration);
dayjs.extend(localizedFormat);
dayjs.extend(relativeTime);
dayjs.extend(utc);

export { dayjs, type Dayjs };

export const FULL_DATE_FORMAT = 'MMMM Do YYYY, h:mm:ss a';

/** Accepts unix ms, ISO strings, or nothing (now), like moment.utc(x).local(). */
export function toTime(value?: number | string | null): Dayjs {
  if (value === null || value === undefined || value === '') return dayjs();
  const t = typeof value === 'number' ? dayjs(value) : dayjs.utc(value).local();
  return t.isValid() ? t : dayjs();
}

export function formatFull(value: Dayjs): string {
  return value.format(FULL_DATE_FORMAT);
}

/** Mute/ban durations travel as nanoseconds. `10m` -> 600e9. Unitless = seconds. */
export function parseTimeInterval(str: string): number {
  const groups = String(str).match(regexTime)?.groups;
  const number = Number(groups?.number ?? NaN);
  if (!Number.isFinite(number)) return NaN;
  const unit = (groups?.unit ?? 's').toLowerCase()[0];
  const seconds = { s: 1, m: 60, h: 3600, d: 86400 }[unit as 's' | 'm' | 'h' | 'd'] ?? 1;
  return number * seconds * 1000 * 1e6;
}

/** "in 5 minutes" style text for a number of seconds from now. */
export function humanizeFromNow(seconds: number): string {
  return dayjs.duration(Math.max(0, seconds), 'seconds').humanize(true);
}

/** Validates a /timestampformat value the way the official client does. */
export function isValidTimestampFormat(format: string): boolean {
  // Same pattern as the official client; `,-\\` is a range (`,` to `\`), so
  // digits, `/`, `:` and upper case letters are allowed too.
  // eslint-disable-next-line no-useless-escape
  return /^[a-z :.,-\\*]+$/i.test(format);
}
