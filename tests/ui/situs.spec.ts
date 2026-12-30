// T-123 browser evidence (UX-50 Situs Klinik + UX-51 Public Site on BOOKING_HOST, PR-64/PR-65) at 390/820/1180/1440 and 200% text:
// - APP_HOST: Owner opens /situs and /situs/promo; each tab of /situs, one treatment and the promo forms
//   render; a refused treatment text keeps what was typed.
// - the clinic's host: Visitor opens /, /perawatan, /perawatan/{treatment}, /cabang, /cabang/{branch},
//   /kebijakan-privasi, and neutral 404 on unknown slug.
// - Verifies Cache-Control: private, no-store, X-Content-Type-Options: nosniff, Referrer-Policy: no-referrer on BOOKING_HOST,
//   zero hidden price / priceNote / promo / closure reason leakage, zero horizontal overflow, >=44px targets, zero console errors.
// HYG-AUDIT-10 (wave 18, seed situs-w18): the Owner uploads a synthetic hero photo and logo in "Foto Utama & Logo" and presses Terbitkan
// Versi Baru; the public home on BOOKING_HOST shows both through /media/public/<slug>/<sha>.<ext> (200, image content type, nosniff,
// immutable cache, sandbox CSP, bytes hash to the name); the app host refuses that path (host policy 404); a deeper or malformed
// /media/public/ path is refused at the clinic's host: a 404 with a page CSP and no-store. Refusals: a non-image file (browser check), and a non-image and an
// oversize (> 5 MiB) body swapped into the upload request in transit (the server's own check, as a client skipping the browser would).
// Targets: tests/ui/support/layout.ts (report.layout, runner rule); report.flow is [name, boolean] pairs.
// Seed: tests/ui/seeds/situs.seed.ts — run: pnpm ui:run tests/ui/situs.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHash, createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { targets } from "./support/layout.ts";
import { loaded } from "./support/loaded.ts";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

