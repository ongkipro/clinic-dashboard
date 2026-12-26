// W21 IAM-15 browser evidence (Pulihkan Akses) at 390/1440 and 200% text:
// - the Owner (TOTP enrolled at first sign-in) opens the staff detail of "Dewi Kasir", opens Pulihkan Akses, confirms the in-person identity
//   check, writes the note, enters a live TOTP and creates the one-time link (shown once); the detail then shows the open link and Batalkan;
// - in another browser the link page shows the person and the clinic; the new password is set; /masuk confirms; the staff member signs
//   in with the new password; the link is then refused with the neutral message;
// - the Owner's Log Audit lists "Akses dipulihkan";
// - zero horizontal overflow, targets per tests/ui/support/layout.ts, zero unnamed controls, zero console errors.
// Seed: tests/ui/seeds/pulihkan.seed.ts — run: pnpm ui:run tests/ui/pulihkan.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { targets } from "./support/layout.ts";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

async function run() {
  const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? `${process.env.PLAYWRIGHT_CORE}/index.mjs` : "playwright-core");
  const BASE = process.env.BASE_URL!;
  const OUT = process.argv[2] ?? "/tmp/w21-pulihkan";
  const seed = JSON.parse(readFileSync(process.env.SEED ?? `${OUT}/seed.json`, "utf8")) as {
    password: string;
    people: { owner: { email: string }; fo: { email: string; staffId: string; name: string } };
  };
  const NEW_PASSPHRASE = "camar putih terbang 2027"; // synthetic
  mkdirSync(OUT, { recursive: true });
  const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
  const flow = report.flow as [string, unknown][];
  const onConsole = (m: { type(): string; text(): string }) =>
    m.type() === "error" && !m.text().includes("caret-color") && (report.console as string[]).push(m.text().slice(0, 200));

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

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function measure(page: any, key: string, shot: string, ready: () => Promise<unknown>) {
    for (const w of [390, 1440]) {
      for (const zoom of [1, 2]) {
        await page.setViewportSize({ width: w, height: 900 });
        await page.reload();
        await ready();
        if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
        const k = `${key}-${w}${zoom === 2 ? "@200%" : ""}`;
        (report.layout as Record<string, unknown>)[k] = await page.evaluate(() => ({ overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth) }));
        Object.assign((report.layout as Record<string, object>)[k], await targets(page));
        await page.screenshot({ path: `${OUT}/${shot}-${w}${zoom === 2 ? "-200" : ""}.png`, fullPage: true });
      }
    }
  }

  const browser = await chromium.launch();
  try {
    // 1. The Owner signs in (enrols 2FA) and issues the link.
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    page.on("console", onConsole);
    await page.goto(`${BASE}/masuk`);
    await page.getByLabel("Email").fill(seed.people.owner.email);
    await page.getByLabel("Kata sandi").fill(seed.password);
    await page.getByRole("button", { name: "Masuk" }).click();
    await page.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)
    await page.goto(`${BASE}/staf`);
    await page.waitForURL(`${BASE}/aktifkan-2fa`);
    await page.getByLabel("Kata sandi").fill(seed.password);
    await page.getByRole("button", { name: "Lanjut" }).click();
    const secret = (await page.getByLabel("Kunci autentikator").textContent())!.trim();
    await page.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
    await page.getByRole("button", { name: "Aktifkan" }).click();
    await page.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click(); // step 3 of the enrolment
    await page.getByRole("button", { name: "Selesai" }).click();
    await page.waitForURL(new RegExp(`^${BASE}/(?!masuk|aktifkan-2fa)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)

    const detail = `${BASE}/staf/${seed.people.fo.staffId}?bagian=akses`;
    await page.goto(detail);
    const trigger = page.getByRole("button", { name: "Pulihkan Akses" });
    await measure(page, "staf-detail", "pulihkan-detail", () => trigger.waitFor());
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await trigger.click();
    const sheet = page.getByRole("dialog", { name: "Pulihkan Akses" });
    await sheet.getByRole("checkbox").check();
    await sheet.getByLabel("Catatan pemeriksaan identitas").fill("Bertemu langsung di Cabang Kemang, KTP dicocokkan");
    await sheet.getByLabel("Kode autentikator Anda").fill(totp(secret));
    await page.waitForTimeout(350);
    await page.screenshot({ path: `${OUT}/pulihkan-sheet-390.png` });
    await sheet.getByRole("button", { name: "Buat Tautan Pemulihan", exact: true }).click();
    flow.push(["issue asks before creating", (await sheet.getByRole("alert").first().innerText()).includes("Buat tautan pemulihan untuk")]);
    await sheet.getByRole("button", { name: "Ya, Buat Tautan Pemulihan" }).click();
    const box = sheet.getByLabel("Tautan pemulihan");
    await box.waitFor().catch(async (e: unknown) => {
      await page.screenshot({ path: `${OUT}/pulihkan-refused-390.png` });
      throw new Error(`recovery link not shown: ${(await sheet.innerText()).replace(/\s+/g, " ").slice(0, 300)} (${String(e)})`);
    });
    const link = await box.inputValue();
    flow.push(["recovery link shown once (fragment form, HYG-AUDIT-69)", /\/masuk\/pulihkan#[A-Za-z0-9_-]{43}$/.test(link)]);
    await page.screenshot({ path: `${OUT}/pulihkan-link-390.png` });
    await page.keyboard.press("Escape");
    await page.reload();
    await page.getByText(/Ada tautan pemulihan yang berlaku sampai/).waitFor();
    flow.push(["detail shows the open link with Batalkan", await page.getByRole("button", { name: "Batalkan Tautan" }).waitFor().then(() => true, () => false)]);

    // 2. The staff member opens the link in another browser and sets a new password.
    const other = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p2 = await other.newPage();
    p2.on("console", onConsole);
    // HYG-AUDIT-69: an old path-form link still opens the same page; the browser moves the token to the fragment and clears it.
    const token = link.split("#")[1];
    await p2.goto(link.replace("/masuk/pulihkan#", "/masuk/pulihkan/"));
    await p2.getByRole("heading", { name: "Pulihkan Akses" }).waitFor();
    const named = p2.getByText(new RegExp(seed.people.fo.name)).first();
    await named.waitFor();
    flow.push(["old path-form link opens the page", p2.url() === `${BASE}/masuk/pulihkan`]);
    await p2.goto(link);
    await named.waitFor();
    flow.push(["token gone from the address bar and the page", p2.url() === `${BASE}/masuk/pulihkan` && !(await p2.content()).includes(token)]);
    await measure(p2, "pulihkan-link", "pulihkan-page", () => named.waitFor());
    await p2.setViewportSize({ width: 390, height: 844 });
    await p2.reload();
    await named.waitFor();
    flow.push(["link page names the person and clinic", (await p2.locator("main:visible").innerText()).includes("PT Klinik Pulih Sintetis")]);
    await p2.getByLabel("Kata sandi baru").fill(NEW_PASSPHRASE);
    await p2.getByLabel("Ulangi kata sandi").fill(NEW_PASSPHRASE);
    await p2.getByRole("button", { name: "Simpan Kata Sandi" }).click();
    await p2.waitForURL(/\/masuk\?pulihkan=selesai/);
    await p2.getByText(/Akses dipulihkan\./).waitFor();
    // The recovery page stays in the document, hidden (Activity). Its form is still there until the action's refresh remounts the
    // page empty (no token), and "Ulangi kata sandi" also matches "Kata sandi": wait until the form has gone.
    await p2.getByLabel(/Ulangi/).waitFor({ state: "detached" });
    await p2.screenshot({ path: `${OUT}/masuk-pulih-390.png`, fullPage: true });
    flow.push(["used → Masuk with confirmation", true]);
    await p2.getByLabel("Email").fill(seed.people.fo.email);
    await p2.getByLabel("Kata sandi").fill(NEW_PASSPHRASE);
    await p2.getByRole("button", { name: "Masuk" }).click();
    // Review Minor-3: the one-time holder notice comes before the app.
    await p2.waitForURL(`${BASE}/masuk/dipulihkan`);
    const notice = p2.getByText(/Akses akun Anda dipulihkan pada .* oleh Owner\. Bukan Anda yang meminta\? Segera hubungi Owner\./);
    await measure(p2, "dipulihkan", "dipulihkan", () => notice.waitFor());
    await p2.setViewportSize({ width: 390, height: 844 });
    flow.push(["holder sees the one-time recovery notice", true]);
    await p2.getByRole("button", { name: "Saya Mengerti" }).click();
    await p2.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)
    flow.push(["signed in with the new password", true]);
    await p2.goto(`${BASE}/masuk/dipulihkan`);
    await p2.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)
    flow.push(["notice shown once", true]);
    await p2.goto(link);
    await p2.getByText(/Tautan pemulihan ini tidak berlaku lagi\./).waitFor();
    flow.push(["link used once (neutral message)", true]);

    // 3. Post-use review: the Owner sees it in Log Audit.
    await page.goto(`${BASE}/audit`);
    await page.locator("main:visible h1, main:visible h2").first().waitFor();
    flow.push(["Log Audit lists Akses dipulihkan", (await page.locator("main:visible").innerText()).includes("Akses dipulihkan")]);
    await page.goto(detail);
    // The section streams in (Suspense): wait for it rather than sampling the first paint.
    flow.push(["detail offers Pulihkan Akses again", await page.getByRole("button", { name: "Pulihkan Akses" }).waitFor().then(() => true, () => false)]);
  } finally {
    await browser.close();
    writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  }
}
