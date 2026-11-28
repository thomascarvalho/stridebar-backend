// Every text of the phone pages. English only, like the rest of Stride Bar.

export type Lang = "en";
export const LANG: Lang = "en";

export const TEXTS = {
  en: {
    title: "Stride Bar",
    intro: [
      "Stride Bar shows your weekly and yearly kilometres on your BUSY Bar.",
      "Enter the code your bar shows, then connect your Strava account.",
      "No account to create: it takes about thirty seconds.",
    ],
    tagline: "Your runs and rides from Strava, on your BUSY Bar.",
    pitch:
      "The week day by day, the last 12 weeks, the month, the year, your streak and your last run with its personal records: in big LED digits, each screen in its own colour, updated as soon as Strava has your activity.",
    filmLabel:
      "A 30-second film: Stride Bar on a BUSY Bar, its screens one after the other, the pairing from a phone, and a new run showing up",
    pairTitle: "Got a code on your bar?",
    howTitle: "How it works",
    how: [
      "Install Stride Bar on your BUSY Bar, from the BUSY Apps Catalog, and launch it: it shows a six-letter code.",
      "Open stridebar.app on your phone, type the code and connect your Strava account.",
      "Thirty seconds later your bar says hello and shows your stats. No account to create, nothing to copy.",
    ],
    screensTitle: "On the bar",
    screensAlt:
      "Stride Bar on the BUSY Bar: the week and its days, the last 12 weeks, the year, the streak, the last run and its personal records, and the back display",
    sourceLine: "Stride Bar is open source: the app on GitHub.",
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
} as const;

export type Texts = (typeof TEXTS)[Lang];
