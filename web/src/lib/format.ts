import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
dayjs.extend(relativeTime);
dayjs.extend(utc);
dayjs.extend(timezone);

// Times are always shown in the agency's time zone (Florida), wherever the viewer is.
let TZ = "America/New_York";
export const setAgencyTimezone = (tz: string) => { TZ = tz; };
const zoneName = (d: Date) =>
  new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "short" }).formatToParts(d).find((p) => p.type === "timeZoneName")?.value ?? "";

export const fmtDay = (d?: string | null) => (d ? dayjs(d).format("MMM D, YYYY") : "");
export const fmtShort = (d?: string | null) => (d ? dayjs(d).format("MMM D") : "");
export const fmtDateTime = (d?: string | Date | null) =>
  d ? `${dayjs(d).tz(TZ).format("MMM D, h:mm A")} ${zoneName(new Date(d))}` : "";
export const fmtTime = (d?: string | Date | null) => (d ? dayjs(d).tz(TZ).format("h:mm A") : "");
export const fromNow = (d?: string | Date | null) => (d ? dayjs(d).fromNow() : "");
export const fmtMonth = (d: string) => dayjs(d).format("MMMM YYYY");
export const usd = (v: string | number | null | undefined) =>
  Number(v ?? 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
export const todayIso = () => dayjs().format("YYYY-MM-DD");
export const monthIso = (d = dayjs()) => d.startOf("month").format("YYYY-MM-DD");
export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");
export const personName = (s?: { firstName: string; lastName: string } | null) => (s ? `${s.firstName} ${s.lastName}` : "");

export function daysLabel(days: number | null | undefined) {
  if (days === null || days === undefined) return "No expiry";
  if (days < 0) return `Expired ${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"} ago`;
  if (days === 0) return "Expires today";
  return `${days} day${days === 1 ? "" : "s"} left`;
}

/** "in 42 min", "3 h 10 min left", or "overdue by 1 h 5 min". */
export function countdown(deadline: string | Date, now = new Date()) {
  const ms = new Date(deadline).getTime() - now.getTime();
  const abs = Math.abs(ms);
  const h = Math.floor(abs / 3600_000);
  const m = Math.floor((abs % 3600_000) / 60_000);
  const txt = h >= 48 ? `${Math.round(h / 24)} days` : h ? `${h} h ${m} min` : `${m} min`;
  return { overdue: ms < 0, text: ms < 0 ? `overdue by ${txt}` : `${txt} left`, minutes: ms / 60000 };
}
