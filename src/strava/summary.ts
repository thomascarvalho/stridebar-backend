// From Strava activities to the summary the bar shows. Pure: no network, no clock of its own.

import type { Plan } from "../runna/plan.ts";

export type Sport = "run" | "ride" | "all";
export const SPORTS: readonly Sport[] = ["run", "ride", "all"];

/** The fields of Strava's SummaryActivity the summary needs. */
export interface StravaActivity {
  id: number;
  sport_type?: string;
  type?: string;
  /** Metres. */
  distance: number;
  /** Seconds. */
  moving_time: number;
  /** Metres. */
  total_elevation_gain: number;
  /** The local start time, written as if it were UTC: "2026-11-26T07:12:00Z". */
  start_date_local: string;
  /** Seconds east of UTC where the activity took place. */
  utc_offset?: number;
  pr_count?: number;
  achievement_count?: number;
  kudos_count?: number;
}

/** How many weeks the trend goes back, the current one included. */
export const TREND_WEEKS = 12;

export interface Summary {
  v: 1;
  updated_at: string;
  week: { km: number; count: number; elev_m: number; moving_s: number };
  /** Kilometres of each day of the current ISO week, Monday to Sunday. */
  days: number[];
  /** Kilometres of the last 12 ISO weeks, the oldest first, the current one last. */
  weeks: number[];
  /**
   * Weeks in a row with at least one activity, up to the current one (or the last one, while the
   * current one has none yet: the streak is not broken before the week is over). `more` when the
   * streak goes back further than the activities the summary was made from.
   */
  streak: { weeks: number; more: boolean };
  month: { km: number; count: number; elev_m: number; moving_s: number };
  /** Kilometres of each day of the current month, the 1st first: 28 to 31 values. */
  month_days: number[];
  /** Kilometres of each month of the year, January first: 12 values. */
  months: number[];
  ytd: { km: number; count: number; elev_m: number; moving_s: number; longest_km: number; longest_date: string | null };
  last: {
    id: string;
    sport: string;
    km: number;
    moving_s: number;
    pace_s_per_km: number | null;
    elev_m: number;
    date: string;
    pr_count: number;
    achievements: number;
    kudos: number;
  } | null;
  /** The Runna training plan, or null; added by the route, not by `buildSummary`. */
  plan?: Plan | null;
}

const RUNS = ["Run", "TrailRun", "VirtualRun"];
const RIDES = ["Ride", "GravelRide", "MountainBikeRide", "VirtualRide", "EBikeRide"];

export function sportOf(activity: StravaActivity): string {
  return activity.sport_type ?? activity.type ?? "";
}

export function counts(activity: StravaActivity, sport: Sport): boolean {
  const type = sportOf(activity);
  if (sport === "run") return RUNS.includes(type);
  if (sport === "ride") return RIDES.includes(type);
  return RUNS.includes(type) || RIDES.includes(type);
}

const DAY_MS = 86_400_000;
const km = (metres: number) => Math.round(metres / 100) / 10;
const whole = (n: number | undefined) => (typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0);

/** The local day of an activity, as days since 1970-01-01. */
function localDay(activity: StravaActivity): number {
  return Math.floor(Date.parse(activity.start_date_local) / DAY_MS);
}

/** Days since 1970-01-01 of the Monday that starts the ISO week of `day`. 1970-01-01 was a Thursday. */
export function mondayOf(day: number): number {
  return day - ((((day + 3) % 7) + 7) % 7);
}

/** January 1st of the year `day` falls in, in days since 1970-01-01. */
export function yearStartOf(day: number): number {
  return Math.round(Date.UTC(new Date(day * DAY_MS).getUTCFullYear(), 0, 1) / DAY_MS);
}

/** The first day of the month `day` falls in. */
export function monthStartOf(day: number): number {
  const date = new Date(day * DAY_MS);
  return Math.round(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / DAY_MS);
}

/**
 * The first day the summary needs activities from, on `today`: the start of the trend's oldest
 * week or January 1st, whichever comes first.
 */
export function windowStart(today: number): number {
  return Math.min(mondayOf(today) - 7 * (TREND_WEEKS - 1), yearStartOf(today));
}

/**
 * Where the athlete is, in seconds east of UTC: the offset of their newest activity, the best the
 * backend knows. UTC without one.
 */
export function athleteOffset(activities: readonly StravaActivity[]): number {
  const newest = newestFirst(activities)[0];
  return typeof newest?.utc_offset === "number" ? newest.utc_offset : 0;
}

