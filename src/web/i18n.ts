// Every text of the phone pages. English only, like the rest of Stride Bar.

export type Lang = "en";
export const LANG: Lang = "en";

export const TEXTS = {
  en: {
    title: "Stride Bar",
    headline: ["Your Strava week,", "on your desk."],
    lede: [
      "Your runs and rides in big LED digits on the ",
      "BUSY Bar",
      ": the week, the trend, the month, the year, your streak and your last run with its records. Updated as soon as Strava has your activity.",
    ],
    filmLabel:
      "A 30-second film: Stride Bar on a BUSY Bar, its screens one after the other, the pairing from a phone, and a new run showing up",
    pairTitle: "Got a code on your bar?",
    pairIntro: "Type it here, then connect Strava. No account to create.",
    pairFine: "Takes about thirty seconds.",
    howTitle: "Paired in thirty seconds.",
    howSub: "Like a TV app: a code on the bar, your phone does the rest.",
    how: [
      { title: "Launch Stride Bar", text: "Install it from the BUSY Apps Catalog. The bar shows a six-letter code." },
      { title: "Type the code here", text: "On your phone, at stridebar.app, then connect your Strava account." },
      { title: "Your bar says hello", text: "And shows your stats. Nothing to copy, nothing to configure." },
    ],
    screensTitle: "Turn the wheel.",
    screensSub: "Six screens, each in its own colour. Every one of them is a real capture from the bar.",
    screens: [
      {
        id: "week",
        name: "Week",
        alt: "23.4 km this week, and a bar for each day",
        caption: "Kilometres, and each day as a bar: today in white.",
      },
      {
        id: "weeks",
        name: "12 weeks",
        alt: "29 km on average a week, and the last 12 weeks as bars",
        caption: "The trend at a glance, and your weekly average.",
      },
      {
        id: "month",
        name: "Month",
        alt: "93.6 km in November, 12 runs, and a dot for each day",
        caption: "Kilometres, climbing and hours, and a dot for every day you ran.",
      },
      {
        id: "year",
        name: "Year",
        alt: "1235 km this year, 142 runs",
        caption: "The same for the year, and a segment for every month.",
      },
      {
        id: "streak",
        name: "Streak",
        alt: "9 weeks in a row",
        caption: "How many weeks in a row with at least one run.",
      },
      {
        id: "last-records",
        name: "Last run",
        alt: "2 personal records on the last run, on Friday",
        caption: "Distance, pace, climbing, PRs and kudos, in turn.",
      },
    ],
    navBusy: "BUSY Bar",
    navSource: "Open source",
    footApp: "The app on GitHub",
    footServer: "The server",
    footBusy: "busy.app",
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
    doneRunna: "Training with Runna? Add your plan in Settings.",
    settings: "Settings",
    signInTitle: "Sign in to your settings",
    signIn: "Sign in with Strava",
    signInExpiredTitle: "Sign-in expired",
    signInExpired:
      "This sign-in link was already used, is more than 10 minutes old, or was opened in another browser. Please sign in again.",
    pairFirstTitle: "Pair a bar first",
    pairFirst:
      "Settings are for accounts linked to a BUSY Bar. Launch Stride Bar on your bar and type the code it shows on this site, then come back.",
    signOut: "Sign out",
    refusedTitle: "Request refused",
    refused: "Please go back to Settings and try again.",
    signInIntro: "Stride Bar knows you by your Strava account: sign in with it to see your settings.",
    signInNeedsBar:
      "This page is for BUSY Bars paired with Stride Bar: sign in with the Strava account you paired yours with. Without one, there is nothing to set yet.",
    hello: "Hello",
    runnaTitle: "Runna calendar (optional)",
    runnaIntro:
      "Training with a Runna plan? Your BUSY Bar can show your next workout next to your stats. Stride Bar is not affiliated with Runna.",
    runnaHow: [
      "In the Runna app: Profile → Connected Apps & Devices → Calendars → Other Calendar, then copy the link.",
      "Paste the link here and save it.",
      "Your bar shows your next workout the next time it updates.",
    ],
    runnaLabel: "Runna calendar link",
    runnaSave: "Save",
    runnaFine: "Stride Bar reads your upcoming workouts once an hour.",
    runnaSaved: "Calendar saved:",
    runnaNext: "Next workout:",
    runnaNoNext: "No upcoming workout in your plan.",
    runnaNoLongerShared: "Runna no longer shares this calendar. Copy the link again from the Runna app.",
    runnaDelete: "Remove the Runna calendar",
    runnaBadUrl: "This is not a Runna calendar link. It starts with https://cal.runna.com/ and ends with .ics.",
    runnaGone: "Runna does not share this calendar. Copy the link again from the Runna app.",
    runnaNoPlan: "There is no Runna plan in this calendar. Start a plan in the Runna app, then try again.",
    runnaTooMany: "Too many tries. Please wait a little and try again.",
    runnaFailed: "Runna did not answer. Try again in a moment.",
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
