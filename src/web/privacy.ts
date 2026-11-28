// The privacy policy, in English and French. Short and honest: Strava requires one to review the app.

import type { Lang } from "./i18n.ts";

export const CONTACT = "thomas@thomascarvalho.com";
const UPDATED = { en: "Last updated on 28 November 2026.", fr: "Mise à jour le 28 novembre 2026." };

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
  fr: {
    title: "Confidentialité",
    intro: "Stride Bar affiche tes stats Strava sur ta BUSY Bar. Voici tout ce qu'il fait de tes données.",
    sections: [
      {
        title: "Ce qu'il lit",
        lines: [
          "Quand tu te connectes, Strava donne à Stride Bar ton prénom et l'accès à tes activités (les autorisations read et activity:read_all, pour que les activités privées comptent aussi).",
          "De chaque activité, Stride Bar utilise le sport, la distance, le temps en mouvement, le dénivelé et la date. Il ne garde jamais ni carte, ni tracé, ni fréquence cardiaque, ni photo, ni rien d'autre, et ne publie jamais rien sur Strava.",
        ],
      },
      {
        title: "Ce qu'il garde",
        lines: [
          "Ton identifiant d'athlète Strava, ton prénom et les autorisations que tu as accordées.",
          "Tes jetons d'accès Strava, chiffrés (AES-GCM).",
          "Pour chaque barre appairée, une empreinte (SHA-256) de son jeton, jamais le jeton lui-même.",
          "Ton dernier résumé (les totaux de la semaine et de l'année, ta dernière activité), pendant 15 minutes, pour ne pas interroger Strava à chaque fois.",
          "Les codes d'appairage et les liens vers Strava expirent au bout de 10 minutes.",
        ],
      },
      {
        title: "Combien de temps",
        lines: [
          "Jusqu'à ce que tu délies ta barre ou que tu révoques Stride Bar sur Strava. Une barre qui n'a jamais fini son appairage est effacée au bout d'un jour.",
        ],
      },
      {
        title: "Qui les voit",
        lines: [
          "Personne d'autre. Pas de pub, pas de statistiques de visite, pas de pistage, rien n'est partagé ni vendu.",
          "Stride Bar tourne sur Cloudflare Workers : Cloudflare stocke ces données pour le compte de Stride Bar.",
        ],
      },
      {
        title: "Effacer tes données",
        lines: [
          "Sur la barre : garde OK appuyé, puis appuie sur le gros bouton. La barre est déliée ; si c'était ta dernière, Stride Bar révoque son accès sur Strava et efface tes données.",
          "Sur Strava : Paramètres, Mes applications, puis Révoquer l'accès à côté de Stride Bar. Strava prévient Stride Bar, qui efface tes données.",
          `Ou écris à ${CONTACT}.`,
        ],
      },
      { title: "Contact", lines: [`Thomas Carvalho, ${CONTACT}.`] },
    ],
    updated: UPDATED.fr,
  },
};
