// The privacy policy, in English. Short and honest: Strava requires one to review the app.

import type { Lang } from "./i18n.ts";

export const CONTACT = "thomas@thomascarvalho.com";
const UPDATED = { en: "Last updated on 15 December 2026." };

interface Section {
  title: string;
  lines: string[];
}

export const PRIVACY: Record<Lang, { title: string; intro: string; sections: Section[]; updated: string }> = {
  en: {
    title: "Privacy",
    intro: "Stride Bar shows your Strava stats on your BUSY Bar. This is everything it does with your data.",
    sections: [
      {
        title: "What it reads",
        lines: [
          "When you connect, Strava gives Stride Bar your first name and access to your activities (the read and activity:read_all permissions, so that private activities count too).",
          "Of each activity, Stride Bar uses the sport, the distance, the moving time, the climbing and the date. It never keeps maps, routes, heart rate, photos or anything else, and never posts anything to Strava.",
        ],
      },
      {
        title: "What it keeps",
        lines: [
          "Your Strava athlete id, your first name and the permissions you granted.",
          "Your Strava access tokens, encrypted (AES-GCM).",
          "For each paired bar, a fingerprint (SHA-256) of its device token, never the token itself.",
          "Your last summary (the week's and the year's totals, your last activity), for 15 minutes, so that Strava is not asked again every time.",
          "Pairing codes and links to Strava expire after 10 minutes.",
        ],
      },
      {
        title: "Runna calendar (optional)",
        lines: [
          "If you want your Runna training plan on the bar, you can paste your Runna calendar link on the Settings page of stridebar.app, after signing in with Strava. Nothing is read from Runna until you do. Stride Bar is not affiliated with Runna.",
          "What it keeps: the link, encrypted (AES-GCM), and from the calendar its time zone, and the date, week, type, distance and estimated duration of your upcoming workouts, plus how many plan workouts you have completed. Nothing from the workouts' descriptions.",
          "Why: to show your next workout, your plan's week and progress, and your race countdown on the bar.",
          "How often: when the bar asks for a summary, at most once an hour, and again soon after one of your Strava activities changes. If Runna cannot be reached or the calendar cannot be read, the last plan is kept, and tried again every hour, for as long as the link is saved.",
          "How it is deleted: with Remove on the Settings page; when you unlink your last bar; when you revoke Stride Bar on Strava. Any of these deletes the link and the plan. When Runna stops sharing your calendar, the stored plan is dropped at the next read, but the link itself stays until you remove it. If you never save a link, nothing about Runna is kept.",
        ],
      },
      {
        title: "Cookies",
        lines: [
          "Two cookies, both only for Stride Bar's own pages, never for tracking.",
          "__Host-sid recognises you on the Settings page after you connect with Strava. It lasts 1 hour, or until you sign out, and Stride Bar keeps only a fingerprint (SHA-256) of it.",
          "__Host-oauth ties a Strava sign-in to the browser that started it, so that nobody can sign you in by sending you a link. It lasts 10 minutes at most and is used up by the sign-in.",
        ],
      },
      {
        title: "For how long",
        lines: [
          "Until you unlink your bar or revoke Stride Bar on Strava (the Runna calendar link and plan: see above). A bar that never finished pairing is deleted after a day.",
        ],
      },
      {
        title: "Who sees it",
        lines: [
          "Nobody else. No ads, no analytics, no tracking, nothing shared or sold.",
          "Stride Bar runs on Cloudflare Workers: Cloudflare stores this data on Stride Bar's behalf.",
        ],
      },
      {
        title: "Deleting your data",
        lines: [
          "On the bar: hold OK, then press the big button. The bar is unlinked; if it was your last one, Stride Bar revokes its access on Strava and deletes your data.",
          "On Strava: Settings, My Apps, then Revoke Access next to Stride Bar. Strava tells Stride Bar, which deletes your data, the Runna calendar link and plan included.",
          "Signing in on the Settings page without a paired bar keeps nothing: Stride Bar revokes, at once, the access Strava just gave it.",
          "If Strava cannot be reached when Stride Bar revokes its access, Stride Bar keeps your Strava refresh token, encrypted, and nothing else, and tries again every hour until Strava takes it, for 7 days at most. Pairing a bar again cancels it.",
          "On Settings: Remove deletes only your Runna calendar link and plan.",
          `Or write to ${CONTACT}.`,
        ],
      },
      { title: "Contact", lines: [`Thomas Carvalho, ${CONTACT}.`] },
    ],
    updated: UPDATED.en,
  },
};
