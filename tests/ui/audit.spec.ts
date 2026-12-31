// T-008 browser evidence for Log Audit (UX-31) at 390/820/1180/1440 and 200% text: an
// owner signs in, enrols TOTP (the owner role requires it), opens /audit and sees the
// doctor's break-glass entry with reason and time; filters work; no session redirects to
// /masuk. Since T-030 the clinic and role come from the active context (Saya), not the
// URL: switching to a role that is not a log reader shows the permission message, URL
// selectors are ignored, and a forged context cookie for another clinic falls back to
// the account's own clinic. The seed gives the owner a second role (manager, branch B1).
// Runs only on request (it needs a running server and a seed):
//   RUN_UI=1 BASE_URL=... AUDIT_SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/audit.spec.ts out-dir
// Vitest collects *.spec.ts too; without RUN_UI it registers one skipped test and stops.
// (T-011 adds the Playwright runner; this script needs only playwright-core.)
// Seed: tests/ui/seeds/audit.seed.ts — run: pnpm ui:run tests/ui/audit.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pickOption } from "./_select.ts";
import { targets } from "./support/layout.ts";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
await run();
}

async function run() {
const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? `${process.env.PLAYWRIGHT_CORE}/index.mjs` : "playwright-core");
const BASE = process.env.BASE_URL ?? "http://localhost:3911";
const OUT = process.argv[2] ?? "/tmp/t008ui";
const seed = JSON.parse(readFileSync(process.env.AUDIT_SEED ?? `${OUT}/seed.json`, "utf8")) as { tenant: string; ownerEmail: string };
const PASSPHRASE = "kuda-laut berenang 2026"; // synthetic
mkdirSync(OUT, { recursive: true });

function totp(secret: string): string {
  const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.toUpperCase()].map((c) => a.indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const ctr = Buffer.alloc(8);
  ctr.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const m = createHmac("sha1", key).update(ctr).digest();
  const o = m[m.length - 1] & 15;
  return String((((m[o] & 0x7f) << 24) | (m[o + 1] << 16) | (m[o + 2] << 8) | m[o + 3]) % 1e6).padStart(6, "0");
}

const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
const onConsole = (m: { type(): string; text(): string }) =>
  m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200));
