// T-006 browser evidence: sign-in, TOTP and idle-lock screens at 390/820/1180/1440 and
// 200% text, plus the sign-in → enrol → verify flow and the idle lock in a real browser.
// Usage: BASE_URL=http://localhost:3911 node --experimental-strip-types tests/ui/auth-screens.mjs <out-dir>
// Needs Playwright and the seeded synthetic account below.
// Seed: tests/ui/seeds/auth-screens.seed.ts — run: pnpm ui:run tests/ui/auth-screens.mjs (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { targets } from "./support/layout.ts";
// T-011 adds Playwright to the project; until then PLAYWRIGHT_CORE points at an
// installed playwright-core directory (never an npx cache).
const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? `${process.env.PLAYWRIGHT_CORE}/index.mjs` : "playwright-core");

const BASE = process.env.BASE_URL ?? "http://localhost:3911";
const OUT = process.argv[2] ?? "/tmp/t006ui";
const EMAIL = process.env.UI_EMAIL ?? "dokter.ui@klinik-sintetis.test";
const PASSPHRASE = process.env.UI_PASSWORD ?? "kuda-laut berenang 2026"; // synthetic
mkdirSync(OUT, { recursive: true });

function totp(secret) {
  const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.toUpperCase()].map((c) => a.indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const ctr = Buffer.alloc(8);
  ctr.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const m = createHmac("sha1", key).update(ctr).digest();
  const o = m[m.length - 1] & 15;
  return String((((m[o] & 0x7f) << 24) | (m[o + 1] << 16) | (m[o + 2] << 8) | m[o + 3]) % 1e6).padStart(6, "0");
}

