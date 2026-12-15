// A Runna training plan, read from the athlete's Runna calendar feed (iCalendar). Pure: no network, no storage.

export interface PlanWorkout {
  date: string; // YYYY-MM-DD
  week: number;
  type: string;
  km: number | null;
  duration_s: number | null;
}

export interface PlanFeed {
  tz: string | null;
  done: number;
  workouts: PlanWorkout[]; // upcoming, by date
}

export interface Plan {
  next: PlanWorkout | null; // first upcoming workout dated today or later, in the feed's time zone
  race: { date: string; km: number | null; days: number } | null; // the last upcoming RACE, days from today
  week: { index: number; total: number } | null; // next.week, and the highest week number in the feed
  progress: { done: number; total: number }; // COMPLETED_PLAN_WORKOUT count, and done + upcoming
}

const KM_PER_MILE = 1.609344;

/** Decodes a feed: unfolds at the byte level first (RFC 5545 folds by octets, so a fold can split a character). */
export function decodeFeed(bytes: Uint8Array): string {
  const out = new Uint8Array(bytes.length);
  let n = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i] as number;
    if (b === 0x0d && bytes[i + 1] === 0x0a && isFoldChar(bytes[i + 2])) i += 2;
    else if (b === 0x0a && isFoldChar(bytes[i + 1])) i += 1;
    else out[n++] = b;
  }
  return new TextDecoder().decode(out.subarray(0, n));
}

function isFoldChar(b: number | undefined): boolean {
  return b === 0x20 || b === 0x09;
}

function unfold(ics: string): string {
  return ics.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "");
}

function parseDistance(summary: string): number | null {
  const last = summary.split("•").pop()?.replace(/ /g, " ").trim() ?? "";
  const m = /^(\d+(?:[.,]\d+)?)\s*(km|mi)$/.exec(last);
  if (!m) return null;
  const value = Number((m[1] as string).replace(",", "."));
  const km = m[2] === "mi" ? value * KM_PER_MILE : value;
  return Math.round(km * 100) / 100;
}

function parseDate(value: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(value);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export function parseRunnaFeed(ics: string): PlanFeed | null {
  const text = unfold(ics);
  if (!text.includes("PRODID:-//Runna//")) return null;
  let tz: string | null = null;
  let done = 0;
  const workouts: PlanWorkout[] = [];
  for (const block of text.split("BEGIN:VEVENT\n").slice(1)) {
    const body = block.split("END:VEVENT")[0] ?? "";
    const props = new Map<string, string>();
    for (const line of body.split("\n")) {
      const colon = line.indexOf(":");
      if (colon < 1) continue;
      const name = (line.slice(0, colon).split(";")[0] as string).toUpperCase();
      if (!props.has(name)) props.set(name, line.slice(colon + 1).trim());
    }
    const uid = props.get("UID") ?? "";
    const upcoming = uid.startsWith("UPCOMING_PLAN_WORKOUT-");
    if (!upcoming && !uid.startsWith("COMPLETED_PLAN_WORKOUT-")) continue;
    tz ??= props.get("X-USER-TIMEZONE") || null;
    if (!upcoming) {
      done++;
      continue;
    }
    const id = /_plan_week_(\d+)_([A-Z_]+?)_\d+$/.exec(uid);
    const date = parseDate(props.get("DTSTART") ?? "");
    if (!id || !date) continue;
    // Empty, zero, negative or not a number: no estimate.
    const duration = Number(props.get("X-WORKOUT-ESTIMATED-DURATION") ?? Number.NaN);
    workouts.push({
      date,
      week: Number(id[1]),
      type: id[2] as string,
      km: parseDistance(props.get("SUMMARY") ?? ""),
      duration_s: Number.isFinite(duration) && duration > 0 ? duration : null,
    });
  }
  if (done === 0 && workouts.length === 0) return null;
  workouts.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { tz, done, workouts };
}

export function localDate(now: number, tz: string | null): string {
  const format = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(now);
  if (tz) {
    try {
      return format(tz);
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
    }
  }
  return format("UTC");
}

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / 86_400_000;
}

export function planView(feed: PlanFeed, now: number): Plan {
  const today = localDate(now, feed.tz);
  const upcoming = feed.workouts.filter((w) => w.date >= today);
  const next = upcoming[0] ?? null;
  const race = [...upcoming].reverse().find((w) => w.type === "RACE");
  return {
    next,
    race: race ? { date: race.date, km: race.km, days: dayNumber(race.date) - dayNumber(today) } : null,
    week: next ? { index: next.week, total: Math.max(...feed.workouts.map((w) => w.week)) } : null,
    progress: { done: feed.done, total: feed.done + feed.workouts.length },
  };
}
