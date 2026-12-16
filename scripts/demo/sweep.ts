// HYG-AUDIT-104: the local demo's browser sweep (playwright-core; started by `node scripts/demo/local.ts sweep [dir]`, which serves
// the build around it). Signs in through the real screens as every demo login of the credentials file (password, then the TOTP
// code), opens every page of that login's menu (src/components/shell/nav.ts for the clinic; the rendered Konsol Vendor menu and the
// first tenant's own views for the vendor), then the clinic's public site on BOOKING_HOST and the KlinikMu site on SITE_HOST.
// Per page it records the HTTP status, console errors, failed requests and a verdict: filled, partial (data and an empty state),
// empty (only empty states) or error. Screenshots: 1440 px for each distinct page, 390 px for each landing dashboard.
// Writes <dir>/report.json and <dir>/coverage.md (synthetic data only; the directory belongs outside the repository).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROLES, type Role } from "../../src/auth/policy.ts";
import { landingFor, menuFor, sayaFor } from "../../src/components/shell/nav.ts";
import { totp } from "./totp.ts";

type Locator = { fill(v: string): Promise<void>; click(): Promise<void>; first(): Locator; waitFor(o?: object): Promise<void> };
type Response = { status(): number; url(): string };
type Page = {
  goto(u: string, o?: object): Promise<Response | null>;
  url(): string;
  waitForURL(u: (url: URL) => boolean, o?: object): Promise<void>;
  waitForTimeout(ms: number): Promise<void>;
  waitForLoadState(s: string, o?: object): Promise<void>;
  getByLabel(t: string, o?: object): Locator;
  getByRole(r: string, o?: object): Locator;
  locator(s: string): Locator;
  evaluate<T, A>(fn: (a: A) => T, a: A): Promise<T>;
  screenshot(o: object): Promise<unknown>;
  setViewportSize(s: { width: number; height: number }): Promise<void>;
  on(e: string, f: (x: never) => void): void;
};
type Context = { newPage(): Promise<Page>; close(): Promise<void> };
type Browser = { newContext(o?: object): Promise<Context>; close(): Promise<void> };
type Account = { role: string; email: string; displayName: string; password: string; totpSecret: string | null; tenant?: string };
// The label of a login in the report: its role, and for another brand's owner the brand's mail domain (owner-sekar-ayu).
const whoOf = (a: Account) => (a.tenant ? `${a.role}-${a.email.split("@")[1].split(".")[0]}` : a.role);
type Probe = { h1: string; rows: number; items: number; empties: string[]; rupiah: number; chars: number; excerpt: string; notFound: boolean };
type Visit = { surface: string; who: string; href: string; status: number; verdict: string; probe: Probe | null; console: string[]; failed: string[]; shot?: string };

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is required`);
  return v;
};
const OUT = process.argv[2] ?? env("SWEEP_OUT");
const APP = env("APP_BASE");
const VENDOR = env("VENDOR_BASE");
const BOOKING = env("BOOKING_BASE");
const SITE = env("SITE_BASE");
const ONLY = process.env.SWEEP_ROLES ? new Set(process.env.SWEEP_ROLES.split(",")) : null;
// Better Auth admits 3 requests per path per client address, then nothing until 10 s after the last admitted one; a local browser
// sends no trusted address header, so every sign-in shares one bucket: keep sign-ins (and their TOTP checks) 10 s apart.
const SIGN_IN_GAP_MS = 10_500;
const isClinic = (r: string): r is Role => (ROLES as readonly string[]).includes(r);

// Runs in the page: what <main> shows. An empty state is a status panel or line that says nothing is there yet.
function probe(): Probe | null {
  const main = document.querySelector("main");
  if (!main) return null;
  const text = (main as HTMLElement).innerText;
  const EMPTY = /^(belum ada|tidak ada|belum terpantau|belum tersedia|kosong)\b/i;
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  return {
    h1: main.querySelector("h1")?.textContent?.trim() ?? "",
    rows: main.querySelectorAll("tbody tr").length,
    items: main.querySelectorAll("li").length,
    empties: [...new Set(lines.filter((l) => EMPTY.test(l)).map((l) => l.slice(0, 120)))],
    rupiah: (text.match(/Rp\s?\d/g) ?? []).length,
    chars: text.length,
    excerpt: lines.slice(0, 14).join(" | ").slice(0, 600),
    notFound: /tidak ditemukan|halaman tidak ada|this page could not be found|application error/i.test(text),
  };
}

// A page with an empty-state line is "empty" only when little else is on it (a heading, a lead and the panel); otherwise the
// empty state is one section of a page that shows data ("partial", reviewed by its listed lines).
function verdict(status: number, p: Probe | null, errors: number): string {
  if (status === 0 || status >= 400 || !p || p.notFound || p.chars === 0) return "error";
  if (errors > 0) return "error";
  if (p.empties.length === 0) return "filled";
  return p.rows > 0 || p.rupiah > 0 || p.chars >= 600 ? "partial" : "empty";
}

async function settle(page: Page): Promise<void> {
  // A role-routed page redirects on the client after the layout streamed: let the URL settle before reading <main>.
  for (let i = 0, last = page.url(); i < 10; i++) {
    await page.waitForTimeout(150);
    if (page.url() === last) break;
    last = page.url();
  }
  await page.locator("main h1, main h2").first().waitFor({ timeout: 10_000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
}

const visits: Visit[] = [];
const shotTaken = new Set<string>();
let lastSignIn = 0;

async function open(page: Page, surface: string, who: string, base: string, href: string, errs: { console: string[]; failed: string[] }): Promise<Visit> {
  errs.console.length = 0;
  errs.failed.length = 0;
  // A navigation still in flight (the sign-in's own redirect, a client redirect) aborts a goto: settle and try once more.
  let res = await page.goto(`${base}${href}`, { waitUntil: "load" }).catch(() => null);
  if (!res) {
    await settle(page);
    errs.console.length = 0;
    errs.failed.length = 0;
    res = await page.goto(`${base}${href}`, { waitUntil: "load" }).catch(() => null);
  }
  await settle(page);
  const p = await page.evaluate(probe, undefined).catch(() => null);
  const status = res?.status() ?? 0;
  const v: Visit = { surface, who, href, status, verdict: verdict(status, p, errs.console.length), probe: p, console: [...errs.console], failed: [...errs.failed] };
  const key = `${surface}${href}`;
  if (!shotTaken.has(key) || v.verdict === "error") {
    shotTaken.add(key);
    const name = `${surface}-${who}${href.replace(/[^a-z0-9]+/gi, "_")}`.slice(0, 150);
    v.shot = `1440/${name}.jpg`;
    await page.screenshot({ path: join(OUT, v.shot), fullPage: true, type: "jpeg", quality: 70 }).catch(() => {});
  }
  visits.push(v);
  console.log(`${v.verdict.padEnd(7)} ${String(status).padEnd(4)} ${surface}/${who} ${href}${v.probe?.empties.length ? `  [${v.probe.empties.slice(0, 2).join("; ")}]` : ""}`);
  return v;
}

async function newPage(browser: Browser, extra: object = {}): Promise<{ ctx: Context; page: Page; errs: { console: string[]; failed: string[] } }> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "id-ID", timezoneId: "Asia/Jakarta", ...extra });
  const page = await ctx.newPage();
  const errs = { console: [] as string[], failed: [] as string[] };
  page.on("console", (m: { type(): string; text(): string }) => {
    if (m.type() === "error" && !/status of 40[134]\b|caret-color/.test(m.text())) errs.console.push(m.text().slice(0, 200));
  });
  page.on("pageerror", (e: Error) => errs.console.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.on("response", (r: Response) => {
    if (r.status() >= 500) errs.failed.push(`${r.status()} ${r.url().slice(0, 160)}`);
  });
  // A request that never got an answer; an aborted one (a prefetch or navigation the next click cancels) is normal.
  page.on("requestfailed", (r: { url(): string; failure(): { errorText: string } | null }) => {
    const why = r.failure()?.errorText ?? "failed";
    if (!/ERR_ABORTED/.test(why)) errs.failed.push(`${why} ${r.url().slice(0, 160)}`);
  });
  return { ctx, page, errs };
}

// The sign-in and Verifikasi forms submit through their React handlers only (no method attribute): submitted before hydration
// they fall back to a native GET that puts the values in the URL and goes nowhere. Wait for the page to settle first, and stop at
// once if a value ever reaches a URL.
async function hydrated(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(600);
}
// An error's text without query strings: a form submitted natively would carry its values there (never into the report).
const safe = (e: unknown) => String((e as Error)?.message ?? e).replace(/\?[^\s"'<>]*/g, "?…").slice(0, 300);
function noValuesInUrl(page: Page, a: Account): void {
  const q = new URL(page.url()).searchParams;
  if (["email", "password", "code"].some((k) => q.has(k))) throw new Error(`${a.email}: a form was submitted natively (values in the URL)`);
}

async function signIn(page: Page, base: string, path: string, a: Account): Promise<void> {
  const wait = lastSignIn + SIGN_IN_GAP_MS - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
  lastSignIn = Date.now();
  await page.goto(`${base}${path}`);
  await hydrated(page);
  await page.getByLabel("Email").fill(a.email);
  await page.getByLabel("Kata sandi", { exact: true }).fill(a.password);
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await page.waitForURL((u) => !u.pathname.endsWith("/masuk") || u.searchParams.has("password"), { timeout: 30_000 });
  noValuesInUrl(page, a);
  if (page.url().includes("/verifikasi")) {
    if (!a.totpSecret) throw new Error(`${a.email} was asked for a code but has no TOTP secret`);
    await hydrated(page);
    // A code that is about to roll over may expire in flight: wait for the next step when under 3 s remain.
    if (Date.now() % 30_000 > 27_000) await page.waitForTimeout(30_000 - (Date.now() % 30_000) + 200);
    await page.getByLabel("Kode 6 digit").fill(totp(a.totpSecret));
    await page.getByRole("button", { name: "Verifikasi", exact: true }).click();
    await page.waitForURL((u) => !u.pathname.endsWith("/verifikasi") || u.searchParams.has("code"), { timeout: 30_000 });
    noValuesInUrl(page, a);
  }
  await settle(page);
  if (/\/(masuk|verifikasi|aktifkan-2fa)$/.test(new URL(page.url()).pathname)) throw new Error(`${a.email}: sign-in stopped at ${page.url()}`);
}

async function clinic(browser: Browser, a: Account & { role: Role }): Promise<void> {
  const { ctx, page, errs } = await newPage(browser);
  try {
    await signIn(page, APP, "/masuk", a);
    const pages = [...menuFor(a.role).flatMap((g) => g.pages), ...sayaFor(a.role)];
    const seen = new Set<string>();
    for (const p of pages) {
      if (seen.has(p.href)) continue;
      seen.add(p.href);
      await open(page, "app", whoOf(a), APP, p.href, errs);
      // A record page the menu does not list: Profil Pasien (360°) of the first patient a page links to (Daftar Pasien itself
      // lists nobody until a search), once.
      if (!shotTaken.has("app/pasien/[id]")) {
        const first = await page.evaluate(
          () => [...document.querySelectorAll('main a[href^="/pasien/"]')].map((x) => x.getAttribute("href") ?? "").find((h) => /^\/pasien\/[0-9a-f-]{36}$/.test(h)) ?? null,
          undefined,
        );
        if (first) {
          shotTaken.add("app/pasien/[id]");
          await open(page, "app", whoOf(a), APP, first, errs);
        }
      }
    }
    // The landing dashboard on a phone.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${APP}${landingFor(a.role).href}`, { waitUntil: "load" });
    await settle(page);
    await page.screenshot({ path: join(OUT, `390/app-${whoOf(a)}-landing.jpg`), fullPage: true, type: "jpeg", quality: 70 }).catch(() => {});
  } catch (e) {
    visits.push({ surface: "app", who: whoOf(a), href: "(sign-in)", status: 0, verdict: "error", probe: null, console: [safe(e)], failed: [] });
    console.log(`error   sign-in app/${whoOf(a)}: ${safe(e)}`);
  } finally {
    await ctx.close();
  }
}

