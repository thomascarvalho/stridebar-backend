// From Strava activities to the summary the bar shows. Pure: no network, no clock of its own.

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
}

export interface Summary {
  v: 1;
  updated_at: string;
  week: { km: number; count: number; elev_m: number; moving_s: number };
  ytd: { km: number; count: number };
  last: {
    id: string;
    sport: string;
    km: number;
    moving_s: number;
    pace_s_per_km: number | null;
    elev_m: number;
    date: string;
  } | null;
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
 * The summary for `sport` from the athlete's activities of this year (and, for the last activity,
 * any older ones passed along), on the athlete's today.
 *
 * - week: the ISO week (Monday to Sunday) of today, by local start date;
 * - ytd: January 1st to today, by local start date;
 * - last: the newest activity of the sport, whenever it was.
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
  const mine = newestFirst(activities.filter((a) => counts(a, sport)));

  const week = { metres: 0, count: 0, elev: 0, moving: 0 };
  const year = { metres: 0, count: 0 };
  for (const activity of mine) {
    const day = localDay(activity);
    if (day > today) continue;
    if (day >= january) {
      year.metres += activity.distance;
      year.count++;
    }
    if (day >= monday) {
      week.metres += activity.distance;
      week.count++;
      week.elev += activity.total_elevation_gain;
      week.moving += activity.moving_time;
    }
  }

  const newest = mine[0];
  return {
    v: 1,
    updated_at: new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z"),
    week: { km: km(week.metres), count: week.count, elev_m: Math.round(week.elev), moving_s: Math.round(week.moving) },
    ytd: { km: km(year.metres), count: year.count },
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
          },
  };
}