export function newestFirst(activities: readonly StravaActivity[]): StravaActivity[] {
  return [...activities].sort((a, b) => Date.parse(b.start_date_local) - Date.parse(a.start_date_local) || b.id - a.id);
}

/**
 * The summary for `sport` from the athlete's activities since `windowStart(today)` (and, for the
 * last activity, any older ones passed along), on the athlete's today. Everything goes by the
 * local start date.
 */
export function buildSummary(
  activities: readonly StravaActivity[],
  sport: Sport,
  now: number,
  offsetSeconds: number,
): Summary {
  const today = Math.floor((now + offsetSeconds * 1000) / DAY_MS);
  const monday = mondayOf(today);
  const january = yearStartOf(today);
  const firstOfMonth = monthStartOf(today);
  const since = windowStart(today);
  const mine = newestFirst(activities.filter((a) => counts(a, sport)));

  const week = { metres: 0, count: 0, elev: 0, moving: 0 };
  const year = { metres: 0, count: 0, elev: 0, moving: 0, longest: null as StravaActivity | null };
  const month = { metres: 0, count: 0, elev: 0, moving: 0 };
  const days = [0, 0, 0, 0, 0, 0, 0];
  const monthLength = monthStartOf(firstOfMonth + 31) - firstOfMonth;
  const monthDays = new Array<number>(monthLength).fill(0);
  const months = new Array<number>(12).fill(0);
  const weeks = new Array<number>(TREND_WEEKS).fill(0);
  const active = new Set<number>();

  for (const activity of mine) {
    const day = localDay(activity);
    if (day > today) continue;
    if (day >= since) active.add(mondayOf(day));
    if (day >= january) {
      year.metres += activity.distance;
      year.count++;
      year.elev += activity.total_elevation_gain;
      year.moving += activity.moving_time;
      if (year.longest === null || activity.distance > year.longest.distance) year.longest = activity;
      const m = new Date(day * DAY_MS).getUTCMonth();
      months[m] = (months[m] ?? 0) + activity.distance;
    }
    if (day >= firstOfMonth) {
      month.metres += activity.distance;
      month.count++;
      month.elev += activity.total_elevation_gain;
      month.moving += activity.moving_time;
      monthDays[day - firstOfMonth] = (monthDays[day - firstOfMonth] ?? 0) + activity.distance;
    }
    const slot = TREND_WEEKS - 1 - Math.floor((monday - mondayOf(day)) / 7);
    if (slot >= 0 && slot < TREND_WEEKS) weeks[slot] = (weeks[slot] ?? 0) + activity.distance;
    if (day >= monday) {
      week.metres += activity.distance;
      week.count++;
      week.elev += activity.total_elevation_gain;
      week.moving += activity.moving_time;
      days[day - monday] = (days[day - monday] ?? 0) + activity.distance;
    }
  }

  // The current week counts once it has an activity; before that the streak runs up to last week.
  let streakWeek = active.has(monday) ? monday : monday - 7;
  let streak = 0;
  while (active.has(streakWeek)) {
    streak++;
    streakWeek -= 7;
  }
  // The streak reached the first week the activities cover: it may go back further.
  const more = streak > 0 && streakWeek < since;

  const newest = mine[0];
  return {
    v: 1,
    updated_at: new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z"),
    week: { km: km(week.metres), count: week.count, elev_m: Math.round(week.elev), moving_s: Math.round(week.moving) },
    days: days.map(km),
    weeks: weeks.map(km),
    streak: { weeks: streak, more },
    month: {
      km: km(month.metres),
      count: month.count,
      elev_m: Math.round(month.elev),
      moving_s: Math.round(month.moving),
    },
    month_days: monthDays.map(km),
    months: months.map(km),
    ytd: {
      km: km(year.metres),
      count: year.count,
      elev_m: Math.round(year.elev),
      moving_s: Math.round(year.moving),
      longest_km: year.longest === null ? 0 : km(year.longest.distance),
      longest_date: year.longest === null ? null : year.longest.start_date_local.slice(0, 10),
    },
    last:
      newest === undefined
        ? null
        : {
            id: String(newest.id),
            sport: sportOf(newest),
            km: km(newest.distance),
            moving_s: Math.round(newest.moving_time),
            pace_s_per_km: newest.distance > 0 ? Math.round(newest.moving_time / (newest.distance / 1000)) : null,
            elev_m: Math.round(newest.total_elevation_gain),
            date: newest.start_date_local.slice(0, 10),
            pr_count: whole(newest.pr_count),
            achievements: whole(newest.achievement_count),
            kudos: whole(newest.kudos_count),
          },
  };
}
