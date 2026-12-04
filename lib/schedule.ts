import type { Schedule } from "./types";

const weekdays: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export type ZoneParts = { year: number; month: number; day: number; hour: number; minute: number; second: number; weekday: number };

export function partsInZone(date: Date, timeZone: string): ZoneParts {
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone, hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short" });
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) parts[part.type] = part.value;
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour) % 24, minute: Number(parts.minute), second: Number(parts.second), weekday: weekdays[parts.weekday] ?? 0 };
}

function offsetMs(date: Date, timeZone: string): number {
  const parts = partsInZone(date, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - (date.getTime() - date.getMilliseconds());
}

export function zonedEpoch(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const offset = offsetMs(new Date(guess), timeZone);
  let result = guess - offset;
  const adjusted = offsetMs(new Date(result), timeZone);
  if (adjusted !== offset) result = guess - adjusted;
  return result;
}

const minutesOf = (value: string) => {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
};

export function syncDue(schedule: Schedule, now = Date.now()): { due: boolean; slot?: number; reason?: string } {
  if (!schedule.enabled) return { due: false, reason: "disabled" };
  const parts = partsInZone(new Date(now), schedule.timezone);
  if (!schedule.days.includes(parts.weekday)) return { due: false, reason: "not-scheduled-day" };
  const start = minutesOf(schedule.startTime);
  const end = minutesOf(schedule.endTime);
  const current = parts.hour * 60 + parts.minute;
  if (current < start) return { due: false, reason: "before-window" };
  if (current > end) return { due: false, reason: "after-window" };
  const step = schedule.intervalHours > 0 ? Math.round(schedule.intervalHours * 60) : 0;
  const slots: number[] = [];
  if (step) { for (let minute = start; minute <= end; minute += step) slots.push(minute); }
  else slots.push(start);
  const latest = slots.filter((minute) => minute <= current).pop();
  if (latest === undefined) return { due: false, reason: "before-window" };
  const slot = zonedEpoch(parts.year, parts.month, parts.day, Math.floor(latest / 60), latest % 60, schedule.timezone);
  if (schedule.lastRunAt && Date.parse(schedule.lastRunAt) >= slot) return { due: false, reason: "already-ran" };
  return { due: true, slot };
}
