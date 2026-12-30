// HYG-AUDIT-94 browser evidence (RES2-20, -28, §3.3.4; DEC-219): Ajukan Demo on SITE_HOST and Konsol Vendor › Pengajuan Demo at
// 390/820/1180/1440 and 200 % text (a data attribute, html[data-text200]: Tailwind scans tests/, so no class-like word here).
// - Raw HTTP (Host header, no DNS): the form page on SITE_HOST with the strict nonce CSP (no Turnstile origin without a site key) and
//   no cookie; the endpoint answers POST only, same origin only, an urlencoded body only (multipart 415: no file), a declared length
//   of at most 16 KiB; a plain form post answers 303 to the thank-you state or back to the form with galat/kolom (never a field
//   value); a missing or other privacy policy version answers galat=versi (409, or a 303 back), so the version stored is the one the
//   page showed; the per-address quota (5 in 24 hours) answers 429; the form and the endpoint are refused on the app, booking and vendor
//   hosts, and any other method or a Server Action on the site. The database then holds the accepted applications only, with the
//   consent time and the policy version, and no address.
// - Browser: a refused WhatsApp number names the field, which takes focus, and keeps what was typed; a valid application lands on
//   the thank-you state; first-party requests only, no frame, no cookie.
// - Konsol Vendor: the platform owner has Pengajuan Demo in the menu and sees the empty state before any application, then the
//   list (newest first) with the state filter; the detail shows the contact, the consent time and the policy version, never the IP
//   hash; Ubah Status with a note changes the state and writes the history (and the vendor log); onboarding reads it; support has
//   no menu row and gets the permission state by URL, without any applicant data.
// - Zero horizontal overflow, named controls, target floors, no console error, no CSP violation.
// Runs on request: RUN_UI=1 SITE_BASE=... VENDOR_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/pengajuan-demo.spec.ts out-dir
// Seed: tests/ui/seeds/pengajuan-demo.seed.ts — run: pnpm ui:run tests/ui/pengajuan-demo.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { targets } from "./support/layout.ts";

type Raw = { status: number; headers: Record<string, string | string[] | undefined>; body: string };
type Locator = {
  first(): Locator; locator(s: string, o?: object): Locator; getByRole(r: string, o?: object): Locator; getByLabel(t: string | RegExp, o?: object): Locator;
  getByText(t: string | RegExp, o?: object): Locator; waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>;
  check(): Promise<void>; innerText(): Promise<string>; count(): Promise<number>; selectOption(v: string | object): Promise<unknown>;
  getAttribute(n: string): Promise<string | null>; inputValue(): Promise<string>; isVisible(): Promise<boolean>;
};
type Page = Locator & {
  goto(u: string, o?: object): Promise<{ status(): number } | null>; waitForURL(u: string | RegExp): Promise<void>;
  setViewportSize(s: { width: number; height: number }): Promise<void>; evaluate<T>(f: () => T): Promise<T>;
  waitForFunction(f: () => unknown, a?: unknown, o?: object): Promise<unknown>; waitForTimeout(ms: number): Promise<void>;
  screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>; content(): Promise<string>; url(): string;
  on(e: string, f: (m: { type(): string; text(): string; url(): string } & Error) => void): void; addInitScript(s: string): Promise<void>;
};
type Context = { newPage(): Promise<Page>; cookies(): Promise<unknown[]>; close(): Promise<void> };

