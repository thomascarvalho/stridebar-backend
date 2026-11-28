import { describe, expect, it } from "vitest";
import { athleteOffset, buildSummary, mondayOf, type StravaActivity, yearStartOf } from "../src/strava/summary.ts";

let nextId = 1;
/** An activity as Strava lists it, local start time written as UTC. */
function activity(date: string, sport: string, km: number, extra: Partial<StravaActivity> = {}): StravaActivity {
  return {
    id: nextId++,
    sport_type: sport,
    type: sport,
    distance: km * 1000,
    moving_time: Math.round(km * 330),
    total_elevation_gain: 10,
    start_date_local: `${date}Z`,
    utc_offset: 3600,
    ...extra,
  };
}

const at = (iso: string) => Date.parse(iso);
const day = (iso: string) => Math.floor(Date.parse(iso) / 86_400_000);

describe("weeks and years", () => {
  it("finds the Monday of an ISO week and January 1st", () => {
    expect(mondayOf(day("2026-12-01"))).toBe(day("2026-11-30"));
    expect(mondayOf(day("2026-11-29"))).toBe(day("2026-11-23")); // a Sunday
    expect(mondayOf(day("2026-11-30"))).toBe(day("2026-11-30"));
    expect(mondayOf(day("2027-01-02"))).toBe(day("2026-12-28"));
    expect(yearStartOf(day("2026-12-31"))).toBe(day("2026-01-01"));
  });
});

describe("buildSummary", () => {
  // Tuesday December 1st 2026, 9:00 in Paris.
  const NOW = at("2026-12-01T08:00:00Z");

  it("counts the ISO week across two months, the year, and the newest activity", () => {
    const list = [
      activity("2026-11-29T18:00:00", "Run", 12), // Sunday: last week
      activity("2026-11-30T07:00:00", "Run", 10.04, { total_elevation_gain: 85.4, moving_time: 3120 }),
      activity("2026-12-01T06:30:00", "TrailRun", 8, { total_elevation_gain: 300 }),
      activity("2026-03-10T12:00:00", "VirtualRun", 5),
      activity("2026-11-30T12:00:00", "Ride", 40), // another sport
      activity("2026-11-30T12:30:00", "WeightTraining", 0),
    ];
    const s = buildSummary(list, "run", NOW, 3600);
    expect(s.week).toEqual({ km: 18, count: 2, elev_m: 385, moving_s: 3120 + 2640 });
    expect(s.ytd).toEqual({ km: 35, count: 4 });
    expect(s.last).toMatchObject({ sport: "TrailRun", km: 8, date: "2026-12-01", elev_m: 300 });
    expect(s.updated_at).toBe("2026-12-01T08:00:00Z");
    expect(JSON.stringify(s).length).toBeLessThan(400);
  });

  it("goes by the local start date, not the UTC one", () => {
    // Sunday 23:30 in New York is Monday in UTC: still last week for that runner.
    const sunday = activity("2026-11-29T23:30:00", "Run", 10, { utc_offset: -18_000 });
    const mondayMorning = activity("2026-11-30T06:00:00", "Run", 5, { utc_offset: -18_000 });
    const s = buildSummary([sunday, mondayMorning], "run", at("2026-11-30T15:00:00Z"), -18_000);
    expect(s.week.km).toBe(5);

    // 00:30 on Tuesday in Paris is still Monday in UTC: today is Tuesday for that runner.
    const parisNow = at("2026-11-30T23:30:00Z");
    const tuesday = activity("2026-12-01T00:20:00", "Run", 3);
    expect(buildSummary([tuesday], "run", parisNow, 3600).week.km).toBe(3);
    expect(buildSummary([tuesday], "run", parisNow, 0).week.km).toBe(0);
  });

  it("splits the year and the week when the week straddles January 1st", () => {
    const list = [activity("2026-12-29T08:00:00", "Run", 10), activity("2027-01-02T08:00:00", "Run", 6)];
    const s = buildSummary(list, "run", at("2027-01-02T12:00:00Z"), 3600);
    expect(s.week).toMatchObject({ km: 16, count: 2 });
    expect(s.ytd).toEqual({ km: 6, count: 1 });
  });

  it("sorts the sports out: run, ride, both", () => {
    const list = [
      activity("2026-11-30T08:00:00", "Ride", 30),
      activity("2026-11-30T09:00:00", "GravelRide", 20),
      activity("2026-11-30T10:00:00", "MountainBikeRide", 10),
      activity("2026-11-30T11:00:00", "VirtualRide", 15),
      activity("2026-11-30T12:00:00", "EBikeRide", 25),
      activity("2026-11-30T13:00:00", "Run", 5),
      activity("2026-11-30T14:00:00", "Swim", 2),
      activity("2026-11-30T15:00:00", "Walk", 4),
    ];
    expect(buildSummary(list, "ride", NOW, 3600).week).toMatchObject({ km: 100, count: 5 });
    expect(buildSummary(list, "run", NOW, 3600).week).toMatchObject({ km: 5, count: 1 });
    expect(buildSummary(list, "all", NOW, 3600).week).toMatchObject({ km: 105, count: 6 });
    // An activity with only the old `type` field.
    const old = { ...activity("2026-11-30T08:00:00", "Run", 7), sport_type: undefined };
    expect(buildSummary([old], "run", NOW, 3600).week.km).toBe(7);
  });

  it("gives a pace only when there is a distance", () => {
    const run = activity("2026-11-30T08:00:00", "Run", 10.2, { moving_time: 3120 });
    expect(buildSummary([run], "run", NOW, 3600).last?.pace_s_per_km).toBe(306);
    const treadmill = activity("2026-11-30T08:00:00", "VirtualRun", 0, { moving_time: 1800 });
    expect(buildSummary([treadmill], "run", NOW, 3600).last).toMatchObject({ km: 0, pace_s_per_km: null });
  });

  it("with no activity at all", () => {
    expect(buildSummary([], "run", NOW, 3600)).toEqual({
      v: 1,
      updated_at: "2026-12-01T08:00:00Z",
      week: { km: 0, count: 0, elev_m: 0, moving_s: 0 },
      ytd: { km: 0, count: 0 },
      last: null,
    });
  });

  it("keeps an older activity as the last one, but out of the year", () => {
    const s = buildSummary([activity("2025-09-14T09:00:00", "Run", 21.1)], "run", NOW, 3600);
    expect(s.ytd.count).toBe(0);
    expect(s.last).toMatchObject({ km: 21.1, date: "2025-09-14" });
  });

  it("takes the athlete's offset from their newest activity", () => {
    expect(
      athleteOffset([
        activity("2026-01-01T08:00:00", "Run", 1, { utc_offset: -18_000 }),
        activity("2026-06-01T08:00:00", "Run", 1, { utc_offset: 7200 }),
      ]),
    ).toBe(7200);
    expect(athleteOffset([])).toBe(0);
  });
});
