// Checks that production does not encrypt the athletes' tokens with the key the tests use.
// A Worker secret cannot be read back, so this tries to open a stored row with the test key:
// it must fail. Nothing is decrypted into the output: it prints a verdict only.
//
//   pnpm wrangler d1 execute stridebar --remote --json \
//     --command "SELECT athlete_id, enc_tokens FROM athletes LIMIT 3" | node scripts/check-enc-key.mjs

const TEST_KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";

const fromBase64url = (text) => Buffer.from(text.replace(/-/g, "+").replace(/_/g, "/"), "base64");

let input = "";
for await (const chunk of process.stdin) input += chunk;
const rows = JSON.parse(input).flatMap((result) => result.results ?? []);
if (rows.length === 0) {
  console.log("No athlete in the database: nothing to check.");
  process.exit(0);
}

const key = await crypto.subtle.importKey("raw", Buffer.from(TEST_KEY, "base64"), "AES-GCM", false, ["decrypt"]);
let opened = 0;
for (const { athlete_id: id, enc_tokens: sealed } of rows) {
  const [, iv, data] = String(sealed).split(".");
  try {
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64url(iv), additionalData: new TextEncoder().encode(String(id)) },
      key,
      fromBase64url(data),
    );
    opened++;
  } catch {
    // Expected: the production key is another one.
  }
}

if (opened > 0) {
  console.log(`PROBLEM: the test key opens ${opened} of ${rows.length} rows. Production uses the public test key.`);
  process.exit(1);
}
console.log(`OK: the test key opens none of the ${rows.length} rows checked. Production uses another key.`);
