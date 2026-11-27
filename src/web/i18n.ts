// Every text of the phone pages, in English and French. The page language follows the phone's.

export type Lang = "en" | "fr";

export const TEXTS = {
  en: {
    title: "Stride Bar",
    intro: [
      "Stride Bar shows your weekly and yearly kilometres on your BUSY Bar.",
      "Enter the code your bar shows, then connect your Strava account.",
      "No account to create: it takes about thirty seconds.",
    ],
    codeLabel: "Code shown on your BUSY Bar",
    continue: "Continue",
    badCode: "This code is not valid or has expired. Check your bar: it shows a new code every 10 minutes.",
    codeOk: "Code accepted.",
    stravaSoon: "The Strava connection comes next.",
    notFound: "Page not found.",
    privacy: "Privacy",
  },
  fr: {
    title: "Stride Bar",
    intro: [
      "Stride Bar affiche tes kilomètres de la semaine et de l'année sur ta BUSY Bar.",
      "Saisis le code affiché sur ta barre, puis connecte ton compte Strava.",
      "Aucun compte à créer : ça prend une trentaine de secondes.",
    ],
    codeLabel: "Code affiché sur ta BUSY Bar",
    continue: "Continuer",
    badCode:
      "Ce code n'est pas valide ou a expiré. Regarde ta barre : elle affiche un nouveau code toutes les 10 minutes.",
    codeOk: "Code accepté.",
    stravaSoon: "La connexion à Strava arrive ensuite.",
    notFound: "Page introuvable.",
    privacy: "Confidentialité",
  },
} as const;

export type Texts = (typeof TEXTS)[Lang];

/** French if the phone prefers it, English otherwise. */
export function langOf(acceptLanguage: string | undefined): Lang {
  const first = (acceptLanguage ?? "").split(",")[0]?.trim().toLowerCase() ?? "";
  return first.startsWith("fr") ? "fr" : "en";
}
