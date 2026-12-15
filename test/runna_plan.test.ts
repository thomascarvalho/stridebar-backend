import { describe, expect, it } from "vitest";
import { decodeFeed, localDate, parseRunnaFeed, planView } from "../src/runna/plan.ts";
import fixture from "./fixtures/runna.ics?raw";

describe("parseRunnaFeed", () => {
  it("reads the plan: done count, upcoming workouts by date, units, time zone", () => {
    const feed = parseRunnaFeed(fixture);
    expect(feed).not.toBeNull();
    expect(feed?.done).toBe(2);
    expect(feed?.tz).toBe("Europe/Paris");
    expect(feed?.workouts).toHaveLength(4);
    expect(feed?.workouts.map((w) => w.date)).toEqual(["2026-12-17", "2026-12-18", "2026-12-20", "2027-03-07"]);
    expect(feed?.workouts[0]).toEqual({ date: "2026-12-17", week: 13, type: "EASY_RUN", km: 7, duration_s: 2700 });
    expect(feed?.workouts[1]).toMatchObject({ type: "LEGS_AND_CORE", km: null, duration_s: 1800 });
    expect(feed?.workouts[2]?.km).toBe(6.92);
    expect(feed?.workouts[3]).toMatchObject({ week: 24, type: "RACE", km: 21.1 });
  });

  it("parses CRLF endings identically", () => {
    expect(parseRunnaFeed(fixture.replace(/\n/g, "\r\n"))).toEqual(parseRunnaFeed(fixture));
  });

  it("rejoins a fold that splits a multi-byte character once the bytes are unfolded", () => {
    const bytes = new TextEncoder().encode(fixture);
    const needle = new TextEncoder().encode("SUMMARY:🏃 Course facile de 7");
    let at = -1;
    for (let i = 0; i < bytes.length && at < 0; i++) if (needle.every((b, j) => bytes[i + j] === b)) at = i;
    expect(at).toBeGreaterThan(-1);
    const cut = at + "SUMMARY:".length + 2; // inside the 4-byte emoji
    const folded = new Uint8Array([...bytes.slice(0, cut), 0x0d, 0x0a, 0x20, ...bytes.slice(cut)]);
    expect(new TextDecoder().decode(folded)).toContain("�");
    expect(parseRunnaFeed(decodeFeed(folded))).toEqual(parseRunnaFeed(fixture));
  });

  it("returns null for a feed that is not Runna's, or has no plan event", () => {
    expect(
      parseRunnaFeed("BEGIN:VCALENDAR\nPRODID:-//Google Inc//Google Calendar 70.9054//EN\nEND:VCALENDAR\n"),
    ).toBeNull();
    const onlyFree = [
      "BEGIN:VCALENDAR",
      "PRODID:-//Runna//EN",
      "BEGIN:VEVENT",
      "UID:COMPLETED_NON_PLAN_WORKOUT-strava-1",
      "DTSTART:20261215T084253",
      "SUMMARY:Run • 8 km",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\n");
    expect(parseRunnaFeed(onlyFree)).toBeNull();
  });

  it("keeps an estimated duration only when it is a positive number", () => {
    const withDuration = (line: string | null) =>
      [
        "BEGIN:VCALENDAR",
        "PRODID:-//Runna//EN",
        "BEGIN:VEVENT",
        "UID:UPCOMING_PLAN_WORKOUT-00000000-0000-4000-8000-000000000000_plan_week_1_EASY_RUN_1",
        "DTSTART:20261217",
        "SUMMARY:Easy run • 5 km",
        ...(line === null ? [] : [line]),
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\n");
    const duration = (line: string | null) => parseRunnaFeed(withDuration(line))?.workouts[0]?.duration_s;
    expect(duration("X-WORKOUT-ESTIMATED-DURATION:1800")).toBe(1800);
    for (const line of [
      null,
      "X-WORKOUT-ESTIMATED-DURATION:",
      "X-WORKOUT-ESTIMATED-DURATION: ",
      "X-WORKOUT-ESTIMATED-DURATION:0",
      "X-WORKOUT-ESTIMATED-DURATION:-60",
      "X-WORKOUT-ESTIMATED-DURATION:soon",
    ])
      expect(duration(line)).toBeNull();
  });

  it("parses a 1 MB feed", () => {
    const event = (i: number) =>
      [
        "BEGIN:VEVENT",
        `UID:UPCOMING_PLAN_WORKOUT-00000000-0000-4000-8000-000000000000_plan_week_${(i % 50) + 1}_EASY_RUN_${i}`,
        "DTSTART:20261217",
        "DTEND:20261218",
        "SUMMARY:🏃 Course facile de 7 km • 7 km",
        "X-USER-TIMEZONE:Europe/Paris",
        "X-WORKOUT-ESTIMATED-DURATION:2700",
        `DESCRIPTION:${"x".repeat(300)}`,
        "END:VEVENT",
      ].join("\n");
    const events = Array.from({ length: 2500 }, (_, i) => event(i));
    const big = `BEGIN:VCALENDAR\nPRODID:-//Runna//EN\n${events.join("\n")}\nEND:VCALENDAR\n`;
    expect(big.length).toBeGreaterThan(900_000);
    expect(parseRunnaFeed(big)?.workouts).toHaveLength(2500);
  });
});

describe("planView", () => {
  const feed = parseRunnaFeed(fixture);
  if (!feed) throw new Error("fixture");

  it("counts today's workout until the day is over in the feed's time zone", () => {
    const evening = planView(feed, Date.parse("2026-12-16T23:30:00+01:00"));
    expect(evening.next?.date).toBe("2026-12-17");
    const justAfterMidnight = planView(feed, Date.parse("2026-12-17T00:30:00+01:00"));
    expect(justAfterMidnight.next?.date).toBe("2026-12-17");
    expect(justAfterMidnight.race).toEqual({ date: "2027-03-07", km: 21.1, days: 80 });
    expect(justAfterMidnight.week).toEqual({ index: 13, total: 24 });
    expect(justAfterMidnight.progress).toEqual({ done: 2, total: 6 });
  });

  it("moves on the day after", () => {
    expect(planView(feed, Date.parse("2026-12-18T08:00:00+01:00")).next?.date).toBe("2026-12-18");
    expect(planView(feed, Date.parse("2026-12-19T08:00:00+01:00")).next?.date).toBe("2026-12-20");
  });

  it("is empty after the race", () => {
    const view = planView(feed, Date.parse("2027-03-08T08:00:00+01:00"));
    expect(view.next).toBeNull();
    expect(view.race).toBeNull();
    expect(view.week).toBeNull();
    expect(view.progress).toEqual({ done: 2, total: 6 });
  });
});

describe("localDate", () => {
  it("uses the time zone, UTC when null or unknown", () => {
    const t = Date.parse("2026-12-16T23:30:00+01:00");
    expect(localDate(t, "Europe/Paris")).toBe("2026-12-16");
    expect(localDate(Date.parse("2026-12-16T23:30:00Z"), "Europe/Paris")).toBe("2026-12-17");
    expect(localDate(Date.parse("2026-12-16T23:30:00Z"), null)).toBe("2026-12-16");
    expect(localDate(Date.parse("2026-12-16T23:30:00Z"), "Not/AZone")).toBe("2026-12-16");
  });
});