const report = { layout: {}, flow: [], console: [] };
// Better Auth allows 3 sign-in requests per 10 s per client IP; a local run has no proxy
// IP header, so every request shares one bucket. Space sign-in submits accordingly.
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
// Next.js renders its own route-announcer alert; error messages live inside <main>.
const alertIn = (page, text) => page.locator("main").getByRole("alert").filter({ hasText: text });
const SIGN_IN_GAP = 4_000;
const browser = await chromium.launch();
try {
  // A step without what it works on goes to /masuk; the layout pass below gives each step what it needs: a session for the
  // enrolment and lock screens, the challenge cookie of a sign-in that still owes its code for /verifikasi.
  // Its own client address: this extra sign-in does not use up the flow's three per 10 s.
  const anon = await browser.newPage({ extraHTTPHeaders: { "x-real-ip": "203.0.113.77" } });
  for (const path of ["/verifikasi", "/aktifkan-2fa", "/terkunci"]) {
    await anon.goto(BASE + path);
    report.flow.push([`${path} without a sign-in goes to /masuk`, await anon.waitForURL(`${BASE}/masuk`).then(() => true, () => false)]);
  }
  await anon.getByLabel("Email").fill(EMAIL);
  await anon.getByLabel("Kata sandi").fill(PASSPHRASE);
  await anon.getByRole("button", { name: "Masuk" }).click();
  await anon.waitForURL((u) => !u.pathname.startsWith("/masuk") && u.pathname !== "/");
  const signedIn = await anon.context().storageState();
  await anon.close();
  const owesCode = { cookies: [{ name: "better-auth.two_factor", value: "x", domain: new URL(BASE).hostname, path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Lax" }], origins: [] };
  const state = { "/verifikasi": owesCode, "/aktifkan-2fa": signedIn, "/terkunci": signedIn };

  // Layout at each width and at 200% text.
  for (const path of ["/masuk", "/verifikasi", "/aktifkan-2fa", "/terkunci"]) {
    for (const w of [390, 820, 1180, 1440]) {
      for (const zoom of [1, 2]) {
        const page = await browser.newPage({ viewport: { width: w, height: 900 }, storageState: state[path] });
        page.on("console", (m) => m.type() === "error" && report.console.push(`${path} ${m.text()}`));
        await page.goto(BASE + path);
        if (new URL(page.url()).pathname !== path) throw new Error(`${path} at ${w} opened ${page.url()}`);
        if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
        const m = await page.evaluate(() => ({
          overflowX: document.documentElement.scrollWidth - document.documentElement.offsetWidth,
          h1: document.querySelector("h1")?.textContent,
          lang: document.documentElement.getAttribute("lang"),
        }));
        // Targets and names by the shared rule (HYG-AUDIT-60), with its 820 px touch pass.
        Object.assign(m, await targets(page));
        report.layout[`${path}@${w}${zoom === 2 ? "@200%" : ""}`] = m;
        if (zoom === 1 || w === 390) await page.screenshot({ path: `${OUT}${path.replace("/", "/")}-${w}${zoom === 2 ? "-200" : ""}.png`, fullPage: true });
        await page.close();
      }
    }
  }

  // Flow: sign in (no TOTP enrolled, role gate is T-007) → enrol → sign out → sign in → verify.
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  // The wrong password and the wrong code are answered 401, which the browser logs as a console error: each of those two
  // attempts may log exactly one (a flow below checks it was logged), every other console error fails the run.
  let allow401 = 0;
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    if (allow401 > 0 && m.text().includes("status of 401")) allow401 -= 1;
    else report.console.push(`flow ${m.text()}`);
  });
  await page.goto(BASE + "/masuk");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Kata sandi").fill("salah salah salah 1");
  allow401 = 1;
  await page.getByRole("button", { name: "Masuk" }).click();
  await alertIn(page, "Email atau kata sandi salah.").waitFor();
  report.flow.push(["wrong password", await page.locator("main").getByRole("alert").textContent()]);
  report.flow.push(["wrong password answered 401", allow401 === 0]);
  allow401 = 0;
  await page.screenshot({ path: `${OUT}/masuk-error-390.png` });

  await page.getByLabel("Kata sandi").fill(PASSPHRASE);
  await pause(SIGN_IN_GAP);
  await page.keyboard.press("Enter"); // keyboard submit
  await page.waitForURL(BASE + "/aktifkan-2fa"); // a doctor without an authenticator yet
  report.flow.push(["signed in", page.url()]);

  await page.goto(BASE + "/aktifkan-2fa");
  await page.getByLabel("Kata sandi").fill(PASSPHRASE);
  await page.getByRole("button", { name: "Lanjut" }).click();
  const secret = (await page.getByLabel("Kunci autentikator").textContent()).trim();
  report.flow.push(["enrol secret shown", secret.length >= 16]);
  await page.screenshot({ path: `${OUT}/aktifkan-2fa-step2-390.png`, fullPage: true });
  await page.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
  await page.getByRole("button", { name: "Aktifkan" }).click();
  await page.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click(); // step 3 of the enrolment
  await page.getByRole("button", { name: "Selesai" }).click();
  await page.waitForURL(BASE + "/");
  report.flow.push(["enrolled", page.url()]);

  await ctx.clearCookies();
  await pause(SIGN_IN_GAP);
  await page.goto(BASE + "/masuk");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Kata sandi").fill(PASSPHRASE);
  await page.getByRole("button", { name: "Masuk" }).click();
  await page.waitForURL(BASE + "/verifikasi");
  report.flow.push(["second sign-in asks for code", page.url()]);
  await page.getByLabel("Kode 6 digit").fill("000000");
  allow401 = 1;
  await page.getByRole("button", { name: "Verifikasi" }).click();
  await alertIn(page, "Kode tidak cocok").waitFor();
  report.flow.push(["wrong code", await page.locator("main").getByRole("alert").textContent()]);
  report.flow.push(["wrong code answered 401", allow401 === 0]);
  allow401 = 0;
  await page.getByLabel("Kode 6 digit").fill(totp(secret));
  await page.getByRole("button", { name: "Verifikasi" }).click();
  await page.waitForURL((u) => !/^\/(masuk|verifikasi)/.test(u.pathname)); // the last page of this person in this tab, else home (masuk/after.ts)
  report.flow.push(["verified", page.url()]);

  // Keyboard: focus order on /masuk.
  await page.goto(BASE + "/masuk");
  const order = [];
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("Tab");
    order.push(await page.evaluate(() => document.activeElement?.id || document.activeElement?.textContent));
  }
  report.flow.push(["tab order", order]);

  // Unlock screen: wrong password message, then server redirect.
  // The screen is for a locked session only: the page locks it the way the covered page does (components/shell/activity.tsx).
  await page.goto(BASE + "/masuk"); // stays where it is, also for somebody who is signed in
  report.flow.push(["the session locks", await page.evaluate(() => fetch("/api/v1/activity", { method: "DELETE" }).then((r) => r.ok))]);
  await page.goto(BASE + "/terkunci");
  await page.locator("form input[name=akun]").waitFor({ state: "attached" }); // whose lock it is arrives after the form; before that no password is tried
  await page.getByLabel("Kata sandi").fill("salah salah salah 1");
  await page.getByRole("button", { name: "Buka Kunci" }).click();
  await alertIn(page, "Kata sandi salah.").waitFor();
  report.flow.push(["unlock wrong", await page.locator("main").getByRole("alert").textContent()]);
  await page.getByLabel("Kata sandi").fill(PASSPHRASE);
  await page.getByRole("button", { name: "Buka Kunci" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/terkunci")); // to the page this person was on, else home (lib/return-to.ts)
  report.flow.push(["unlock ok", page.url()]);
  await ctx.close();
} catch (e) {
  for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: `${OUT}/stopped-here-${i}.png`, fullPage: true }).catch(() => {});
  report.error = String(e).split("\n")[0];
  process.exitCode = 1; // HYG-010 C-01: a failed flow fails the runner (the report is kept)
} finally {
  await browser.close();
}
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
