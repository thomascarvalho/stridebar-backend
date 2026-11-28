import { Hono } from "hono";
import type { Env } from "./env.ts";
import { bar } from "./routes/bar.ts";
import { pair } from "./routes/pair.ts";
import { stravaOAuth } from "./routes/strava_oauth.ts";
import { webhook } from "./routes/webhook.ts";
import { web } from "./routes/web.ts";
import { cleanup } from "./store/db.ts";

const app = new Hono<{ Bindings: Env }>();

app.route("/", pair);
app.route("/", bar);
app.route("/", web);
app.route("/", stravaOAuth);
app.route("/", webhook);

app.notFound((c) => c.json({ error: "not_found" }, 404));
app.onError((error, c) => {
  // The message only: a stack or a request could carry a token.
  console.error(`unhandled: ${error.message}`);
  return c.json({ error: "internal" }, 500);
});

export default {
  fetch: app.fetch,
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(cleanup(env.DB, Date.now()));
  },
} satisfies ExportedHandler<Env>;