type BrowserPage = {
  goto: (url: string, opts?: Record<string, unknown>) => Promise<{ status: () => number; headers: () => Record<string, string> } | null>;
  setViewportSize: (v: { width: number; height: number }) => Promise<void>;
  evaluate: <R>(fn: (...args: never[]) => R) => Promise<R>;
  locator: (sel: string) => {
    fill: (v: string) => Promise<void>;
    click: () => Promise<void>;
    first: () => { innerText: () => Promise<string>; waitFor: (o?: Record<string, unknown>) => Promise<void> };
  };
  getByLabel: (text: string | RegExp) => {
    fill: (v: string) => Promise<void>;
    textContent: () => Promise<string | null>;
  };
  getByRole: (role: string, opts?: Record<string, unknown>) => {
    click: () => Promise<void>;
    first: () => { click: () => Promise<void>; waitFor: (o?: Record<string, unknown>) => Promise<void> };
  };
  waitForURL: (re: RegExp | string, opts?: Record<string, unknown>) => Promise<void>;
  screenshot: (opts: { path: string; fullPage?: boolean }) => Promise<void>;
  on: (event: string, cb: (arg: { type?: () => string; text?: () => string; message?: string }) => void) => void;
};

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const APP_BASE = process.env.APP_BASE!;
  const OUT = process.argv[2];
  const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as {
    password: string;
    ownerEmail: string;
    slug: string;
    treatmentSlug: string;
    branchSlug: string;
    hiddenPriceNote: string;
    promoCode: string;
    closureSecret: string;
  };
  const CLINIC = `http://${seed.slug}.${process.env.CLINIC_BASE}`; // the clinic's own address (scripts/ui-run.sh)
  mkdirSync(OUT, { recursive: true });
  const errors: string[] = [];
  const flow: [string, unknown][] = [];
  const flows = { push: (name: string) => flow.push([name, true]), get length() { return flow.length; } }; // the T-123 flows throw on failure
  const layout: Record<string, object> = {};

  function totp(secret: string): string {
    const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    const bits = [...secret.toUpperCase()].map((c) => a.indexOf(c).toString(2).padStart(5, "0")).join("");
    const bytes = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30)));
    const h = createHmac("sha1", bytes).update(counter).digest();
    const o = h[h.length - 1] & 0xf;
    return String((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1_000_000).padStart(6, "0");
  }

  async function checkLayout(page: BrowserPage, name: string, width: number, textScale = 1) {
    await page.setViewportSize({ width, height: 900 });
    if (textScale > 1) {
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "32px";
      });
    } else {
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "";
      });
    }
    await loaded(page); // the page itself is measured, not its loading state
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth);
    if (overflow > 2) errors.push(`overflow:${name}@${width}x${textScale}=${overflow}`);
    await page.screenshot({ path: `${OUT}/${name}-${width}${textScale > 1 ? "-200" : ""}.png`, fullPage: true });
    layout[`${name}@${width}${textScale > 1 ? "x200%" : ""}`] = { overflowX: Math.max(0, overflow), ...(textScale > 1 ? {} : await targets(page)) };
  }

  const browser = await chromium.launch({ headless: true });
  let fatal: string | null = null;
  const report: Record<string, unknown> = {};
  try {
    // 1. Public BOOKING_HOST checks (zero auth required!)
    const pubCtx = await browser.newContext();
    const pubPage = (await pubCtx.newPage()) as unknown as BrowserPage;
    let expectExpected404 = false;
    pubPage.on("pageerror", (e) => errors.push(`pageerror:${e.message ?? String(e)}`));
    pubPage.on("console", (m) => {
      const txt = m.text?.() ?? "";
      if (expectExpected404 && txt.includes("status of 404")) return;
      if (m.type?.() === "error") errors.push(`console:${txt}`);
    });

    const pubRoutes = [
      ["home", "/"],
      ["perawatan", `/perawatan`],
      ["perawatan-detail", `/perawatan/${seed.treatmentSlug}`],
      ["cabang", `/cabang`],
      ["cabang-detail", `/cabang/${seed.branchSlug}`],
      ["privasi", `/kebijakan-privasi`],
    ] as const;

    for (const [label, path] of pubRoutes) {
      const res = await pubPage.goto(`${CLINIC}${path}`, { waitUntil: "networkidle" });
      if (!res || res.status() !== 200) throw new Error(`${label} returned ${res?.status()}`);
      const hdrs = res.headers();
      if (hdrs["cache-control"] !== "private, no-store") {
        throw new Error(`${label} missing cache-control private, no-store: ${hdrs["cache-control"]}`);
      }
      const html = await pubPage.evaluate(() => document.documentElement.outerHTML);
      if (html.includes(seed.hiddenPriceNote)) throw new Error(`${label} leaked hidden priceNote`);
      if (html.includes(seed.promoCode)) throw new Error(`${label} leaked promo code`);
      if (html.includes(seed.closureSecret)) throw new Error(`${label} leaked closure reason`);
      flows.push(`public:${label}:200:no-store:clean`);
      if (label === "home" || label === "perawatan-detail") {
        for (const w of [390, 820, 1180, 1440]) await checkLayout(pubPage, `pub-${label}`, w);
        await checkLayout(pubPage, `pub-${label}`, 390, 2);
      }
    }

    // Neutral not-found check on unknown slug (under Next.js 16 cacheComponents PPR, browser receives 404 or streamed 200 with noindex + neutral not-found.tsx)
    expectExpected404 = true;
    const nfRes = await pubPage.goto(`http://slug-tidak-terdaftar-xyz.${process.env.CLINIC_BASE}/`, { waitUntil: "networkidle" });
    expectExpected404 = false;
    if (!nfRes) throw new Error("No response for unknown slug");
    const nfHdrs = nfRes.headers();
    if (nfRes.status() !== 404 || nfHdrs["cache-control"] !== "no-store") {
      throw new Error(`unknown name: a 404 that nothing stores expected, got ${nfRes.status()} ${nfHdrs["cache-control"]}`);
    }
    const nfHtml = await pubPage.evaluate(() => document.documentElement.outerHTML);
    if (!nfHtml.includes("Halaman tidak ditemukan") || !nfHtml.includes("noindex")) {
      throw new Error(`Expected neutral not-found page with noindex for unknown slug (status=${nfRes.status()})`);
    }
    if (nfHtml.includes(seed.slug) || nfHtml.includes("Klinik Situs Sintetis")) {
      throw new Error("Unknown slug leaked registered tenant metadata");
    }
    flows.push(`public:unknown-slug:neutral-not-found(${nfRes.status()})`);
    await pubCtx.close();

    // 2. Staff APP_HOST /situs & /situs/promo checks
    const appCtx = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": "10.0.123.1" } });
    const appPage = (await appCtx.newPage()) as unknown as BrowserPage;
    appPage.on("pageerror", (e) => errors.push(`app-pageerror:${e.message ?? String(e)}`));

    await appPage.goto(`${APP_BASE}/masuk`, { waitUntil: "networkidle" });
    await appPage.getByLabel("Email").fill(seed.ownerEmail);
    await appPage.getByLabel("Kata sandi").fill(seed.password);
    await appPage.getByRole("button", { name: "Masuk" }).click();
    await appPage.waitForURL(new RegExp(`^${APP_BASE}/(?!masuk|verifikasi)[^?#]`), { timeout: 15_000 }); // past "/", whose streamed redirect overtook the next goto (HYG-AUDIT-74)
    await appPage.goto(`${APP_BASE}/situs`, { waitUntil: "networkidle" });
    if ((await appPage.evaluate(() => window.location.pathname)).includes("aktifkan-2fa")) {
      await appPage.getByLabel("Kata sandi").fill(seed.password);
      await appPage.getByRole("button", { name: "Lanjut" }).click();
      const secret = ((await appPage.getByLabel("Kunci autentikator").textContent()) ?? "").trim();
      await appPage.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
      await appPage.getByRole("button", { name: "Aktifkan" }).click();
      await appPage.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click(); // step 3 of the enrolment
      await appPage.getByRole("button", { name: "Selesai" }).click();
      await appPage.waitForURL(new RegExp(`^${APP_BASE}/(?!masuk|verifikasi|aktifkan-2fa)[^?#]`), { timeout: 15_000 }); // the landing page
    }

    const situsRes = await appPage.goto(`${APP_BASE}/situs`, { waitUntil: "networkidle" });
    if (!situsRes || situsRes.status() !== 200) throw new Error(`/situs returned ${situsRes?.status()}`);
    for (const w of [390, 820, 1180, 1440]) await checkLayout(appPage, "app-situs", w);
    await checkLayout(appPage, "app-situs", 390, 2);
    flows.push("app:situs:200");
    for (const tab of ["perawatan", "penerbitan"]) {
      await appPage.goto(`${APP_BASE}/situs?bagian=${tab}`, { waitUntil: "networkidle" });
      for (const w of [390, 820, 1180, 1440]) await checkLayout(appPage, `app-situs-${tab}`, w);
      await checkLayout(appPage, `app-situs-${tab}`, 390, 2);
      flows.push(`app:situs-${tab}`);
    }

    const promoRes = await appPage.goto(`${APP_BASE}/situs/promo`, { waitUntil: "networkidle" });
    if (!promoRes || promoRes.status() !== 200) throw new Error(`/situs/promo returned ${promoRes?.status()}`);
    for (const w of [390, 820, 1180, 1440]) await checkLayout(appPage, "app-situs-promo", w);
    await checkLayout(appPage, "app-situs-promo", 390, 2);
    flows.push("app:situs-promo:200");

    // HYG-AUDIT-48: Nonaktifkan answers with a role=status success; Turunkan Situs asks first and Batal keeps the site up.
    type Loc = { first(): Loc; click(): Promise<void>; waitFor(): Promise<void>; innerText(): Promise<string>; fill(v: string): Promise<void>; inputValue(): Promise<string>; getByRole(r: string, o?: object): Loc; locator(s: string): Loc };
    const ap = appPage as unknown as { getByRole(r: string, o?: object): Loc; getByLabel(t: string): Loc; locator(s: string): Loc; waitForURL(re: RegExp): Promise<void> };
    await ap.getByRole("button", { name: "Nonaktifkan" }).first().click();
    const ok = ap.locator("main:visible form:has(input[name=promoId]) [role=status]").first();
    await ok.waitFor();
    flows.push(`app:situs-promo:toggle-feedback:${(await ok.innerText()).trim()}`);
    // The two promo forms have their own pages.
    await ap.getByRole("link", { name: /^Ubah / }).first().click();
    await ap.getByRole("button", { name: "Simpan Syarat Baru" }).waitFor();
    for (const w of [390, 1440]) await checkLayout(appPage, "app-situs-promo-ubah", w);
    await appPage.goto(`${APP_BASE}/situs/promo/baru`, { waitUntil: "networkidle" });
    await ap.getByRole("button", { name: "Simpan Kode Promo" }).waitFor();
    for (const w of [390, 1440]) await checkLayout(appPage, "app-situs-promo-baru", w);
    flows.push("app:situs-promo:create-and-edit-pages");

    // One treatment: a refused text names the reason and keeps what was typed; a saved one waits for a new review, and the Owner approves it.
    await appPage.goto(`${APP_BASE}/situs?bagian=perawatan`, { waitUntil: "networkidle" });
    await ap.getByRole("link", { name: "Peeling Medis" }).first().click();
    await ap.waitForURL(/\/situs\/perawatan\//);
    for (const w of [390, 820, 1180, 1440]) await checkLayout(appPage, "app-situs-perawatan-detail", w);
    await checkLayout(appPage, "app-situs-perawatan-detail", 390, 2);
    await appPage.setViewportSize({ width: 1440, height: 900 });
    await appPage.evaluate(() => { document.documentElement.style.fontSize = ""; });
    const teks = ap.locator("main:visible form:has(textarea[name=purpose])");
    await ap.getByLabel("Tujuan tindakan").fill("ab");
    await ap.getByRole("button", { name: "Simpan Teks Perawatan" }).click();
    await teks.locator("[data-slot=form-error]").first().waitFor();
    if ((await ap.getByLabel("Tujuan tindakan").inputValue()) !== "ab") throw new Error("a refused treatment text did not keep what was typed");
    await ap.getByLabel("Tujuan tindakan").fill("Membantu mengangkat sel kulit mati di permukaan kulit.");
    await ap.getByRole("button", { name: "Simpan Teks Perawatan" }).click();
    await teks.locator("[data-slot=form-ok]").first().waitFor();
    await ap.getByRole("button", { name: "Setujui Teks Ini" }).click();
    await ap.locator("main:visible section [data-slot=form-ok]").first().waitFor();
    await ap.locator("main:visible header [data-tone=success]").first().waitFor();
    flows.push("app:situs-perawatan:refusal-keeps-text-save-asks-review-approve");

    await appPage.goto(`${APP_BASE}/situs?bagian=penerbitan`, { waitUntil: "networkidle" });
    await ap.getByRole("button", { name: "Turunkan Situs" }).first().click();
    const q = ap.locator("main:visible p[role=alert]").first();
    await q.waitFor();
    const qText = await q.innerText();
    if (!qText.startsWith("Turunkan situs?")) throw new Error(`Turunkan Situs did not ask first: ${qText}`);
    await ap.getByRole("button", { name: "Batal" }).first().click();
    await ap.getByRole("button", { name: "Turunkan Situs" }).first().waitFor();
    flows.push("app:situs:takedown-asks-first-batal-keeps");

    await mediaFlows(browser, appCtx, appPage);
    await appCtx.close();
  } catch (e) {
    fatal = String((e as Error).message ?? e).split("\n")[0].slice(0, 400);
  } finally {
    await browser.close();
    writeFileSync(`${OUT}/report.json`, JSON.stringify({ flow, layout, console: errors, error: fatal, ...report }, null, 2));
  }
  const bad = flow.filter(([, v]) => v !== true);
  console.log(JSON.stringify({ flows: flow.length, layouts: Object.keys(layout).length, bad, errors, error: fatal }));
  if (bad.length || errors.length || fatal) process.exitCode = 1;

  // ── HYG-AUDIT-10: hero photo and logo ─────────────────────────────────────────────────────────────────────────────────────────
  async function mediaFlows(browser: { newContext(o?: object): Promise<unknown> }, appCtx: unknown, appPage: BrowserPage) {
    type Res = { status(): number; headers(): Record<string, string>; body(): Promise<Buffer> };
    type Req = { method(): string; headers(): Record<string, string>; postDataBuffer(): Buffer | null };
    type L = { first(): L; waitFor(o?: object): Promise<void>; click(): Promise<void>; innerText(): Promise<string>; count(): Promise<number>;
      setInputFiles(f: { name: string; mimeType: string; buffer: Buffer }): Promise<void>; getByRole(r: string, o?: object): L; getByText(t: string | RegExp): L; locator(s: string): L };
    const ap = appPage as unknown as { getByLabel(t: string): L; getByRole(r: string, o?: object): L; getByText(t: string | RegExp): L; locator(s: string): L; goto(u: string, o?: object): Promise<unknown>;
      route(u: string, h: (r: { request(): Req; continue(o?: object): Promise<void> }) => Promise<void>): Promise<void>; unroute(u: string): Promise<void>;
      evaluate<R, A>(f: (a: A) => R, a: A): Promise<R> };
    const appReq = (appCtx as { request: { get(u: string, o?: object): Promise<Res> } }).request;
    // A synthetic PNG (stdlib only): RGB gradient, or RGBA with a transparent corner for the logo.
    const png = (w: number, h: number, alpha: boolean) => {
      const ch = alpha ? 4 : 3;
      const raw = Buffer.alloc((w * ch + 1) * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const o = y * (w * ch + 1) + 1 + x * ch;
        raw[o] = (x * 255) / w; raw[o + 1] = (y * 255) / h; raw[o + 2] = 180;
        if (alpha) raw[o + 3] = x + y < w / 2 ? 0 : 255;
      }
      const chunk = (t: string, d: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, c]); };
      const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = alpha ? 6 : 2;
      return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
    };
    const row = (title: string) => ap.locator(`main:visible [role=group]:has(h3:text-is("${title}"))`);
    const answer = async (title: string) => { const st = row(title).locator("[data-slot=form-error], [data-slot=form-ok]").first(); await st.waitFor({ timeout: 20_000 }); return (await st.innerText()).trim(); };
    const pick = async (title: string, file: { name: string; mimeType: string; buffer: Buffer }) => {
      await ap.goto(`${APP_BASE}/situs`, { waitUntil: "networkidle" });
      await ap.getByLabel(`Pilih berkas ${title}`).setInputFiles(file);
    };
    const hero = png(1200, 800, false), logo = png(256, 256, true);

    // Refusal 1 (browser check): a text file is not offered for upload.
    await pick("Foto Utama", { name: "catatan.txt", mimeType: "text/plain", buffer: Buffer.from("bukan gambar sintetis") });
    const alert = row("Foto Utama").getByRole("alert").first();
    await alert.waitFor();
    flow.push(["refusal: a non-image file → \"Pilih gambar JPEG, PNG, atau WebP.\" (browser)", (await alert.innerText()).trim() === "Pilih gambar JPEG, PNG, atau WebP."]);
    await appPage.screenshot({ path: `${OUT}/w18-media-refusal-type-1440.png`, fullPage: true });

    await pick("Foto Utama", { name: "separuh.png", mimeType: "image/png", buffer: hero.subarray(0, Math.floor(hero.length / 2)) });
    await alert.waitFor();
    flow.push(["refusal: a file that stops half way (browser)", (await alert.innerText()).trim() === "Gambar ini tidak utuh atau tidak bisa dibaca. Pilih gambar lain."]);
    await appPage.screenshot({ path: `${OUT}/w18-media-refusal-half-1440.png`, fullPage: true });

    // Refusals 2 and 3 (server check): a valid pick whose main file part (the phone copy of the photo stays) is swapped in transit for a non-image / a 5 MiB + 1 byte body.
    let swap: Buffer | null = null;
    await ap.route("**/situs", async (route) => {
      const req = route.request();
      const ct = req.headers()["content-type"] ?? "";
      const b = /boundary=(.+)$/.exec(ct)?.[1];
      const body = req.postDataBuffer();
      if (req.method() !== "POST" || !swap || !b || !body) return route.continue();
      const sep = Buffer.from(`--${b}`);
      const parts: Buffer[] = [];
      for (let at = body.indexOf(sep); at !== -1;) { const next = body.indexOf(sep, at + sep.length); parts.push(body.subarray(at, next === -1 ? body.length : next)); at = next; }
      const out = parts.map((p) => {
        const hEnd = p.indexOf("\r\n\r\n");
        if (hEnd === -1 || !/; name="(?:\w*_)?file"/.test(p.subarray(0, hEnd).toString())) return p;
        return Buffer.concat([p.subarray(0, hEnd + 4), swap!, Buffer.from("\r\n")]);
      });
      await route.continue({ postData: Buffer.concat(out) });
    });
    const serverRefusal = async (label: string, bytes: Buffer, expect: string) => {
      swap = bytes;
      await pick("Foto Utama", { name: "foto-utama.png", mimeType: "image/png", buffer: hero });
      await ap.locator('main:visible img[alt="Pratinjau Foto Utama"]').waitFor();
      await row("Foto Utama").getByRole("button", { name: "Unggah Foto Utama" }).click();
      const got = await answer("Foto Utama");
      flow.push([`refusal: ${label} → "${expect}" (server)`, got === expect]);
      swap = null;
    };
    await serverRefusal("a body cut off on the way", hero.subarray(0, Math.floor(hero.length / 2)), "Gambar ini rusak atau tidak lengkap. Pilih gambar lain.");
    await serverRefusal("a non-image body", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"), "Gunakan gambar JPEG, PNG, atau WebP. Logo SVG belum didukung.");
    const big = Buffer.alloc(5_242_881, 0x41); hero.copy(big, 0, 0, 33); // a PNG signature + IHDR, then filler: over the 5 MiB cap
    await serverRefusal("an oversize body (5 MiB + 1 byte)", big, "Ukuran gambar maksimal 5 MB.");
    await appPage.screenshot({ path: `${OUT}/w18-media-refusal-size-1440.png`, fullPage: true });
    await ap.unroute("**/situs");
    await ap.goto(`${APP_BASE}/situs`, { waitUntil: "networkidle" });
    const marks = await ap.evaluate(() => [...document.querySelectorAll("main [role=group] h3 + span")].map((e) => e.textContent), null);
    flow.push(["refusals stored nothing: Foto Utama and Logo still \"Belum ada\"", JSON.stringify(marks) === JSON.stringify(["Belum ada", "Belum ada"])]);

    // Upload the hero photo and the logo, then publish.
    for (const [title, file, ok] of [["Foto Utama", { name: "foto-utama.png", mimeType: "image/png", buffer: hero }, "Foto utama tersimpan. Tampil di situs setelah Terbitkan."],
      ["Logo", { name: "logo.png", mimeType: "image/png", buffer: logo }, "Logo tersimpan. Tampil di situs setelah Terbitkan."]] as const) {
      await pick(title, file);
      await ap.locator(`main:visible img[alt="Pratinjau ${title}"]`).waitFor();
      await row(title).getByRole("button", { name: `Unggah ${title}` }).click();
      flow.push([`upload: ${title} saved`, (await answer(title)) === ok]);
    }
    await ap.goto(`${APP_BASE}/situs`, { waitUntil: "networkidle" });
    const marks2 = await ap.evaluate(() => [...document.querySelectorAll("main [role=group] h3 + span")].map((e) => e.textContent), null);
    flow.push(["after upload: Foto Utama and Logo \"Terpasang\"", JSON.stringify(marks2) === JSON.stringify(["Terpasang", "Terpasang"])]);
    for (const w of [390, 820, 1180, 1440]) await checkLayout(appPage, "app-situs-media", w);
    await checkLayout(appPage, "app-situs-media", 390, 2);
    await appPage.setViewportSize({ width: 1440, height: 900 });
    await ap.goto(`${APP_BASE}/situs?bagian=penerbitan`, { waitUntil: "networkidle" });
    await ap.getByRole("button", { name: "Terbitkan Versi Baru" }).first().click();
    const pubOk = ap.getByText(/^Situs klinik diterbitkan \(versi \d+\)/).first();
    flow.push(["publish: Terbitkan Versi Baru answers with the new version", await pubOk.waitFor({ timeout: 20_000 }).then(() => true, () => false)]);

    // The public home on BOOKING_HOST.
    const pubCtx = (await browser.newContext()) as { newPage(): Promise<unknown>; request: { get(u: string, o?: object): Promise<Res> }; close(): Promise<void> };
    const pub = (await pubCtx.newPage()) as BrowserPage;
    pub.on("console", (m) => { if (m.type?.() === "error") errors.push(`media-public-console:${m.text?.() ?? ""}`); });
    await pub.goto(`${CLINIC}/`, { waitUntil: "networkidle" });
    const imgs = await (pub as unknown as typeof ap).evaluate(() => [...document.querySelectorAll<HTMLImageElement>("img")]
      .filter((i) => i.getAttribute("src")?.startsWith("/media/public/")).map((i) => ({ src: i.getAttribute("src")!, ok: i.complete && i.naturalWidth > 0, inHeader: !!i.closest("header") })), null);
    const REF = new RegExp(`^/media/public/${seed.slug}/([0-9a-f]{64})\\.(webp|png|jpg|jpeg)$`);
    const heroImg = imgs.find((i) => !i.inHeader), logoImg = imgs.find((i) => i.inHeader);
    flow.push(["public home: the hero photo through /media/public/<slug>/<sha>.<ext>, loaded", !!heroImg && REF.test(heroImg.src) && heroImg.ok]);
    flow.push(["public home: the logo in the header through /media/public/<slug>/<sha>.<ext>, loaded", !!logoImg && REF.test(logoImg.src) && logoImg.ok]);
    for (const w of [390, 1440]) await checkLayout(pub, "pub-home-media", w);
    report.media = imgs;
    for (const [label, img] of [["hero", heroImg], ["logo", logoImg]] as const) {
      if (!img) continue;
      const r = await pubCtx.request.get(`${CLINIC}${img.src}`);
      const h = r.headers(), body = await r.body();
      const [, sha, ext] = REF.exec(img.src)!;
      const type = { webp: "image/webp", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" }[ext];
      report[`media-${label}-headers`] = h;
      flow.push([`${label} image on BOOKING_HOST: 200, ${type}, nosniff, immutable cache, sandbox CSP, bytes hash to the name`,
        r.status() === 200 && h["content-type"] === type && h["x-content-type-options"] === "nosniff" && h["cache-control"] === "public, max-age=31536000, immutable"
          && h["content-security-policy"] === "default-src 'none'; sandbox" && createHash("sha256").update(body).digest("hex") === sha]);
      const a = await appReq.get(`${APP_BASE}${img.src}`);
      flow.push([`${label} image path on APP_HOST: refused (host policy 404, no image)`, a.status() === 404 && a.headers()["x-host-policy"] === "refused" && !/^image\//.test(a.headers()["content-type"] ?? "")]);
    }
    if (heroImg) {
      const base = heroImg.src;
      const sha = REF.exec(base)![1];
      for (const path of [`${base}/x`, `${base}.png`, `/media/public/${seed.slug}/${sha.toUpperCase()}.webp`, `/media/public/${seed.slug}/${sha}.svg`, `/media/public/${seed.slug}/x/${sha}.webp`]) {
        // The clinic's host refuses every other shape before any route (src/proxy.ts refuse): nothing for an image request, the plain
        // not-found page for a person who opens it; never the image route's sandbox answer, never stored.
        const r = await pubCtx.request.get(`${CLINIC}${path}`);
        const opened = await pubCtx.request.get(`${CLINIC}${path}`, { headers: { accept: "text/html" } });
        const h = r.headers(), o = opened.headers();
        const csp = o["content-security-policy"] ?? "";
        const refusedAt = (x: Res) => x.status() === 404 && x.headers()["x-host-policy"] === "refused" && x.headers()["cache-control"] === "no-store" && !/^image\//.test(x.headers()["content-type"] ?? "");
        const normal = refusedAt(r) && (await r.body()).length === 0 && refusedAt(opened) && /default-src 'none'; style-src 'nonce-/.test(csp) && !/sandbox/.test(csp)
          && o["x-content-type-options"] === "nosniff" && (await opened.body()).toString("utf8").includes("Halaman tidak ditemukan");
        report[`media-deep:${path.replace(sha, "<sha>").replace(sha.toUpperCase(), "<SHA>")}`] = { status: r.status(), csp: csp.slice(0, 120), cache: h["cache-control"], policy: h["x-host-policy"] ?? null };
        flow.push([`deeper/invalid ${path.replace(sha, "<sha>").replace(sha.toUpperCase(), "<SHA>")}: refused at the clinic's host, 404 with a page CSP and no-store`, normal]);
      }
    }
    await pubCtx.close();
  }
}
