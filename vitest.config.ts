import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  // Read in Node, then applied inside the Workers runtime by test/setup.ts.
  const migrations = await readD1Migrations("./migrations");

  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            BASE_URL: "https://stridebar.test",
            // Test values only: the real ones live in Cloudflare (wrangler secret put).
            STRAVA_CLIENT_ID: "12345",
            STRAVA_CLIENT_SECRET: "test-client-secret",
            TOKEN_ENC_KEY: "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=",
            STRAVA_WEBHOOK_VERIFY_TOKEN: "test-verify-token",
            STRAVA_WEBHOOK_SUBSCRIPTION_ID: "120475",
          },
        },
      }),
    ],
    test: { setupFiles: ["./test/setup.ts"] },
  };
});