const flow = report.flow as unknown[];
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on("console", onConsole);
  page.on("pageerror", (e: Error) => (report.console as string[]).push(`pageerror: ${e.message.slice(0, 200)}`));
  await page.goto(`${BASE}/audit`);
  await page.waitForURL(`${BASE}/masuk`);
  flow.push(["no session redirects", page.url()]);

  await page.getByLabel("Email").fill(seed.ownerEmail);
  await page.getByLabel("Kata sandi").fill(PASSPHRASE);
  await page.getByRole("button", { name: "Masuk" }).click();
  await page.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)
  await page.goto(`${BASE}/audit`);
  await page.waitForURL(`${BASE}/aktifkan-2fa`);
  flow.push(["owner without TOTP is sent to enrol", page.url()]);
  await page.getByLabel("Kata sandi").fill(PASSPHRASE);
  await page.getByRole("button", { name: "Lanjut" }).click();
  const secret = (await page.getByLabel("Kunci autentikator").textContent())!.trim();
  await page.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
  await page.getByRole("button", { name: "Aktifkan" }).click();
  await page.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click(); // step 3 of the enrolment
  await page.getByRole("button", { name: "Selesai" }).click();
  await page.waitForURL(new RegExp(`^${BASE}/(?!masuk|aktifkan-2fa)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)

  const url = `${BASE}/audit`;
  for (const w of [390, 820, 1180, 1440]) {
    for (const zoom of [1, 2]) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(url);
      await page.getByText("Log utuh:").waitFor();
      if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      report.layout = {
        ...(report.layout as object),
        [`${w}${zoom === 2 ? "@200%" : ""}`]: { ...(await page.evaluate(() => {
          return {
            overflowX: document.documentElement.scrollWidth - document.documentElement.offsetWidth,
            lang: document.documentElement.lang,
            entries: document.querySelectorAll("main li").length,
          };
        })), ...(await targets(page)) },
      };
      if (zoom === 1 || w === 390) await page.screenshot({ path: `${OUT}/audit-${w}${zoom === 2 ? "-200" : ""}.png`, fullPage: true });
    }
  }
  await page.setViewportSize({ width: 820, height: 900 });
  await page.goto(url);
  await page.getByText("Log utuh:").waitFor();
  const firstRow = await page.evaluate(() => Math.round([...document.querySelectorAll('ul[aria-label="Catatan log audit"] > li, [role="region"][aria-label="Catatan log audit"] tbody tr')].find((e) => (e as HTMLElement).offsetParent)!.getBoundingClientRect().top));
  flow.push([`UX4D-08: at 820 the first row starts above y 480 (${firstRow})`, firstRow < 480]);
  const text = await page.locator("main:visible").innerText();
  flow.push(["break-glass with reason shown", text.includes("Akses darurat ke rekam medis") && text.includes("Alasan: Pasien gawat, riwayat alergi diperlukan segera")]);
  flow.push(["time shown", (await page.locator("main:visible time").count()) >= 2]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  await page.getByText("Log utuh:").waitFor();
  const openFilter = () => page.locator("main:visible summary", { hasText: "Filter" }).click(); // at 390 the fields sit behind "Filter" (UX4D-08)
  await openFilter();
  await pickOption(page.getByRole("combobox", { name: "Aksi" }), "break_glass");
  await page.getByRole("button", { name: "Terapkan" }).click();
  await page.waitForURL(/aksi=break_glass/);
  flow.push(["after filter url", page.url().replace(BASE, "")]);
  await page.getByText("Log utuh:").waitFor();
  flow.push(["filter by action", await page.locator("main:visible li").count()]);
  // The period is a FormDateRangePicker (HYG-AUDIT-61 round 4): open it (a bottom sheet at 390), go two months back, pick the 1st
  // and the 2nd (max is today, so the empty period is in the past; the seed's entries are today) and apply. Only the period filters.
  await page.goto(url);
  await page.getByText("Log utuh:").waitFor();
  const wib = new Date(Date.now() + 7 * 3_600_000); // the calendar opens on the month in Jakarta: on the 1st before 07.00 UTC still has the month before
  const back = new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth() - 2, 1));
  const d1 = back.toISOString().slice(0, 10), d2 = `${d1.slice(0, 8)}02`;
  await openFilter();
  await page.getByLabel("Periode").click();
  for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "Bulan sebelumnya" }).click();
  await page.locator(`[data-date="${d1}"]`).click();
  await page.locator(`[data-date="${d2}"]`).click();
  await page.getByRole("button", { name: "Terapkan" }).click();
  await page.waitForURL(new RegExp(`dari=${d1}&sampai=${d2}&aksi=&`));
  await page.getByText("Tidak ada catatan untuk filter ini.").waitFor();
  flow.push(["filtered empty state", true]);
  await page.screenshot({ path: `${OUT}/audit-empty-390.png`, fullPage: true });

  // A filtered page past the oldest entry still offers "Hapus Filter" (once), beside the way back to the newest.
  await page.goto(`${BASE}/audit?aksi=break_glass&sebelum=1`);
  await page.getByText("Tidak ada catatan yang lebih lama untuk filter ini.").waitFor();
  flow.push(["UX4D-08: past the last page of a filter, Hapus Filter shows once", (await page.getByRole("link", { name: "Hapus Filter", exact: true }).count()) === 1
    && (await page.getByRole("link", { name: "Hapus Filter", exact: true }).getAttribute("href")) === "/audit"]);
  await page.screenshot({ path: `${OUT}/audit-past-end-390.png`, fullPage: true });

  // URL selectors are ignored: the active context (owner) still decides.
  await page.goto(`${BASE}/audit?klinik=00000000-0000-7000-8000-000000000000&peran=manager`);
  await page.getByText("Log utuh:").waitFor();
  flow.push(["URL selectors ignored", true]);
  // A forged context cookie for another clinic falls back to the owner's own clinic.
  await ctx.addCookies([{ name: "clinic_context", value: JSON.stringify({ t: "00000000-0000-7000-8000-000000000000", r: "owner", b: null }), url: BASE }]);
  await page.goto(url);
  await page.getByText("Log utuh:").waitFor();
  const fellBack = (await page.locator("main:visible").innerText()).includes("Akses darurat ke rekam medis");
  if (!fellBack) throw new Error("forged clinic cookie did not fall back to the owner's clinic");
  flow.push(["forged clinic cookie falls back", fellBack]);
  // Ganti Peran → Manajer (not a log reader): the permission message.
  await page.goto(`${BASE}/saya/peran`);
  await page.getByRole("button", { name: /^Manajer/ }).click();
  await page.waitForURL(`${BASE}/ringkasan/cabang`); // a role begins on its own first page (modules/org/context/actions.ts)
  await page.goto(url);
  await page.getByText("Anda tidak memiliki akses ke log audit.").waitFor();
  flow.push(["role not a log reader (via Ganti Peran)", "permission message"]);
  await ctx.close();
} catch (e) {
  report.error = String(e).split("\n")[0];
  process.exitCode = 1; // HYG-010 C-01: a failed flow fails the runner (the report is kept)
} finally {
  await browser.close();
}
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
}
