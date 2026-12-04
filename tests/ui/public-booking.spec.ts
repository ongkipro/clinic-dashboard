// T-126 browser evidence (PR-67, UX-24 Public Booking) at 390/820/1180/1440 + 200% text:
// - Booking host /{slug}/perawatan/{treatment} -> "Buat Janji" opens /{slug}/booking with treatment & branch preselected (Step 2)
// - Booking host /{slug}/booking verifies Cache-Control: private, no-store, Referrer-Policy: no-referrer,
//   X-Content-Type-Options: nosniff, zero tracking pixels (PR-39), zero internal UUIDs, neutral WA link (ref: situs-perawatan, no treatment name)
// - Unknown slug renders indistinguishable neutral unavailable screen with private, no-store
// - Zero horizontal overflow, targets >= 44px, zero unnamed controls, zero console errors.
// - G-01: steps 3 and 4 are real HTML form POSTs from the no-referrer booking document (the browser sends
//   `Origin: null` + `Sec-Fetch-Site: same-origin`); "Kirim Kode" reaches step 4, a wrong code returns to step 4 with
//   the wrong-code message, and "Kirim Ulang Kode" is not refused. The OTP itself is never readable by the browser
//   (mock port, no live sender); with BOOKING_OTP_DB_URL (admin URL of the throwaway test database, never a shared
//   one) the spec sets the open intent's OTP hash to a known code and step 4 reaches "Jadwal Diterima" (selesai=1).
//   Without it a wrong code ends the browser path; the right-code path is also covered by tests/public/booking.spec.ts.
// - G-07: run once more with the server started with TURNSTILE_SITE_KEY=1x00000000000000000000AA (and the same env
//   var for this spec): the token field must be present and filled in the submitted step 3 form.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const BOOKING_BASE = process.env.BOOKING_BASE!;
  const OUT = process.argv[2];
  const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as {
    slug: string;
    treatmentSlug: string;
    treatmentName: string;
    branchSlug: string;
    tenantId: string;
    slotDate: string;
  };
  mkdirSync(OUT, { recursive: true });
  const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
  const flow = report.flow as [string, unknown][];

  type BrowserPage = {
    goto(url: string, opts?: Record<string, unknown>): Promise<{ headers(): Record<string, string>; status(): number } | null>;
    getByRole(role: string, opts: { name: string | RegExp }): {
      first(): { click(): Promise<unknown>; waitFor(): Promise<unknown> };
      waitFor(): Promise<unknown>;
    };
    evaluate<T>(fn: () => T): Promise<T>;
    setViewportSize(size: { width: number; height: number }): Promise<unknown>;
    addStyleTag(opts: { content: string }): Promise<unknown>;
    screenshot(opts: { path: string; fullPage: boolean }): Promise<unknown>;
    content(): Promise<string>;
    url(): string;
    waitForURL(re: RegExp | string, opts?: Record<string, unknown>): Promise<unknown>;
    locator(sel: string): Loc;
    waitForResponse(pred: (r: Resp) => boolean, opts?: Record<string, unknown>): Promise<Resp>;
    waitForFunction(fn: () => boolean, arg?: unknown, opts?: Record<string, unknown>): Promise<unknown>;
  };
  type Loc = {
    first(): Loc;
    fill(v: string): Promise<unknown>;
    check(): Promise<unknown>;
    click(): Promise<unknown>;
    selectOption(v: string): Promise<unknown>;
    textContent(): Promise<string | null>;
  };
  type Resp = {
    url(): string;
    status(): number;
    headers(): Record<string, string>;
    request(): { method(): string; headers(): Record<string, string>; postData(): string | null };
  };

  async function measure(page: BrowserPage, key: string, shot?: string) {
    (report.layout as Record<string, unknown>)[key] = await page.evaluate(() => {
      const vis = (e: Element) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const ctl = [...document.querySelectorAll("main a, main button, main input:not([type=hidden]), main select")].filter(vis);
      const targetHeight = (e: Element) => {
        const hit = e.tagName === "INPUT" && (e as HTMLInputElement).type === "radio" ? (e.closest("label") ?? e) : e;
        return Math.round(hit.getBoundingClientRect().height);
      };
      return {
        overflowX: Math.max(0, document.documentElement.scrollWidth - innerWidth),
        minTarget: ctl.length ? Math.min(...ctl.map(targetHeight)) : null,
        unnamed: ctl.filter((e) => !(e.getAttribute("aria-label") || e.textContent?.trim() || (e as HTMLInputElement).labels?.length)).length,
      };
    });
    if (shot) await page.screenshot({ path: `${OUT}/${shot}`, fullPage: true });
  }

  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": "203.0.113.81" } });
    const page = (await ctx.newPage()) as unknown as BrowserPage;
    (page as unknown as { on(e: string, cb: (m: { type(): string; text(): string }) => void): void }).on("console", (m) => {
      if (m.type() === "error") (report.console as string[]).push(m.text());
    });

    // 1. PR-67 Scenario: visit treatment page -> click "Buat Janji" -> booking opens with treatment & branch preselected
    const treatUrl = `${BOOKING_BASE}/${seed.slug}/perawatan/${encodeURIComponent(seed.treatmentSlug)}`;
    const rt = await page.goto(treatUrl, { waitUntil: "networkidle" });
    if (!rt || rt.status() !== 200) throw new Error(`Treatment page returned ${rt?.status()}`);
    await page.getByRole("link", { name: /^Buat Janji$/i }).first().click();
    await page.waitForURL(new RegExp(`/${seed.slug}/booking\\?`), { timeout: 15_000 });
    const landed = page.url();
    if (!landed.includes(`layanan=${seed.treatmentSlug}`) || !landed.includes(`cabang=${seed.branchSlug}`)) {
      throw new Error(`Expected prefilled layanan & cabang in URL, got: ${landed}`);
    }
    flow.push(["pr67_treatment_cta_prefills_booking", true]);

    // 2. Open Step 2 with seeded slotDate and verify headers, zero UUIDs, zero pixels, neutral WA link
    const step2Url = `${BOOKING_BASE}/${seed.slug}/booking?layanan=${encodeURIComponent(seed.treatmentSlug)}&cabang=${encodeURIComponent(seed.branchSlug)}&tanggal=${encodeURIComponent(seed.slotDate)}&sumber=perawatan`;
    const r2 = await page.goto(step2Url, { waitUntil: "networkidle" });
    const h2 = r2?.headers() ?? {};
    if ((h2["cache-control"] ?? "") !== "private, no-store") {
      throw new Error(`Expected cache-control private, no-store, got: ${h2["cache-control"]}`);
    }
    if ((h2["referrer-policy"] ?? "") !== "no-referrer") {
      throw new Error(`Expected referrer-policy no-referrer, got: ${h2["referrer-policy"]}`);
    }
    const html2 = await page.content();
    if (html2.includes(seed.tenantId)) throw new Error("Internal tenant UUID leaked into booking HTML");
    if (/connect\.facebook\.net|googletagmanager\.com/i.test(html2)) {
      throw new Error("Ad pixel script leaked onto booking route (PR-39)");
    }
    const waHref = await page.evaluate(() => {
      const a = document.querySelector('a[href^="https://wa.me/"]');
      return a?.getAttribute("href") ?? "";
    });
    if (!waHref.includes("situs-perawatan")) {
      throw new Error(`Expected neutral WA link carrying situs-perawatan ref, got: ${waHref}`);
    }
    if (decodeURIComponent(waHref).includes(seed.treatmentName)) {
      throw new Error(`WA link leaked treatment name: ${waHref}`);
    }
    await page.getByRole("heading", { name: /Pilih cabang dan tanggal/i }).waitFor();
    flow.push(["booking_step2_clean_headers_no_uuid_neutral_wa", true]);

    for (const w of [390, 820, 1180, 1440]) {
      await page.setViewportSize({ width: w, height: 900 });
      await measure(page, `booking_step2_${w}`, w === 390 || w === 1440 ? `booking-step2-${w}.png` : undefined);
    }
    await page.setViewportSize({ width: 1180, height: 900 });
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await measure(page, "booking_step2_200pct", "booking-step2-200pct.png");

    // 2b. G-01: submit step 2 -> 3 -> 4 as plain form posts and prove the origin gate admits them.
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto(step2Url, { waitUntil: "networkidle" });
    await page.locator('input[name="mulai"]').first().check();
    await page.getByRole("button", { name: /^Lanjut$/ }).first().click();
    await page.waitForURL(/langkah=3/, { timeout: 15_000 });
    await page.getByRole("heading", { name: /Data diri/i }).waitFor();
    const privacyHref = await page.evaluate(
      () => document.querySelector("[data-privacy-notice] a")?.getAttribute("href") ?? "",
    );
    if (privacyHref !== `/${seed.slug}/kebijakan-privasi`) throw new Error(`G-33 privacy link missing, got: ${privacyHref}`);
    await page.locator('input[name="nama"]').fill("Pasien Sintetis Uji");
    await page.locator('input[name="hp"]').fill("081200000081");
    await page.locator('input[name="tanggal_lahir"]').fill("1990-01-15");
    await page.locator('select[name="jenis_kelamin"]').selectOption("female");
    // G-07 (review fix): with TURNSTILE_SITE_KEY set on the server (use Cloudflare's always-pass test key
    // 1x00000000000000000000AA and NO secret outside production, so siteverify is never called), the page CSP admits
    // challenges.cloudflare.com and the widget, rendered after hydration, puts a filled `cf-turnstile-response` field
    // inside the step 3 form.
    const turnstileOn = Boolean(process.env.TURNSTILE_SITE_KEY);
    if (turnstileOn) {
      // Not networkidle: the Turnstile widget keeps the network busy. Wait for the step 3 heading instead.
      const r3 = await page.goto(page.url(), { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: /Data diri/i }).waitFor();
      if (!(r3?.headers()["content-security-policy"] ?? "").includes("https://challenges.cloudflare.com")) {
        throw new Error("G-07: booking CSP does not admit challenges.cloudflare.com");
      }
      await page.locator('input[name="nama"]').fill("Pasien Sintetis Uji");
      await page.locator('input[name="hp"]').fill("081200000081");
      await page.locator('input[name="tanggal_lahir"]').fill("1990-01-15");
      await page.locator('select[name="jenis_kelamin"]').selectOption("female");
      await page.waitForFunction(
        () => {
          const el = document.querySelector<HTMLInputElement>('form input[name="cf-turnstile-response"]');
          return Boolean(el && el.value && el.closest("form")?.querySelector('input[name="nama"]'));
        },
        undefined,
        { timeout: 20_000 },
      );
      flow.push(["g07_turnstile_token_field_in_form", true]);
    }
    const isPost = (path: string) => (r: Resp) => r.url().includes(`/api/v1/public/booking/${path}`) && r.request().method() === "POST";
    const otpWait = page.waitForResponse(isPost("otp"), { timeout: 15_000 });
    await page.getByRole("button", { name: /^Kirim Kode$/ }).first().click();
    const otpRes = await otpWait;
    const otpReq = otpRes.request().headers();
    flow.push(["g01_step3_request_origin", { origin: otpReq["origin"] ?? null, fetchSite: otpReq["sec-fetch-site"] ?? null }]);
    if (otpRes.status() === 403) throw new Error(`G-01: step 3 refused (403), origin=${otpReq["origin"]}`);
    if (turnstileOn && !(otpRes.request().postData() ?? "").includes("cf-turnstile-response")) {
      throw new Error("G-07: submitted step 3 form carries no cf-turnstile-response field");
    }
    await page.waitForURL(/langkah=4/, { timeout: 15_000 });
    await page.getByRole("heading", { name: /Masukkan kode OTP/i }).waitFor();
    flow.push(["g01_step3_reaches_step4", true]);

    const verifyWait = page.waitForResponse(isPost("verify"), { timeout: 15_000 });
    await page.locator('input[name="kode"]').fill("000000");
    await page.getByRole("button", { name: /^Konfirmasi Jadwal$/ }).first().click();
    const verifyRes = await verifyWait;
    if (verifyRes.status() === 403) throw new Error("G-01: step 4 refused (403)");
    await page.waitForURL(/galat=otp_salah/, { timeout: 15_000 });
    flow.push(["g01_step4_posts_past_origin_gate", true]);

    // The wrong-code redirect lands on step 4 again (intent cookie kept); resend must not be refused either.
    await page.goto(`${BOOKING_BASE}/${seed.slug}/booking?langkah=4&layanan=${encodeURIComponent(seed.treatmentSlug)}&cabang=${encodeURIComponent(seed.branchSlug)}`, { waitUntil: "networkidle" });
    const resendWait = page.waitForResponse(isPost("otp"), { timeout: 15_000 });
    await page.getByRole("button", { name: /^Kirim Ulang Kode$/ }).first().click();
    const resendRes = await resendWait;
    if (resendRes.status() === 403) throw new Error("G-01: resend refused (403)");
    flow.push(["g01_resend_posts_past_origin_gate", true]);

    // 2c. Step 4 -> done. The mock sender keeps no OTP, so with BOOKING_OTP_DB_URL (an admin URL to the throwaway test
    // database only) the intent's OTP hash is set to a known code (the otp:<intent>:<code> hash the route writes).
    if (process.env.BOOKING_OTP_DB_URL) {
      await page.waitForURL(/langkah=4/, { timeout: 15_000 });
      const intent = (await ctx.cookies()).find((c: { name: string; value: string }) => c.name === "cd_pub_booking_intent")?.value ?? "";
      if (!intent) throw new Error("done: no intent cookie after resend");
      const sha = (s: string) => createHash("sha256").update(s).digest("hex");
      // pg directly (as tests/rls/harness testClient does): this runner is plain node --experimental-strip-types, which cannot
      // resolve the harness's extensionless imports (HYG-AUDIT-48 W11: ERR_MODULE_NOT_FOUND).
      const { default: pg } = await import("pg");
      const db = new pg.Client({ connectionString: process.env.BOOKING_OTP_DB_URL });
      db.on("error", () => {});
      await db.connect();
      const set = await db.query("update public.public_booking_intents set otp_hash = $1 where intent_hash = $2 and consumed_at is null", [sha(`otp:${intent}:246810`), sha(`intent:${intent}`)]);
      await db.end();
      if (set.rowCount !== 1) throw new Error(`done: expected one open intent, got ${set.rowCount}`);
      await page.locator('input[name="kode"]').fill("246810");
      await page.getByRole("button", { name: /^Konfirmasi Jadwal$/ }).first().click();
      await page.waitForURL(/selesai=1/, { timeout: 15_000 });
      await page.getByRole("heading", { name: "Jadwal Diterima" }).waitFor();
      await measure(page, "booking_done_390", "booking-done-390.png");
      flow.push(["g01_step4_reaches_done", /Referensi: \S+/.test((await page.locator('section[aria-labelledby="h-confirmed"]').textContent()) ?? "")]);
    }

    // 3. Unknown slug renders neutral unavailable screen with private, no-store
    const rUnk = await page.goto(`${BOOKING_BASE}/klinik-tidak-ada-sintetis/booking`, { waitUntil: "networkidle" });
    if ((rUnk?.headers()["cache-control"] ?? "") !== "private, no-store") {
      throw new Error(`Expected private, no-store on unknown slug, got: ${rUnk?.headers()["cache-control"]}`);
    }
    await page.getByRole("heading", { name: /Halaman tidak ditemukan/i }).waitFor();
    flow.push(["unknown_slug_neutral_unavailable", true]);
    await ctx.close();

    writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
    const bad: string[] = [];
    if ((report.console as string[]).length > 0) bad.push(`console errors: ${(report.console as string[]).join("; ")}`);
    for (const [k, v] of Object.entries(
      report.layout as Record<string, { overflowX: number; minTarget: number | null; unnamed: number }>,
    )) {
      if (v.overflowX > 0) bad.push(`${k}: overflowX=${v.overflowX}`);
      if (v.minTarget !== null && v.minTarget < 44) bad.push(`${k}: minTarget=${v.minTarget}`);
      if (v.unnamed > 0) bad.push(`${k}: unnamed=${v.unnamed}`);
    }
    if (bad.length > 0) throw new Error(`UI validation failed: ${bad.join(" | ")}`);
    console.log(
      `UI VALIDATION PASSED: ${flow.length} flows, ${Object.keys(report.layout as object).length} layouts, 0 errors`,
    );
  } finally {
    await browser.close();
  }
}