const SITE_API = "/api/v1/site/ajukan-demo"; // src/lib/hosts.ts SITE_API (the spec runs as plain node, without the app's modules)
const VERSION = "2026-12-25"; // src/app/klinikmu/_site.ts SITE_PRIVACY_VERSION
const APPLICANT = {
  nama: "Ani Browser Sintetis", klinik: "Klinik Cantik Sintetis Browser", kota: "Kota Sintetis", email: "ani.browser@klinik-sintetis.test",
  sistem: "Lembar kerja", catatan: "Ingin melihat jadwal dan kasir untuk dua cabang.",
};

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

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const SITE = process.env.SITE_BASE!;
  const VENDOR = process.env.VENDOR_URL!;
  const OUT = process.argv[2];
  const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; vendor: { po: string; onb: string; sup: string } };
  const H = { site: new URL(SITE).host, app: new URL(process.env.BASE_URL!).host, booking: new URL(process.env.BOOKING_BASE!).host, vendor: new URL(VENDOR).host };
  mkdirSync(OUT, { recursive: true });
  const report: Record<string, unknown> = { layout: {}, flow: [], console: [], csp: [] };
  const flow = report.flow as [string, unknown][];
  const csp = report.csp as string[];
  const errors = report.console as string[];

  // One request to the local server (bound to localhost, scripts/ui-run.sh) with an explicit Host header: the policy per host, no DNS.
  // A body without a content-length header goes chunked (Node's default).
  const raw = (host: string, path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Raw> =>
    new Promise((resolve, reject) => {
      const req = request({ host: "localhost", port: new URL(SITE).port, path, method: init.method ?? "GET", headers: { host, ...init.headers } }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c: string) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      });
      req.on("error", reject);
      if (init.body !== undefined) req.write(init.body);
      req.end();
    });
  // A form post to the endpoint: the site's origin, urlencoded, its length; `undefined` drops a default header.
  const post = (body: string, headers: Record<string, string | undefined> = {}, host = H.site, path = SITE_API) => {
    const h: Record<string, string> = { origin: SITE, "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)) };
    for (const [k, v] of Object.entries(headers)) {
      if (v === undefined) delete h[k];
      else h[k] = v;
    }
    return raw(host, path, { method: "POST", headers: h, body });
  };
  const form = (over: Record<string, string> = {}) =>
    new URLSearchParams({ nama: "Budi Sintetis", peran: "manajer", klinik: "Klinik Tanpa JS Sintetis", kota: "Kota Sintetis", cabang: "1",
      whatsapp: "0812 3456 7001", email: "", sistem: "", catatan: "", setuju: "ya", versi: VERSION, ...over }).toString();
  const json = (r: Raw) => { try { return JSON.parse(r.body) as Record<string, unknown>; } catch { return null; } };
  const apiHeaders = (r: Raw) => r.headers["cache-control"] === "private, no-store" && r.headers["referrer-policy"] === "no-referrer"
    && r.headers["x-content-type-options"] === "nosniff" && r.headers["set-cookie"] === undefined;
  const refused = (r: Raw) => r.status === 404 && r.headers["x-host-policy"] === "refused" && r.body === "";

  // 200 % text through a data attribute (never a class-like word): the rule is a <style> carrying the page's own nonce, because the
  // vendor CSP admits no other inline style; the flow proves it applied (root font size 32 px).
  const text200 = (page: Page) =>
    page.evaluate(() => {
      const st = document.createElement("style");
      st.nonce = document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce ?? "";
      st.textContent = "html[data-text200] { font-size: 200% !important; }";
      document.head.append(st);
      document.documentElement.setAttribute("data-text200", "");
      return parseFloat(getComputedStyle(document.documentElement).fontSize) >= 32;
    });
  const watchCsp = `document.addEventListener("securitypolicyviolation", (e) => { (window.__csp ??= []).push(e.violatedDirective + " " + (e.blockedURI || "inline")); });`;
  const cspOf = async (page: Page, where: string) => {
    for (const x of await page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? [])) csp.push(`${where}: ${x}`);
  };
  async function measure(page: Page, key: string, scope?: string, shot?: string) {
    (report.layout as Record<string, unknown>)[key] = await page.evaluate(() => ({
      overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
      wide: [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest("[role=region]")).slice(0, 3)
        .map((e) => `${e.tagName}.${(e.className || "").toString().slice(0, 30)}`),
    }));
    Object.assign((report.layout as Record<string, object>)[key], await targets(page, scope));
    if (shot) await page.screenshot({ path: `${OUT}/${shot}.png`, fullPage: true });
  }
  async function layouts(page: Page, url: string, heading: string, name: string, scope?: string) {
    for (const w of [390, 820, 1180, 1440]) {
      for (const big of [false, true]) {
        await page.setViewportSize({ width: w, height: 900 });
        await page.goto(url, { waitUntil: "networkidle" });
        await page.getByRole("heading", { name: heading, exact: true }).first().waitFor();
        if (big) flow.push([`${name}-${w}: 200 % text applied`, await text200(page)]);
        const shoot = (!big && (w === 390 || w === 1440)) || (big && w === 390);
        await measure(page, `${name}-${w}${big ? "@200%" : ""}`, scope, shoot ? `${name}-${w}${big ? "-200" : ""}` : undefined);
        await cspOf(page, `${name}-${w}`);
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  // pg directly, with its own error listener (HYG-015): this plain-node runner cannot load tests/rls/harness.
  const { default: pg } = await import("pg");
  const db = new pg.Client({ connectionString: process.env.BOOKING_OTP_DB_URL });
  db.on("error", () => {});
  await db.connect();
  const browser = await chromium.launch();
  let current: Page | null = null;
  // The one deliberate refusal (a wrong WhatsApp number) answers 400, which Chrome logs; nothing else may.
  let expect400 = false;
  let lost = false; // the answer is cut off on purpose
  const siteConsole = (m: { type(): string; text(): string }) => {
    if (m.type() === "error" && !(expect400 && m.text().includes("status of 400")) && !(lost && m.text().includes("net::ERR_FAILED"))) errors.push(`site: ${m.text().slice(0, 200)}`);
  };
  const vendorConsole = (m: { type(): string; text(): string }) => {
    const t = m.text();
    if (m.type() === "error" && !t.includes("status of 401") && !t.includes("status of 403") && !t.includes("status of 404")) errors.push(`vendor: ${t.slice(0, 200)}`);
  };
  const secrets = new Map<string, string>();
  async function signIn(page: Page, email: string) {
    await page.goto(`${VENDOR}/vendor/masuk`);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Kata sandi").fill(seed.password);
    await page.getByRole("button", { name: "Masuk" }).click();
    await page.waitForURL(/\/vendor\/(aktifkan-2fa|verifikasi)$/);
    await page.getByLabel("Kata sandi").fill(seed.password);
    await page.getByRole("button", { name: "Lanjut" }).click();
    const secret = (await page.getByLabel("Kunci autentikator").innerText()).trim();
    secrets.set(email, secret);
    await page.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
    await page.getByRole("button", { name: "Aktifkan" }).click();
    await page.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click(); // step 3 of the enrolment
    await page.getByRole("button", { name: "Selesai" }).click();
    await page.waitForURL(`${VENDOR}/vendor`);
  }
  const openVendor = async (email: string) => {
    const c = (await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": "203.0.113.10" } })) as Context;
    const p = await c.newPage();
    current = p;
    p.on("console", vendorConsole);
    p.on("pageerror", (e) => errors.push(`vendor pageerror: ${e.message}`));
    await p.addInitScript(watchCsp);
    await signIn(p, email);
    const nav = p.getByRole("navigation", { name: "Konsol Pengelola" });
    await nav.getByRole("link", { name: "Klinik" }).first().waitFor();
    return { c, p, nav };
  };

  try {
    // 0. Konsol Vendor before any application: the menu row and the empty state (the platform owner stays signed in; the Ubah
    //    Status step-up of 10 minutes runs from this sign-in).
    const po = await openVendor(seed.vendor.po);
    flow.push(["platform owner: Pengajuan Demo in the menu", (await po.nav.getByRole("link", { name: "Pengajuan Demo" }).count()) === 1]);
    await po.nav.getByRole("link", { name: "Pengajuan Demo" }).click();
    await po.p.waitForURL(`${VENDOR}/vendor/pengajuan-demo`);
    await po.p.getByRole("heading", { name: "Pengajuan Demo", exact: true }).waitFor();
    flow.push(["the empty state before any application", (await po.p.locator("main:visible").innerText()).includes("Belum ada pengajuan demo.")]);
    flow.push(["the empty state opens the public form", (await po.p.getByRole("link", { name: "Lihat Formulir Ajukan Demo" }).getAttribute("href")) === `${SITE}/ajukan-demo`]);
    await po.p.setViewportSize({ width: 390, height: 900 });
    await measure(po.p, "vendor-empty-390", undefined, "vendor-empty-390");
    await po.p.setViewportSize({ width: 1440, height: 900 });

    // 1. The form page and the endpoint over raw HTTP.
    const page0 = await raw(H.site, "/ajukan-demo");
    const pageCsp = String(page0.headers["content-security-policy"] ?? "");
    const nonce = /'nonce-([^']+)'/.exec(pageCsp)?.[1] ?? "";
    flow.push(["form page served on the site host", page0.status === 200 && page0.body.includes("Ajukan demo KlinikMu") && page0.body.includes("Jangan kirim data pasien")]);
    flow.push(["form page: strict nonce CSP, no Turnstile origin without a site key, no cookie",
      nonce.length >= 24 && pageCsp.includes("form-action 'self'") && pageCsp.includes("connect-src 'self'") && pageCsp.includes("frame-ancestors 'none'")
        && !pageCsp.includes("challenges.cloudflare.com") && !pageCsp.includes("frame-src") && page0.headers["cache-control"] === "private, no-store"
        && page0.headers["referrer-policy"] === "no-referrer" && page0.headers["x-content-type-options"] === "nosniff" && page0.headers["set-cookie"] === undefined]);
    const scripts = [...page0.body.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]);
    flow.push(["form page: every script first party and nonced", scripts.length > 0 && scripts.every((a) => a.includes(`nonce="${nonce}"`) && (!/\bsrc="/.test(a) || /\bsrc="\/_next\/static\//.test(a)))]);
    // React's server renderer writes class first and action before method, so the two attributes are checked apart.
    const formTag = /<form\b[^>]*>/.exec(page0.body)?.[0] ?? "";
    flow.push(["form page: the form posts to the endpoint, no file input", /\smethod="post"/.test(formTag) && /\saction="\/api\/v1\/site\/ajukan-demo"/.test(formTag) && !/type="file"/.test(page0.body)]);
    const versionInput = /<input\b[^>]*\sname="versi"[^>]*>/.exec(page0.body)?.[0] ?? "";
    flow.push(["form page: the policy version it shows is a hidden field", /\stype="hidden"/.test(versionInput) && versionInput.includes(`value="${VERSION}"`)]);
    const thanks = await raw(H.site, "/ajukan-demo?terkirim=1");
    const thanksMain = (/<main[\s\S]*?<\/main>/.exec(thanks.body)?.[0] ?? "").replace(/<[^>]+>/g, " ");
    flow.push(["thank-you state: what happens next, no form, no time promised",
      thanks.status === 200 && thanksMain.includes("Terima kasih, pengajuan Anda sudah kami terima") && thanksMain.includes("Yang terjadi berikutnya")
        && !thanks.body.includes("<form") && !/\d+\s*(?:jam|hari|menit|minggu)|segera|secepatnya/i.test(thanksMain)]);
    const galat = await raw(H.site, "/ajukan-demo?galat=data&kolom=whatsapp");
    flow.push(["a plain post's refusal names the field on the page", galat.status === 200 && galat.body.includes("Nomor WhatsApp belum benar")]);
    const odd = await raw(H.site, "/ajukan-demo?galat=data&kolom=%3Cscript%3E");
    flow.push(["an unknown kolom is never echoed", odd.status === 200 && odd.body.includes("Periksa lagi isian formulir.") && !odd.body.includes("<script>")]);
    const versiPage = await raw(H.site, "/ajukan-demo?galat=versi");
    flow.push(["a version refusal on the page: reload and read the new policy", versiPage.status === 200 && versiPage.body.includes("Kebijakan privasi baru saja diperbarui. Muat ulang halaman ini")]);

    const noJs = await post(form(), { "x-real-ip": "198.51.100.20" });
    flow.push(["a plain form post: 303 to the thank-you state, no body", noJs.status === 303 && noJs.headers.location === "/ajukan-demo?terkirim=1" && noJs.body === "" && apiHeaders(noJs)]);
    const noJsBad = await post(form({ whatsapp: "12345" }), { "x-real-ip": "198.51.100.20" });
    flow.push(["a plain form post with a wrong number: 303 back to the form, the field only", noJsBad.status === 303 && noJsBad.headers.location === "/ajukan-demo?galat=data&kolom=whatsapp"]);
    const jsonBad = await post(form({ nama: "A" }), { accept: "application/json", "x-real-ip": "198.51.100.21" });
    flow.push(["JSON: a short name is 400 naming nama", jsonBad.status === 400 && JSON.stringify(json(jsonBad)) === JSON.stringify({ ok: false, galat: "data", kolom: "nama" }) && apiHeaders(jsonBad)]);
    const noConsent = await post(form({ setuju: "" }), { accept: "application/json", "x-real-ip": "198.51.100.21" });
    flow.push(["JSON: no consent is 400 naming setuju", noConsent.status === 400 && json(noConsent)?.kolom === "setuju"]);
    // The policy version the page showed: missing or another one is refused before anything is checked or stored.
    const unversioned = new URLSearchParams(form());
    unversioned.delete("versi");
    const noVersion = await post(unversioned.toString(), { accept: "application/json", "x-real-ip": "198.51.100.22" });
    flow.push(["JSON: no policy version is 409 versi", noVersion.status === 409 && JSON.stringify(json(noVersion)) === JSON.stringify({ ok: false, galat: "versi" }) && apiHeaders(noVersion)]);
    const oldVersion = await post(form({ versi: "2026-01-01" }), { accept: "application/json", "x-real-ip": "198.51.100.22" });
    flow.push(["JSON: another policy version is 409 versi", oldVersion.status === 409 && json(oldVersion)?.galat === "versi"]);
    const noJsVersion = await post(form({ versi: "2026-01-01" }), { "x-real-ip": "198.51.100.22" });
    flow.push(["a plain form post with another policy version: 303 back with galat=versi", noJsVersion.status === 303 && noJsVersion.headers.location === "/ajukan-demo?galat=versi"]);
    flow.push(["another origin: 403", (await post(form(), { origin: "http://evil.example" })).status === 403]);
    flow.push(["Origin null without Sec-Fetch-Site: 403", (await post(form(), { origin: "null" })).status === 403]);
    flow.push(["Sec-Fetch-Site cross-site: 403", (await post(form(), { "sec-fetch-site": "cross-site" })).status === 403]);
    flow.push(["no Origin: 403", (await post(form(), { origin: undefined })).status === 403]);
    const boundary = "----batas-sintetis";
    const multipart = `--${boundary}\r\ncontent-disposition: form-data; name="nama"\r\n\r\nAni\r\n--${boundary}\r\n`
      + `content-disposition: form-data; name="berkas"; filename="a.txt"\r\ncontent-type: text/plain\r\n\r\nisi\r\n--${boundary}--\r\n`;
    flow.push(["multipart (a file) is 415", (await post(multipart, { "content-type": `multipart/form-data; boundary=${boundary}` })).status === 415]);
    flow.push(["JSON body is 415", (await post(JSON.stringify({ nama: "Ani" }), { "content-type": "application/json" })).status === 415]);
    flow.push(["no declared length is 411", (await post(form(), { "content-length": undefined })).status === 411]);
    flow.push(["over 16 KiB is 413", (await post(`${form()}&catatan=${"x".repeat(16 * 1024)}`)).status === 413]);
    const quota: number[] = [];
    for (let i = 1; i <= 6; i++) {
      quota.push((await post(form({ klinik: `Klinik Kuota Sintetis ${i}`, whatsapp: `0812 3456 70${10 + i}` }), { accept: "application/json", "x-real-ip": "198.51.100.99" })).status);
    }
    const over = await post(form({ klinik: "Klinik Kuota Sintetis 7" }), { accept: "application/json", "x-real-ip": "198.51.100.99" });
    flow.push(["the per-address quota: 5 accepted, then 429 batas", JSON.stringify(quota) === JSON.stringify([200, 200, 200, 200, 200, 429]) && json(over)?.galat === "batas" && over.status === 429]);
    flow.push(["another address is not affected", (await post(form({ klinik: "Klinik Alamat Lain Sintetis" }), { accept: "application/json", "x-real-ip": "198.51.100.98" })).status === 200]);

    const refusals: [keyof typeof H, string, string, Record<string, string>?][] = [
      ["site", "GET", SITE_API], ["site", "HEAD", SITE_API], ["site", "PUT", SITE_API], ["site", "DELETE", SITE_API],
      ["site", "POST", SITE_API, { "next-action": "0".repeat(42) }], ["site", "POST", "/ajukan-demo"], ["site", "GET", "/ajukan-demo", { "next-action": "0".repeat(42) }],
      ["site", "GET", "/api/v1/site"], ["site", "GET", "/klinikmu/ajukan-demo"],
      ["app", "GET", "/ajukan-demo"], ["app", "POST", SITE_API], ["app", "GET", "/klinikmu/ajukan-demo"],
      ["booking", "GET", "/ajukan-demo"], ["booking", "POST", SITE_API],
      ["vendor", "GET", "/ajukan-demo"], ["vendor", "POST", SITE_API],
    ];
    for (const [h, method, path, headers] of refusals) {
      const r = method === "POST" ? await post(form(), headers ?? {}, H[h], path) : await raw(H[h], path, { method, headers });
      flow.push([`refused ${h} ${method} ${path}${headers ? " (Server Action)" : ""}`, refused(r)]);
    }

    // 2. The form in the browser: a refused number names the field and keeps the input; then a valid application.
    const sc = (await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": "198.51.100.10" } })) as Context;
    const site = await sc.newPage();
    current = site;
    const requests: string[] = [];
    site.on("console", siteConsole);
    site.on("pageerror", (e) => errors.push(`site pageerror: ${e.message}`));
    site.on("request", (r) => requests.push(r.url()));
    await site.addInitScript(watchCsp);
    await site.goto(`${SITE}/ajukan-demo`, { waitUntil: "networkidle" });
    flow.push(["site: no frame, no Turnstile without a site key", (await site.evaluate(() => document.querySelectorAll("iframe, frame, object, embed, script[src*=\"challenges.cloudflare.com\"]").length)) === 0]);
    await site.getByLabel("Nama Anda").fill(APPLICANT.nama);
    await site.getByLabel("Peran Anda di klinik").selectOption("owner");
    await site.getByLabel("Nama klinik").fill(APPLICANT.klinik);
    await site.getByLabel("Kota").fill(APPLICANT.kota);
    await site.getByLabel("Jumlah cabang").selectOption("2-3");
    await site.getByLabel("Nomor WhatsApp").fill("12345");
    await site.getByLabel("Email").fill(APPLICANT.email);
    await site.getByLabel("Sistem yang dipakai sekarang").fill(APPLICANT.sistem);
    await site.getByLabel("Catatan").fill(APPLICANT.catatan);
    await site.getByLabel("Saya setuju dihubungi tim KlinikMu tentang demo ini").check();
    expect400 = true;
    await site.getByRole("button", { name: "Kirim Pengajuan" }).click();
    await site.locator("#pengajuan-galat").waitFor();
    await site.waitForFunction(() => document.activeElement?.id === "pengajuan-whatsapp", null, { timeout: 5_000 }).catch(() => undefined);
    expect400 = false;
    const refusedField = await site.evaluate(() => {
      const a = document.activeElement as HTMLInputElement | null;
      return { id: a?.id ?? "", invalid: a?.getAttribute("aria-invalid") ?? "", by: a?.getAttribute("aria-describedby") ?? "" };
    });
    flow.push(["a wrong WhatsApp number: the message names the field", (await site.locator("#pengajuan-galat").innerText()).includes("Nomor WhatsApp belum benar")]);
    flow.push(["the refused field takes focus, is marked and points at the message",
      refusedField.id === "pengajuan-whatsapp" && refusedField.invalid === "true" && refusedField.by.split(" ").includes("pengajuan-galat")]);
    // The message stands inside the refused field's own block (label, field, message, help), so it is in view with the field that has focus.
    flow.push(["the message stands at the refused field", await site.evaluate(() => {
      const block = document.getElementById("pengajuan-whatsapp")?.parentElement;
      return !!block && block.tagName !== "FORM" && block.querySelector(":scope > #pengajuan-galat") !== null;
    })]);
    flow.push(["what was typed is kept", (await site.getByLabel("Nama klinik").inputValue()) === APPLICANT.klinik && (await site.getByLabel("Catatan").inputValue()) === APPLICANT.catatan]);
    await measure(site, "form-refused-1440", "body");
    await site.setViewportSize({ width: 390, height: 900 });
    await measure(site, "form-refused-390", "body", "form-refused-390");
    await site.setViewportSize({ width: 1440, height: 900 });
    await site.getByLabel("Nomor WhatsApp").fill("0812 3456 7890");
    // The application arrives but its answer is lost: the page says so, keeps the form, and sending again stores nothing twice (0438; "8 accepted" below).
    lost = true;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (site as any).route("**/api/v1/site/ajukan-demo", async (r: any) => { await r.fetch(); await r.abort(); }, { times: 1 });
    await site.getByRole("button", { name: "Kirim Pengajuan" }).click();
    await site.getByText("Koneksi terputus, jadi belum pasti pengajuan Anda sampai.").waitFor();
    flow.push(["a lost answer: said so, what was typed is kept", (await site.getByLabel("Nama klinik").inputValue()) === APPLICANT.klinik]);
    lost = false;
    await site.getByRole("button", { name: "Kirim Pengajuan" }).click();
    await site.waitForURL(`${SITE}/ajukan-demo?terkirim=1`);
    await site.getByRole("heading", { name: "Terima kasih, pengajuan Anda sudah kami terima", exact: true }).waitFor();
    flow.push(["a valid application lands on the thank-you state", true]);
    flow.push(["thank-you names the WhatsApp number", await site.getByText("+62 812-3456-7890").isVisible()]);
    await site.getByRole("button", { name: "Perbaiki Nomor" }).click();
    flow.push(["Perbaiki Nomor reopens the form with typed values", (await site.getByLabel("Nama klinik").inputValue()) === APPLICANT.klinik]);
    await site.getByRole("button", { name: "Nomornya Sudah Benar" }).click();
    await site.getByRole("heading", { name: "Terima kasih, pengajuan Anda sudah kami terima", exact: true }).waitFor();
    await layouts(site, `${SITE}/ajukan-demo`, "Ajukan demo KlinikMu", "form", "body");
    await layouts(site, `${SITE}/ajukan-demo?terkirim=1`, "Terima kasih, pengajuan Anda sudah kami terima", "thanks", "body");
    const foreign = requests.filter((u) => !u.startsWith(`${SITE}/`) && !u.startsWith("data:"));
    flow.push([`site: first-party requests only${foreign.length ? ` (${foreign.slice(0, 3).join(" ")})` : ""}`, foreign.length === 0]);
    flow.push(["site: no cookie", (await sc.cookies()).length === 0]);
    await sc.close();

    // 3. What the database holds: the accepted applications only (1 plain post, 5 + 1 JSON, 1 browser), consent and version, no address.
    const rows = (await db.query(`select clinic_name, contact_name, contact_role, city, branch_band, whatsapp, email, current_system, notes, privacy_version,
                                         consent_at = created_at consent_now, state, ip_hash, row_to_json(a)::text j from site_demo_applications a order by created_at`)).rows;
    const mine = rows.find((r) => r.clinic_name === APPLICANT.klinik);
    flow.push(["stored: the 8 accepted applications only", rows.length === 8]);
    flow.push(["stored: the browser application as sent, trimmed and in +62 form", mine?.contact_name === APPLICANT.nama && mine.contact_role === "owner"
      && mine.branch_band === "2-3" && mine.whatsapp === "+6281234567890" && mine.email === APPLICANT.email && mine.current_system === APPLICANT.sistem
      && mine.notes === APPLICANT.catatan && mine.state === "baru"]);
    flow.push(["stored: the consent time and the policy version with every application", rows.every((r) => r.consent_now === true && r.privacy_version === VERSION)]);
    flow.push(["stored: no address in any column (a 64-hex keyed hash only)", rows.every((r) => /^[0-9a-f]{64}$/.test(r.ip_hash) && !/198\.51\.100\.|127\.0\.0\.1/.test(r.j))]);

    // 4. The platform owner works the queue.
    await po.p.goto(`${VENDOR}/vendor/pengajuan-demo`);
    await po.p.getByRole("heading", { name: "Pengajuan Demo", exact: true }).waitFor();
    const lead = await po.p.locator("main:visible").innerText();
    flow.push(["the list counts every application", lead.includes("8 pengajuan")]);
    flow.push(["newest first", (await po.p.locator("main:visible table tbody tr").first().innerText()).includes(APPLICANT.klinik)]);
    flow.push(["the list shows no contact detail but the name", !/\+62|81234567890|812-3456/.test(lead) && !lead.includes(APPLICANT.email) && lead.includes(APPLICANT.nama)]);
    await po.p.getByRole("link", { name: /^Baru/ }).click();
    await po.p.waitForURL(/status=baru$/);
    flow.push(["filter Baru", (await po.p.locator("main:visible").innerText()).includes("8 pengajuan · Baru")
      && (await po.p.getByRole("link", { name: "Hapus Filter" }).count()) === 1]);
    await po.p.getByRole("link", { name: /^Dihubungi/ }).click();
    await po.p.waitForURL(/status=dihubungi$/);
    flow.push(["filter Dihubungi: none yet", (await po.p.locator("main:visible").innerText()).includes("Tidak ada pengajuan untuk filter ini.")]);
    // The vendor console streams under its loading boundary, so a not-found answers 200 with the not-found screen (as vendor.spec checks).
    await po.p.goto(`${VENDOR}/vendor/pengajuan-demo?status=selesai`);
    await po.p.getByRole("heading", { name: "Halaman tidak ditemukan" }).waitFor();
    flow.push(["an unknown status is not found", true]);
    await po.p.goto(`${VENDOR}/vendor/pengajuan-demo/00000000-0000-7000-8000-000000000000`);
    await po.p.getByRole("heading", { name: "Pengajuan tidak ditemukan" }).waitFor();
    flow.push(["an unknown application is not found, with the way back to the list",
      (await po.p.locator("main:visible").getByRole("link", { name: "Buka Pengajuan Demo" }).getAttribute("href")) === "/vendor/pengajuan-demo"]);
    await po.p.goto(`${VENDOR}/vendor/pengajuan-demo`);
    await po.p.getByRole("link", { name: APPLICANT.klinik }).first().click();
    await po.p.waitForURL(/\/vendor\/pengajuan-demo\/[0-9a-f-]{36}$/);
    const detailUrl = po.p.url();
    await po.p.getByRole("heading", { name: APPLICANT.klinik, exact: true }).waitFor();
    const detail = await po.p.locator("main:visible").innerText();
    flow.push(["detail: contact, clinic and consent", [APPLICANT.nama, "Owner", "+62 812-3456-7890", APPLICANT.email, APPLICANT.kota, "2–3 cabang", APPLICANT.sistem,
      APPLICANT.catatan, "25 Desember 2026", "Formulir Ajukan Demo di situs KlinikMu", "Belum ada perubahan status atau catatan."].every((v) => detail.includes(v))]);
    const wa = po.p.locator("main:visible").getByRole("link", { name: "+62 812-3456-7890" });
    flow.push(["detail: WhatsApp opens wa.me in a new tab without the referrer", (await wa.getAttribute("href")) === "https://wa.me/6281234567890"
      && (await wa.getAttribute("target")) === "_blank" && (await wa.getAttribute("rel")) === "noopener noreferrer"]);
    flow.push(["detail: email is a mailto link", (await po.p.locator("main:visible").getByRole("link", { name: APPLICANT.email }).getAttribute("href")) === `mailto:${APPLICANT.email}`]);
    flow.push(["detail: never the IP hash", !(await po.p.content()).includes(mine?.ip_hash ?? "none")]);
    // The facts come first on a phone too; what changes them stands under them.
    await po.p.setViewportSize({ width: 390, height: 900 });
    const order = await po.p.evaluate(() => ["kontak", "klinik", "persetujuan", "riwayat", "lanjut", "ubah", "hapus"].map((x) => Math.round(document.getElementById(`pengajuan-${x}`)?.getBoundingClientRect().top ?? NaN)));
    flow.push(["detail at 390: the facts stand before the forms, the deletion last", order.every((y, i) => i === 0 || y > order[i - 1]) || { ok: false, order }]);
    await po.p.setViewportSize({ width: 1440, height: 900 });
    const statusForm = po.p.locator('#pengajuan-ubah details:has(summary:has-text("Ganti Status atau Tulis Catatan"))');
    flow.push(["Ubah Status: folded until somebody opens it", !(await po.p.getByRole("button", { name: "Simpan", exact: true }).isVisible())]);
    await statusForm.locator("summary").click();
    await po.p.getByRole("button", { name: "Simpan", exact: true }).click();
    flow.push(["Ubah Status: the same state without a note is stopped before sending",
      (await po.p.locator("main:visible [role=alert]").innerText()).includes("Pilih status lain, atau tulis catatan tindak lanjut.")]);
    await po.p.getByLabel("Status", { exact: true }).selectOption("dihubungi");
    await po.p.getByLabel("Catatan", { exact: true }).fill("Sudah dihubungi lewat WhatsApp untuk jadwal demo.");
    await po.p.getByRole("button", { name: "Simpan", exact: true }).click();
    await po.p.getByText("Baru → Dihubungi").first().waitFor({ timeout: 15_000 });
    const after = await po.p.locator("main:visible").innerText();
    flow.push(["Ubah Status: the form stays open with its answer in it", (await statusForm.getAttribute("open")) !== null && (await statusForm.innerText()).includes("Status dan catatan disimpan.")
      && (await po.p.getByLabel("Catatan", { exact: true }).inputValue()) === ""]);
    flow.push(["Ubah Status: the history names the change, the person and the note",
      after.includes("Rani Pemilik Platform") && after.includes("Baru → Dihubungi · Sudah dihubungi lewat WhatsApp untuk jadwal demo.")]);
    const ev = (await db.query(`select e.from_state, e.to_state, e.note, s.display_name from site_demo_application_events e join vendor_staff s on s.id = e.staff_id`)).rows;
    const log = (await db.query(`select action, outcome, reason_code from vendor_actions where action = 'demo_application_update' order by seq desc limit 1`)).rows[0];
    flow.push(["Ubah Status: one history row and a success line in the vendor log", ev.length === 1 && ev[0].to_state === "dihubungi" && ev[0].display_name === "Rani Pemilik Platform"
      && log?.action === "demo_application_update" && log.outcome === "success" && log.reason_code === "state_dihubungi"]);
    // Tindak lanjut: the same fold; what holds now is said above it.
    const followForm = po.p.locator('#pengajuan-lanjut details:has(summary:has-text("Ubah Tanggal atau Penanggung Jawab"))');
    await followForm.locator("summary").click();
    await po.p.getByLabel("Ditangani oleh").selectOption({ label: "Rani Pemilik Platform" });
    await po.p.getByRole("button", { name: "Simpan Tindak Lanjut" }).click();
    await followForm.getByText("Tindak lanjut disimpan.").waitFor();
    await po.p.locator("#pengajuan-lanjut dd", { hasText: "Rani Pemilik Platform" }).waitFor();
    flow.push(["Tindak Lanjut: the form stays open with its answer, the person stands above it", (await followForm.getAttribute("open")) !== null]);
    await po.p.goto(`${VENDOR}/vendor/pengajuan-demo?status=dihubungi`);
    await po.p.getByRole("heading", { name: "Pengajuan Demo", exact: true }).waitFor();
    flow.push(["filter Dihubungi: the changed application", (await po.p.locator("main:visible").innerText()).includes("1 pengajuan · Dihubungi")
      && (await po.p.getByRole("link", { name: APPLICANT.klinik }).count()) >= 1]);
    await layouts(po.p, `${VENDOR}/vendor/pengajuan-demo`, "Pengajuan Demo", "vendor-list");
    await layouts(po.p, detailUrl, APPLICANT.klinik, "vendor-detail");
    // Past its keeping time (set here; nobody waits a year): the message to copy, and the jump to it, on a phone where it stands under the facts.
    const oldId = (await db.query(`update site_demo_applications set state_changed_at = now() - interval '13 months' where clinic_name = 'Klinik Alamat Lain Sintetis' returning id`)).rows[0].id as string;
    for (const big of [false, true]) {
      await po.p.setViewportSize({ width: 390, height: 900 });
      await po.p.goto(`${VENDOR}/vendor/pengajuan-demo/${oldId}`, { waitUntil: "networkidle" });
      if (big) await text200(po.p);
      await po.p.locator('main:visible a[href="#pengajuan-kabari"]').click();
      await po.p.waitForTimeout(700);
      const jump = await po.p.evaluate(() => ({ top: document.querySelector("#pengajuan-kabari h2")!.getBoundingClientRect().top, header: document.querySelector('[data-slot="shell-header"]')!.getBoundingClientRect().bottom, height: innerHeight }));
      flow.push([`the jump to the message at 390${big ? " with 200 % text" : ""}: its heading stands under the header, in view`, (jump.top >= jump.header && jump.top < jump.height) || { ok: false, jump }]);
    }
    await measure(po.p, "vendor-detail-kabari-390@200%", undefined, "vendor-detail-kabari-390-200");
    await cspOf(po.p, "vendor-detail-kabari");
    await po.p.setViewportSize({ width: 1440, height: 900 });
    await po.c.close();

    // 5. Onboarding reads it; support has no menu row and only the permission state.
    const onb = await openVendor(seed.vendor.onb);
    flow.push(["onboarding: Pengajuan Demo in the menu", (await onb.nav.getByRole("link", { name: "Pengajuan Demo" }).count()) === 1]);
    await onb.p.goto(detailUrl);
    await onb.p.getByRole("heading", { name: APPLICANT.klinik, exact: true }).waitFor();
    flow.push(["onboarding: reads the detail and its history", (await onb.p.locator("main:visible").innerText()).includes("Baru → Dihubungi")]);

    // 6. The application becomes a clinic: what the applicant wrote stands in the form, the two are linked, and it cannot be used twice.
    await onb.p.getByRole("link", { name: "Tambah Klinik dari Pengajuan Ini" }).click();
    await onb.p.getByRole("heading", { name: "Tambah Klinik", exact: true }).waitFor();
    const fromDemo = onb.p.url();
    flow.push(["Tambah Klinik from the application: name, email and first branch need no second typing", (await onb.p.getByLabel("Nama lengkap").inputValue()) === APPLICANT.nama
      && (await onb.p.getByLabel("Email").inputValue()) === APPLICANT.email && (await onb.p.getByLabel("Nama cabang").inputValue()) === `Cabang ${APPLICANT.kota}`]);
    await onb.p.getByLabel("Nama badan usaha").fill("PT Klinik Dari Pengajuan Sintetis");
    await onb.p.getByLabel("Kode cabang").fill("PST");
    await onb.p.getByRole("button", { name: "Tambah Klinik", exact: true }).click();
    await onb.p.waitForURL(/\/vendor\/tenant\/[0-9a-f-]{36}$/);
    const clinicUrl = onb.p.url();
    await onb.p.getByRole("heading", { name: "PT Klinik Dari Pengajuan Sintetis", exact: true }).waitFor();
    await onb.p.goto(detailUrl);
    flow.push(["the application leads to its clinic", clinicUrl.endsWith((await onb.p.getByRole("link", { name: "Buka Kliniknya" }).getAttribute("href")) ?? "none")]);
    await onb.p.goto(fromDemo);
    await onb.p.getByText("Pengajuan demo ini tidak bisa dipakai lagi").waitFor();
    flow.push(["a used application opens an empty form", (await onb.p.getByLabel("Nama lengkap").inputValue()) === ""]);
    await onb.c.close();
    const sup = await openVendor(seed.vendor.sup);
    flow.push(["support: no Pengajuan Demo in the menu", (await sup.p.getByRole("link", { name: "Pengajuan Demo" }).count()) === 0]);
    for (const [what, url] of [["list", `${VENDOR}/vendor/pengajuan-demo`], ["detail", detailUrl]]) {
      await sup.p.goto(url);
      const denied = await sup.p.getByText("Anda tidak memiliki akses ke Pengajuan Demo.").first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
      const html = await sup.p.content();
      flow.push([`support by URL (${what}): the permission state, no applicant data`, denied && !html.includes(APPLICANT.klinik) && !html.includes(APPLICANT.nama) && !html.includes("6281234567890")]);
    }
    await sup.c.close();
    flow.push([`no CSP violation${csp.length ? ` (${csp.slice(0, 3).join("; ")})` : ""}`, csp.length === 0]);
  } catch (e) {
    report.error = String(e).slice(0, 400);
    if (current) await (current as Page).screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
  } finally {
    await browser.close();
    await db.end();
    writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  }
}

// Last, so every module-level constant above is initialised before run() reads it.
if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}
