// The privacy policy, in English. Short and honest: Strava requires one to review the app.

import type { Lang } from "./i18n.ts";

export const CONTACT = "thomas@thomascarvalho.com";
const UPDATED = { en: "Last updated on 28 November 2026." };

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
        title: "For how long",
        lines: [
          "Until you unlink your bar or revoke Stride Bar on Strava. A bar that never finished pairing is deleted after a day.",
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
          "On Strava: Settings, My Apps, then Revoke Access next to Stride Bar. Strava tells Stride Bar, which deletes your data.",
          `Or write to ${CONTACT}.`,
        ],
      },
      { title: "Contact", lines: [`Thomas Carvalho, ${CONTACT}.`] },
    ],
    updated: UPDATED.en,
  },
};