async function vendor(browser: Browser, a: Account): Promise<void> {
  const { ctx, page, errs } = await newPage(browser);
  try {
    await signIn(page, VENDOR, "/vendor/masuk", a);
    await settle(page);
    const links = await page.evaluate(
      () => [...document.querySelectorAll('nav[aria-label="Konsol Vendor"] a[href]')].map((x) => x.getAttribute("href") ?? ""),
      undefined,
    );
    const hrefs = [...new Set([...links.filter((h) => h.startsWith("/vendor/")), "/vendor/keamanan"])];
    for (const h of hrefs) await open(page, "vendor", a.role, VENDOR, h, errs);
    // Each tenant's own views (19 §3 Tenant ▸ Ringkasan · Cabang · Onboarding · Integrasi · Tagihan · Sesi · Audit).
    await page.goto(`${VENDOR}/vendor/tenant`, { waitUntil: "load" });
    await settle(page);
    const details = await page.evaluate(
      () => [
        ...new Set(
          [...document.querySelectorAll('main a[href^="/vendor/tenant/"]')]
            .map((x) => x.getAttribute("href") ?? "")
            .filter((h) => /^\/vendor\/tenant\/[0-9a-f-]{36}$/.test(h)),
        ),
      ],
      undefined,
    );
    // Every tenant's views for the Platform Owner (super admin); the first two for the other vendor logins.
    for (const detail of details.slice(0, a.role === "platform_owner" ? details.length : 2)) {
      await open(page, "vendor", a.role, VENDOR, detail, errs);
      const id = detail.split("/")[3];
      const views = await page.evaluate(
        (tid: string) =>
          [...document.querySelectorAll("main a[href]")]
            .map((x) => x.getAttribute("href") ?? "")
            .filter((h) => h.startsWith("/vendor/") && (h.includes(`/${tid}`) || h.includes(`tenant=${tid}`))),
        id,
      );
      for (const h of [...new Set(views)].filter((h) => h !== detail)) await open(page, "vendor", a.role, VENDOR, h, errs);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${VENDOR}/vendor/tenant`, { waitUntil: "load" });
    await settle(page);
    await page.screenshot({ path: join(OUT, `390/vendor-${a.role}-tenant.jpg`), fullPage: true, type: "jpeg", quality: 70 }).catch(() => {});
  } catch (e) {
    visits.push({ surface: "vendor", who: a.role, href: "(sign-in)", status: 0, verdict: "error", probe: null, console: [safe(e)], failed: [] });
    console.log(`error   sign-in vendor/${a.role}: ${safe(e)}`);
  } finally {
    await ctx.close();
  }
}

async function publicSites(browser: Browser, slug: string | null): Promise<void> {
  const { ctx, page, errs } = await newPage(browser);
  try {
    for (const h of ["/", "/keamanan", "/kebijakan-privasi", "/ajukan-demo"]) await open(page, "site", "anon", SITE, h, errs);
    if (!slug) {
      visits.push({ surface: "booking", who: "anon", href: "(no published site slug)", status: 0, verdict: "empty", probe: null, console: [], failed: [] });
      return;
    }
    for (const sub of ["", "/perawatan", "/cabang", "/dokter"]) {
      await open(page, "booking", "anon", BOOKING, `/${slug}${sub}`, errs);
      if (!sub) continue;
      const first = await page.evaluate(
        (prefix: string) => [...document.querySelectorAll(`a[href^="${prefix}/"]`)].map((x) => x.getAttribute("href") ?? "")[0] ?? null,
        `/${slug}${sub}`,
      );
      if (first) await open(page, "booking", "anon", BOOKING, first, errs);
    }
    for (const sub of ["/booking", "/kebijakan-privasi", "/syarat-ketentuan", "/kebijakan-pembatalan"]) await open(page, "booking", "anon", BOOKING, `/${slug}${sub}`, errs);
    await page.setViewportSize({ width: 390, height: 844 });
    for (const [base, href, name] of [[BOOKING, `/${slug}`, "booking-home"], [SITE, "/", "site-home"]] as const) {
      await page.goto(`${base}${href}`, { waitUntil: "load" });
      await settle(page);
      await page.screenshot({ path: join(OUT, `390/${name}.jpg`), fullPage: true, type: "jpeg", quality: 70 }).catch(() => {});
    }
  } finally {
    await ctx.close();
  }
}

function coverage(): string {
  const byPage = new Map<string, Visit[]>();
  for (const v of visits) byPage.set(`${v.surface} ${v.href}`, [...(byPage.get(`${v.surface} ${v.href}`) ?? []), v]);
  const lines = ["| Page | Verdict | Logins | Empty states / errors |", "|---|---|---|---|"];
  for (const [key, vs] of byPage) {
    const verdicts = [...new Set(vs.map((v) => v.verdict))];
    const notes = [...new Set(vs.flatMap((v) => [...(v.probe?.empties ?? []), ...v.console, ...v.failed]))].slice(0, 3).join("; ");
    const who = vs.map((v) => (verdicts.length > 1 ? `${v.who}:${v.verdict}` : v.who)).join(", ");
    lines.push(`| ${key} | ${verdicts.join("/")} | ${who} | ${notes.replaceAll("|", "/")} |`);
  }
  const roles = [...new Set(visits.map((v) => `${v.surface}/${v.who}`))];
  const sum = ["| Login | Pages | Filled | Partial | Empty | Error |", "|---|---|---|---|---|---|"];
  for (const r of roles) {
    const vs = visits.filter((v) => `${v.surface}/${v.who}` === r);
    const n = (x: string) => vs.filter((v) => v.verdict === x).length;
    sum.push(`| ${r} | ${vs.length} | ${n("filled")} | ${n("partial")} | ${n("empty")} | ${n("error")} |`);
  }
  return `# Local demo sweep\n\n${new Date().toISOString()}\n\n${sum.join("\n")}\n\n${lines.join("\n")}\n`;
}

async function main(): Promise<void> {
  const creds = JSON.parse(readFileSync(env("DEMO_CREDENTIALS_FILE"), "utf8")) as { accounts: Account[] };
  const summaryFile = process.env.DEMO_SUMMARY_FILE;
  const slug = summaryFile && existsSync(summaryFile) ? ((JSON.parse(readFileSync(summaryFile, "utf8")) as { publicSiteSlug?: string }).publicSiteSlug ?? null) : null;
  for (const d of ["1440", "390"]) mkdirSync(join(OUT, d), { recursive: true });
  const { chromium } = (await import(process.env.PLAYWRIGHT_CORE ? `${process.env.PLAYWRIGHT_CORE}/index.mjs` : "playwright-core")) as {
    chromium: { launch(): Promise<Browser> };
  };
  const wanted = creds.accounts.filter((a) => !ONLY || ONLY.has(a.role));
  // fo_cashier first: its fixed 120 s idle lock (IAM-7) must never run out while the other logins are swept.
  const clinicAccounts = wanted.filter((a): a is Account & { role: Role } => isClinic(a.role)).sort((x, y) => Number(y.role === "fo_cashier") - Number(x.role === "fo_cashier"));
  const vendorAccounts = wanted.filter((a) => !isClinic(a.role));
  const browser = await chromium.launch();
  try {
    for (const a of clinicAccounts) await clinic(browser, a);
    for (const a of vendorAccounts) await vendor(browser, a);
    if (!ONLY || ONLY.has("public")) await publicSites(browser, slug);
  } finally {
    await browser.close();
  }
  writeFileSync(join(OUT, "report.json"), JSON.stringify({ at: new Date().toISOString(), slug, visits }, null, 2));
  writeFileSync(join(OUT, "coverage.md"), coverage());
  const n = (x: string) => visits.filter((v) => v.verdict === x).length;
  console.log(`sweep: ${visits.length} pages: ${n("filled")} filled, ${n("partial")} partial, ${n("empty")} empty, ${n("error")} error; ${OUT}/coverage.md`);
  // A check, not only a report: any error visit, console error, or failed or 5xx request fails the run.
  const bad = visits.filter((v) => v.verdict === "error" || v.console.length > 0 || v.failed.length > 0);
  if (bad.length > 0) {
    console.error(`sweep: FAIL: ${bad.length} visit(s) with an error, a console error or a failed request (report.json)`);
    process.exitCode = 1;
  }
}

await main();
