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
    connectIntro: "Now connect your Strava account, so your bar can show your stats.",
    connectButton: "Connect with Strava",
    connectNote:
      "Strava asks you to let Stride Bar read your activities, private ones included, so that they count too. Stride Bar never posts anything.",
    notConfigured: "Stride Bar cannot connect to Strava right now. Try again later.",
    tooMany: "Too many attempts. Wait a few minutes, then try again.",
    doneTitle: "All set: look at your BUSY Bar",
    done: "Your bar says hello and shows your stats in a few seconds. You can close this page.",
    cancelledTitle: "Connection cancelled",
    cancelled: "Nothing was shared with Stride Bar. Your bar still shows its code if you change your mind.",
    scopeTitle: "Stride Bar needs your activities",
    scope:
      "To add up your kilometres, Stride Bar has to read your activities. Start again and leave the box about your activities checked on Strava's page.",
    betaTitle: "Places are limited during the beta",
    beta: "Until Strava has reviewed it, Stride Bar can connect only a few accounts, and they are all taken. Try again in a little while.",
    badStateTitle: "This link has expired",
    badState: "It was already used, or is more than 10 minutes old. Start again with the code your bar shows.",
    codeExpiredTitle: "Your bar's code has changed",
    codeExpired:
      "The code expired while you were on Strava. Enter the new code your bar shows: you will not have to accept again.",
    stravaErrorTitle: "Strava did not answer",
    stravaError: "Something went wrong on Strava's side. Try again in a moment.",
    startAgain: "Start again",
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
    connectIntro: "Connecte maintenant ton compte Strava, pour que ta barre affiche tes stats.",
    connectButton: "Se connecter avec Strava",
    connectNote:
      "Strava te demande d'autoriser Stride Bar à lire tes activités, privées comprises, pour qu'elles comptent aussi. Stride Bar ne publie jamais rien.",
    notConfigured: "Stride Bar ne peut pas se connecter à Strava pour le moment. Réessaie plus tard.",
    tooMany: "Trop d'essais. Attends quelques minutes, puis réessaie.",
    doneTitle: "C'est bon, regarde ta BUSY Bar",
    done: "Ta barre te dit bonjour et affiche tes stats dans quelques secondes. Tu peux fermer cette page.",
    cancelledTitle: "Connexion annulée",
    cancelled: "Rien n'a été partagé avec Stride Bar. Ta barre affiche toujours son code si tu changes d'avis.",
    scopeTitle: "Stride Bar a besoin de tes activités",
    scope:
      "Pour additionner tes kilomètres, Stride Bar doit lire tes activités. Recommence et laisse cochée la case sur tes activités, sur la page de Strava.",
    betaTitle: "Places limitées pendant la bêta",
    beta: "Tant que Strava ne l'a pas validée, Stride Bar ne peut connecter que quelques comptes, et ils sont tous pris. Réessaie un peu plus tard.",
    badStateTitle: "Ce lien a expiré",
    badState: "Il a déjà servi, ou date de plus de 10 minutes. Recommence avec le code affiché sur ta barre.",
    codeExpiredTitle: "Le code de ta barre a changé",
    codeExpired:
      "Le code a expiré pendant que tu étais sur Strava. Saisis le nouveau code affiché sur ta barre : tu n'auras pas à accepter de nouveau.",
    stravaErrorTitle: "Strava n'a pas répondu",
    stravaError: "Quelque chose s'est mal passé du côté de Strava. Réessaie dans un instant.",
    startAgain: "Recommencer",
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
