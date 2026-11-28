// Turns the bar's real front captures (72x16 PNGs from GET /api/screen) into LED-dot SVGs for the
// video: assets/screens/<name>.svg (lit dots, with glow) and assets/screens/off.svg (the unlit grid).
// Usage: node tools/leds.mjs <screenshots dir>

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";

const SRC = process.argv[2];
const OUT = new URL("../assets/screens/", import.meta.url);
mkdirSync(OUT, { recursive: true });

const SHOTS = [
  "week-front",
  "weeks-front",
  "month-front",
  "month-climb-front",
  "year-front",
  "streak-front",
  "last-distance-front",
  "last-pace-front",
  "last-records-front",
  "last-kudos-front",
  "pairing-code-front",
  "pairing-address-front",
  "hello-front",
];

function readPng(path) {
  const file = readFileSync(path);
  let width = 0, height = 0, channels = 3;
  const data = [];
  for (let offset = 8; offset < file.length; ) {
    const length = file.readUInt32BE(offset);
    const type = file.toString("ascii", offset + 4, offset + 8);
    const body = file.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      channels = body[9] === 6 ? 4 : 3;
    }
    if (type === "IDAT") data.push(body);
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const rows = [];
  let previous = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? row[i - channels] : 0;
      const b = previous[i];
      const c = i >= channels ? previous[i - channels] : 0;
      const p = a + b - c;
      const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      row[i] = (line[i] + [0, a, b, Math.floor((a + b) / 2), paeth][filter]) & 255;
    }
    rows.push(row);
    previous = row;
  }
  return { width, height, pixel: (x, y) => [0, 1, 2].map((k) => rows[y][x * channels + k]) };
}

const P = 10; // one LED per 10 units; the page scales the SVG
const S = 8.4; // lit square, like the bar's LEDs
const RX = 1.4;
const W = 72 * P, H = 16 * P;
const hex = (c) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
const svg = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${body}</svg>`;

for (const name of SHOTS) {
  const png = readPng(join(SRC, `${name}.png`));
  const dots = [];
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 72; x++) {
      const c = png.pixel(x, y);
      if (c[0] + c[1] + c[2] < 40) continue;
      dots.push(`<rect x="${x * P + (P - S) / 2}" y="${y * P + (P - S) / 2}" width="${S}" height="${S}" rx="${RX}" fill="${hex(c)}"/>`);
    }
  const lit = dots.join("");
  writeFileSync(
    new URL(`${name.replace("-front", "")}.svg`, OUT),
    svg(
      `<defs><filter id="g" x="-5%" y="-30%" width="110%" height="160%"><feGaussianBlur stdDeviation="2.2"/></filter></defs>` +
        `<g filter="url(#g)" opacity="0.35">${lit}</g>${lit}`,
    ),
  );
}

const off = [];
for (let y = 0; y < 16; y++)
  for (let x = 0; x < 72; x++) off.push(`<rect x="${x * P + (P - S) / 2}" y="${y * P + (P - S) / 2}" width="${S}" height="${S}" rx="${RX}"/>`);
writeFileSync(new URL("off.svg", OUT), svg(`<g fill="#141414">${off.join("")}</g>`));
console.log(`wrote ${SHOTS.length + 1} SVGs`);
