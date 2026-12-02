// Date rules used across the portal. All "today" logic runs in the agency's time zone.
import dayjs, { type Dayjs } from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";
import { env } from "../env.js";

dayjs.extend(utc);
dayjs.extend(timezone);

export const TZ = env.AGENCY_TIMEZONE;

export function now(): Dayjs {
  return dayjs().tz(TZ);
}

/** Today's date in the agency time zone, as YYYY-MM-DD. */
export function today(at: Date = new Date()): string {
  return dayjs(at).tz(TZ).format("YYYY-MM-DD");
}

export function addDays(isoDay: string, days: number): string {
  return dayjs(isoDay).add(days, "day").format("YYYY-MM-DD");
}

export function addMonths(isoDay: string, months: number): string {
  return dayjs(isoDay).add(months, "month").format("YYYY-MM-DD");
}

/** Whole days from `from` to `to` (both YYYY-MM-DD). Negative when `to` is in the past. */
export function daysBetween(from: string, to: string): number {
  return dayjs(to).diff(dayjs(from), "day");
}

/** Monday of the week that contains the given day. */
export function weekStart(isoDay: string): string {
  const d = dayjs(isoDay);
  const dow = d.day(); // 0 = Sunday
  return d.subtract((dow + 6) % 7, "day").format("YYYY-MM-DD");
}

export function monthStart(isoDay: string): string {
  return dayjs(isoDay).startOf("month").format("YYYY-MM-DD");
}

const isWeekend = (d: Dayjs) => d.day() === 0 || d.day() === 6;

/** US federal holidays that move APD business days. Observed dates, computed per year. */
function holidays(year: number): Set<string> {
  const nth = (month: number, weekday: number, n: number) => {
    let d = dayjs(`${year}-${String(month).padStart(2, "0")}-01`);
    while (d.day() !== weekday) d = d.add(1, "day");
    return d.add(7 * (n - 1), "day");
  };
  const last = (month: number, weekday: number) => {
    let d = dayjs(`${year}-${String(month).padStart(2, "0")}-01`).endOf("month").startOf("day");
    while (d.day() !== weekday) d = d.subtract(1, "day");
    return d;
  };
  const observed = (md: string) => {
    let d = dayjs(`${year}-${md}`);
    if (d.day() === 6) d = d.subtract(1, "day");
    if (d.day() === 0) d = d.add(1, "day");
    return d;
  };
  return new Set(
    [
      observed("01-01"), nth(1, 1, 3), nth(2, 1, 3), last(5, 1), observed("06-19"), observed("07-04"),
      nth(9, 1, 1), nth(10, 1, 2), observed("11-11"), nth(11, 4, 4), observed("12-25"),
    ].map((d) => d.format("YYYY-MM-DD")),
  );
}

export function isBusinessDay(d: Dayjs): boolean {
  return !isWeekend(d) && !holidays(d.year()).has(d.format("YYYY-MM-DD"));
}

/** The date n business days after the given day (YYYY-MM-DD), skipping weekends and federal holidays. */
export function addBusinessDays(day: string, n: number): string {
  let d = dayjs(day);
  let left = n;
  while (left > 0) {
    d = d.add(1, "day");
    if (isBusinessDay(d)) left--;
  }
  return d.format("YYYY-MM-DD");
}

/** End of the next business day after the given moment (agency time zone), as a Date. */
export function endOfNextBusinessDay(at: Date): Date {
  let d = dayjs(at).tz(TZ).add(1, "day");
  while (!isBusinessDay(d)) d = d.add(1, "day");
  return d.hour(23).minute(59).second(0).millisecond(0).toDate();
}

/**
 * Oral report deadline to APD for a critical incident.
 * Rule: within 1 hour of discovery. When it happens between 8:00 p.m. and 8:00 a.m.,
 * the oral report may be made between 8:00 and 9:00 a.m. the next morning.
 */
export function criticalOralDeadline(discoveredAt: Date): Date {
  const d = dayjs(discoveredAt).tz(TZ);
  const hour = d.hour();
  if (hour >= 20) return d.add(1, "day").hour(9).minute(0).second(0).millisecond(0).toDate();
  if (hour < 8) return d.hour(9).minute(0).second(0).millisecond(0).toDate();
  return d.add(1, "hour").toDate();
}

/** Written incident form: no later than 1 business day after discovery. */
export function writtenIncidentDeadline(discoveredAt: Date): Date {
  return endOfNextBusinessDay(discoveredAt);
}

export function formatDay(isoDay: string | null | undefined): string {
  return isoDay ? dayjs(isoDay).format("MMM D, YYYY") : "";
}

export function formatMonth(isoDay: string): string {
  return dayjs(isoDay).format("MMMM YYYY");
}
