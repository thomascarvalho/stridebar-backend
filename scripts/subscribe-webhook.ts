// Manages the app's one Strava webhook subscription. Runs on Node 24, which runs TypeScript as is:
//
//   node --env-file=.env.webhook scripts/subscribe-webhook.ts create
//   node --env-file=.env.webhook scripts/subscribe-webhook.ts list
//   node --env-file=.env.webhook scripts/subscribe-webhook.ts delete <id>
//
// .env.webhook (git-ignored) holds STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET and
// STRAVA_WEBHOOK_VERIFY_TOKEN, the same values as the Worker's secrets. CALLBACK_URL defaults to
// the production Worker. `create` only works once the Worker is deployed with the verify token:
// Strava calls the callback to check it before it answers.
// https://developers.strava.com/docs/webhooks/

export {};

const API = "https://www.strava.com/api/v3/push_subscriptions";

function need(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`${name} is missing: put it in .env.webhook`);
    process.exit(1);
  }
  return value;
}

const clientId = need("STRAVA_CLIENT_ID");
const clientSecret = need("STRAVA_CLIENT_SECRET");
const credentials = new URLSearchParams({ client_id: clientId, client_secret: clientSecret });
const [command, id] = process.argv.slice(2);

async function show(res: Response): Promise<void> {
  const text = await res.text();
  console.log(`HTTP ${res.status}${text === "" ? "" : `: ${text}`}`);
  if (!res.ok) process.exit(1);
}

if (command === "create") {
  const callback = process.env.CALLBACK_URL ?? "https://stridebar.carvalho-thomas.workers.dev/strava/webhook";
  const body = new URLSearchParams(credentials);
  body.set("callback_url", callback);
  body.set("verify_token", need("STRAVA_WEBHOOK_VERIFY_TOKEN"));
  await show(await fetch(API, { method: "POST", body }));
  console.log(
    "Set the id above as the Worker's STRAVA_WEBHOOK_SUBSCRIPTION_ID: npx wrangler secret put STRAVA_WEBHOOK_SUBSCRIPTION_ID",
  );
} else if (command === "list") {
  await show(await fetch(`${API}?${credentials}`));
} else if (command === "delete" && id !== undefined && /^\d+$/.test(id)) {
  await show(await fetch(`${API}/${id}?${credentials}`, { method: "DELETE" }));
} else {
  console.error("usage: subscribe-webhook.ts create | list | delete <id>");
  process.exit(1);
}
