// HYG-AUDIT-93 browser evidence (DEC-219, RES2 §3.3): KlinikMu's own site on SITE_HOST at 390/820/1180/1440 + 200 % text.
// - Host policy over raw HTTP (Host header, no DNS): every page of SITE_PAGES, /robots.txt and /sitemap.xml are served
//   on SITE_HOST with a nonce CSP, private no-store, no-referrer, nosniff and HSTS; the internal /klinikmu route, staff, vendor
//   and booking paths, writes and Server Actions are refused there (404, x-host-policy: refused); /klinikmu is refused on the
//   app, booking and vendor hosts, and the booking host's /keamanan is never the KlinikMu page.
// - SEO: title (55–70) and description (120–155) per page, canonical and og:url on SITE_HOST, noindex and robots Disallow
//   outside production (DEPLOY_ENV=local here), the sitemap lists every page, every link leads to a page of the site, the app's sign-in or teman.asia, JSON-LD per page
//   (Organization + WebSite on Beranda, and no address of TEMAN as if it were the contracting party).
// - Claim gates: no hosting-location, Permenkes or PSE claim, no WhatsApp on Beranda or Keamanan, no testimonial, client count
//   or price, no store word; no third-party script, no frame, no cookie.
// - Vendor identity: with 0017's placeholder profile the footer and JSON-LD carry no legal name or contact; after the spec fills
//   Profil Vendor in this throwaway database (BOOKING_OTP_DB_URL), they do, and the PSE number and NPWP never show.
// - The six rooms of the clinic drawing lead to the six areas; on a phone the header's Menu lists the pages the header has no room for.
// - Zero horizontal overflow, named controls, target floors on header, main and footer (scope body), no console or page error.
// Seed: tests/ui/seeds/site.seed.ts — run: pnpm ui:run tests/ui/site.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { mkdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { targetBad, targets } from "./support/layout.ts";

type Raw = { status: number; headers: Record<string, string | string[] | undefined>; body: string };

// One request to the local server (bound to localhost, scripts/ui-run.sh) with an explicit Host header: the policy per host, no DNS.
function raw(base: string, host: string, path: string, init: { method?: string; headers?: Record<string, string> } = {}): Promise<Raw> {
  const port = new URL(base).port;
  return new Promise((resolve, reject) => {
    const req = request({ host: "localhost", port, path, method: init.method ?? "GET", headers: { host, ...init.headers } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

type Meta = {
  title: string;
  description: string;
  canonical: string;
  ogUrl: string;
  ogLocale: string;
  ogSite: string;
  ogImage: string;
  twitterImage: string;
  robots: string;
  referrer: string;
  lang: string;
  h1: string[];
  text: string;
  footer: string;
  ld: string[];
  scripts: string[];
  frames: number;
  links: { name: string; href: string }[];
  anchors: string[]; // "#id" of every element a link on this page may jump to
  closed: string; // the text of choices that are not open (_parts.tsx Pick): `text` leaves it out, and no claim may hide there
};

type Locator = { count(): Promise<number>; nth(i: number): Locator; locator(selector: string): Locator; focus(): Promise<unknown>; evaluate<T>(fn: (el: Element) => T): Promise<T> };
type Page = {
  goto(url: string, opts?: Record<string, unknown>): Promise<{ status(): number } | null>;
  evaluate<T>(fn: () => T): Promise<T>;
  setViewportSize(size: { width: number; height: number }): Promise<unknown>;
  addStyleTag(opts: { content: string }): Promise<unknown>;
  screenshot(opts: { path: string; fullPage: boolean }): Promise<unknown>;
  keyboard: { press(key: string): Promise<unknown> };
  click(selector: string): Promise<unknown>;
  locator(selector: string): Locator;
  emulateMedia(opts: { media: "print" | null }): Promise<unknown>;
  getByText(text: string): { count(): Promise<number> };
  on(e: string, cb: (m: { type(): string; text(): string } & Error) => void): void;
};

// The order of SITE_PAGES (src/lib/hosts.ts), which is the order of the sitemap. Where WhatsApp is named, WAITS says it is not active yet.
const PAGES: readonly { path: string; key: string; h1: string; noWhatsApp: boolean }[] = [
  { path: "/", key: "beranda", h1: "Satu sistem untuk setiap ruang di klinik kecantikan Anda", noWhatsApp: true },
  { path: "/fitur", key: "fitur", h1: "Mulai dari bagian yang paling merepotkan", noWhatsApp: false },
  { path: "/fitur/jadwal-booking", key: "jadwal", h1: "Jadwal terisi, tanpa janji yang bertabrakan", noWhatsApp: false },
  { path: "/fitur/rekam-medis", key: "rekam", h1: "Dokter tahu riwayat pasien sebelum mulai bertanya", noWhatsApp: true },
  { path: "/fitur/kasir-paket", key: "kasir", h1: "Sisa sesi jelas, uang paket tidak tercampur", noWhatsApp: true },
  { path: "/fitur/stok-apotek", key: "stok", h1: "Tahu bahan mana yang habis, dan siapa yang memakainya", noWhatsApp: true },
  { path: "/fitur/komisi-keuangan", key: "komisi", h1: "Setiap angka komisi bisa ditelusuri", noWhatsApp: true },
  { path: "/fitur/pesan-pasien", key: "pesan", h1: "Tim tahu siapa yang perlu dihubungi hari ini", noWhatsApp: false },
  { path: "/untuk-siapa", key: "siapa", h1: "Setiap peran punya halaman awalnya sendiri", noWhatsApp: true },
  { path: "/situs-klinik", key: "situs", h1: "Situs klinik dari data yang sudah Anda isi", noWhatsApp: false },
  { path: "/keamanan", key: "keamanan", h1: "Anda tahu siapa yang membuka data pasien", noWhatsApp: true },
  { path: "/biaya", key: "biaya", h1: "Biaya tertulis lengkap sebelum Anda setuju", noWhatsApp: true },
  { path: "/cara-mulai", key: "mulai", h1: "Data lama diuji dulu, baru dipindahkan", noWhatsApp: true },
  { path: "/tentang", key: "tentang", h1: "Dibuat khusus untuk klinik kecantikan", noWhatsApp: true },
  { path: "/tanya-jawab", key: "tanya", h1: "Pertanyaan sebelum memilih sistem klinik", noWhatsApp: false },
  { path: "/kontak", key: "kontak", h1: "Hubungi KlinikMu", noWhatsApp: true },
  { path: "/kebijakan-privasi", key: "privasi", h1: "Kebijakan Privasi Pengajuan Demo", noWhatsApp: false },
  { path: "/ajukan-demo", key: "ajukan", h1: "Ajukan demo KlinikMu", noWhatsApp: false },
];
// Pages that speak of what waits for an outside account say so in the same breath.
const WAITS: Record<string, RegExp> = {
  fitur: /WhatsApp otomatis[^.]*menunggu akun WhatsApp resmi/,
  jadwal: /Booking online baru bisa dibuka setelah akun WhatsApp resmi KlinikMu terhubung/,
  rekam: /belum mengirim data ke SATUSEHAT\. Sambungannya belum selesai dibuat/,
  kasir: /belum bisa membayar online\. Sambungan ke penyedia pembayaran belum selesai dibuat/,
  pesan: /WhatsApp belum bisa dikirim dari KlinikMu/,
  situs: /belum bisa dibuka sebelum akun WhatsApp resmi KlinikMu terhubung/,
  tanya: /Belum\. Sambungan ke SATUSEHAT belum selesai dibuat/,
};
const JSON_LD: Record<string, string[]> = { beranda: ["Organization", "WebSite", "SoftwareApplication"], tentang: ["BreadcrumbList", "AboutPage", "Organization"], tanya: ["BreadcrumbList", "FAQPage"], kontak: ["BreadcrumbList", "ContactPage"], privasi: [], ajukan: [] };

// Claims gated out by DEC-219 (RES2 claim table), amounts in Rp and the store words AGENTS.md bans, on every page. "Pembelian" is the app's name of a role.
const BANNED = /server di indonesia|disimpan di indonesia|data center indonesia|permenkes|\bpse\b|terdaftar di kominfo|testimoni|dipercaya oleh|klien kami|\d+\s*\+?\s*klinik (?:telah|sudah|menggunakan)|\brp\s?\d|keranjang|checkout|pesanan|pembeli(?!an)|pengiriman|cadangan|backup|iso ?27001|sertifika|uptime|99[,.]9|jakarta|lokasi data|pusat data/i;

const IDENTITY = {
  legal: "PT KlinikMu Sintetis Teknologi",
  nib: "9120000000001",
  pse: "PSE-SINTETIS-0001",
  email: "dukungan@klinikmu-sintetis.test",
  phone: "+62 21 5550 0101",
};

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const SITE = process.env.SITE_BASE!;
  const APP = process.env.BASE_URL!;
  const OUT = process.argv[2];
  const host = { site: new URL(SITE).host, app: new URL(APP).host, booking: new URL(process.env.BOOKING_BASE!).host, vendor: new URL(process.env.VENDOR_URL!).host };
  mkdirSync(OUT, { recursive: true });
  const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
  const flow = report.flow as [string, unknown][];
  const consoleErrors = report.console as string[];

  // 1. Host policy over raw HTTP.
  for (const p of PAGES) {
    const r = await raw(SITE, host.site, p.path);
    const csp = String(r.headers["content-security-policy"] ?? "");
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1] ?? "";
    flow.push([`${p.key}_served_on_site_host`, r.status === 200 && r.body.replace(/<[^>]+>/g, "").includes(p.h1)]);
    flow.push([
      `${p.key}_site_headers`,
      nonce.length >= 24 &&
        csp.includes("frame-ancestors 'none'") &&
        csp.includes("form-action 'self'") &&
        r.headers["cache-control"] === "private, no-store" &&
        r.headers["referrer-policy"] === "no-referrer" &&
        r.headers["x-content-type-options"] === "nosniff" &&
        r.headers["strict-transport-security"] === "max-age=31536000" &&
        r.headers["set-cookie"] === undefined,
    ]);
    // Every executable script is Next's own, same origin and nonced; JSON-LD is a data block.
    const scripts = [...r.body.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]).filter((a) => !a.includes('type="application/ld+json"'));
    flow.push([`${p.key}_scripts_nonced_first_party`, scripts.length > 0 && scripts.every((a) => a.includes(`nonce="${nonce}"`) && (!/\bsrc="/.test(a) || /\bsrc="\/_next\/static\//.test(a)))]);
  }
  const head = await raw(SITE, host.site, "/keamanan", { method: "HEAD" });
  flow.push(["head_served_on_site_host", head.status === 200]);

  const refusals: [keyof typeof host, string, string, Record<string, string>?][] = [
    ["site", "GET", "/klinikmu"],
    ["site", "GET", "/klinikmu/keamanan"],
    ["site", "GET", "/Keamanan"],
    ["site", "GET", "/klinikmu/fitur/rekam-medis"],
    ["site", "GET", "/fitur/tidak-ada"],
    ["app", "GET", "/klinikmu/fitur/rekam-medis"],
    ["site", "GET", "/masuk"],
    ["site", "GET", "/saya"],
    ["site", "GET", "/vendor"],
    ["site", "GET", "/api/auth/get-session"],
    ["site", "GET", "/api/v1/public/otp"],
    ["site", "POST", "/"],
    ["site", "POST", "/keamanan"],
    ["site", "GET", "/", { "next-action": "0".repeat(42) }],
    ["app", "GET", "/klinikmu"],
    ["app", "GET", "/klinikmu/keamanan"],
    ["app", "GET", "/keamanan"],
    ["app", "GET", "/kebijakan-privasi"],
    ["booking", "GET", "/klinikmu"],
    ["booking", "GET", "/klinikmu/kebijakan-privasi"],
    ["vendor", "GET", "/klinikmu"],
    ["vendor", "GET", "/keamanan"],
  ];
  for (const [h, method, path, headers] of refusals) {
    const r = await raw(SITE, host[h], path, { method, headers });
    flow.push([`refused_${h}_${method}_${path}${headers ? "_next_action" : ""}`, r.status === 404 && r.headers["x-host-policy"] === "refused" && r.body === ""]);
  }
  // The booking host's /keamanan is a tenant-slug shape (no such tenant here): never the KlinikMu page.
  const bookingKeamanan = await raw(SITE, host.booking, "/keamanan");
  flow.push(["booking_keamanan_is_not_the_site", !bookingKeamanan.body.includes("Anda tahu siapa yang membuka data pasien")]);

  const robots = await raw(SITE, host.site, "/robots.txt");
  flow.push(["robots_disallow_outside_production", robots.status === 200 && robots.body === "User-agent: *\nDisallow: /\n" && String(robots.headers["content-type"]).startsWith("text/plain")]);
  const sitemap = await raw(SITE, host.site, "/sitemap.xml");
  const locs = [...sitemap.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  flow.push(["sitemap_dates_only_the_privacy_policy", (sitemap.body.match(/<lastmod>/g) ?? []).length === 1 && sitemap.body.includes("/kebijakan-privasi</loc><lastmod>2026-12-25</lastmod>")]);
  flow.push(["sitemap_lists_every_page", sitemap.status === 200 && JSON.stringify(locs) === JSON.stringify(PAGES.map((p) => `${SITE}${p.path}`))]);
  const appSitemap = await raw(SITE, host.app, "/sitemap.xml");
  flow.push(["app_host_has_no_site_sitemap", appSitemap.status === 404 && appSitemap.body.includes("<urlset") === false]);
  if (appSitemap.status !== 404) flow.push(["app_host_sitemap_status (detail)", appSitemap.status]);

  // 2. Pages in the browser.
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext();
    const page = (await ctx.newPage()) as unknown as Page;
    page.on("console", (m) => {
      if (m.type() === "error") consoleErrors.push(m.text());
    });
    page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));

    const read = () =>
      page.evaluate<Meta>(() => {
        const attr = (sel: string, a: string) => document.querySelector(sel)?.getAttribute(a) ?? "";
        return {
          title: document.title,
          description: attr('meta[name="description"]', "content"),
          canonical: attr('link[rel="canonical"]', "href"),
          ogUrl: attr('meta[property="og:url"]', "content"),
          ogLocale: attr('meta[property="og:locale"]', "content"),
          ogSite: attr('meta[property="og:site_name"]', "content"),
          ogImage: attr('meta[property="og:image"]', "content"),
          twitterImage: attr('meta[name="twitter:image"]', "content"),
          robots: attr('meta[name="robots"]', "content"),
          referrer: attr('meta[name="referrer"]', "content"),
          lang: document.documentElement.lang,
          h1: [...document.querySelectorAll("h1")].map((h) => (h.textContent ?? "").trim()),
          text: document.body.innerText,
          footer: document.querySelector("footer")?.innerText ?? "",
          ld: [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent ?? ""),
          scripts: [...document.querySelectorAll<HTMLScriptElement>("script[src]")].map((s) => s.src),
          frames: document.querySelectorAll("iframe, frame, object, embed").length,
          links: [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].map((a) => ({ name: (a.textContent ?? "").trim(), href: a.getAttribute("href") ?? "" })),
          anchors: [...document.querySelectorAll("main [id]")].map((e) => `#${e.id}`),
          closed: [...document.querySelectorAll(".km-view")].filter((v) => !v.checkVisibility()).map((v) => v.textContent).join("\n"),
        };
      });

    // Words whose letters stand under each other: no sideways overflow shows a column that has become too narrow
    // for its text. A break at a soft hyphen is a proper one (the hyphen drawn there belongs to the next word's first letter, so that letter is left out).
    const cutWords = () =>
      page.evaluate<string[]>(() => {
        const cut = new Set<string>();
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
          const el = n.parentElement;
          if (!el || !el.checkVisibility() || el.closest("script, style, option, .sr-only")) continue;
          for (const m of n.data.matchAll(/[\p{L}\d.]+/gu)) {
            const range = document.createRange();
            range.setStart(n, m.index + (n.data[m.index - 1] === "\u00ad" ? 1 : 0));
            range.setEnd(n, m.index + m[0].length);
            if (new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1) cut.add(m[0]);
          }
        }
        return [...cut];
      });

    async function measure(key: string, shot?: string) {
      (report.layout as Record<string, unknown>)[key] = await page.evaluate(() => ({
        overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
      }));
      Object.assign((report.layout as Record<string, object>)[key], await targets(page, "body"));
      if (shot) await page.screenshot({ path: `${OUT}/${shot}`, fullPage: true });
    }

    const shares = new Set<string>();
    for (const p of PAGES) {
      await page.setViewportSize({ width: 1440, height: 900 });
      const res = await page.goto(`${SITE}${p.path}`, { waitUntil: "networkidle" });
      const m = await read();
      const titleLen = [...m.title].length;
      const descLen = [...m.description].length;
      flow.push([`${p.key}_status_200`, res?.status() === 200]);
      flow.push([`${p.key}_one_h1`, m.h1.length === 1 && m.h1[0] === p.h1]);
      flow.push([`${p.key}_title_len`, titleLen]);
      flow.push([`${p.key}_title_ok`, titleLen >= 55 && titleLen <= 70 && m.title.endsWith(" - KlinikMu")]);
      flow.push([`${p.key}_description_len`, descLen]);
      flow.push([`${p.key}_description_ok`, descLen >= 120 && descLen <= 155 && m.description.endsWith(".")]);
      const canon = m.canonical ? new URL(m.canonical) : undefined;
      flow.push([`${p.key}_canonical_on_site_host`, canon?.origin === SITE && canon.pathname === p.path]);
      flow.push([`${p.key}_og`, m.ogUrl !== "" && new URL(m.ogUrl).origin === SITE && m.ogLocale === "id_ID" && m.ogSite === "KlinikMu"]);
      // The share picture is fetched as a preview robot does: from SITE_HOST, without a page around it.
      const share = m.ogImage.startsWith(`${SITE}/_next/static/`) ? await raw(SITE, host.site, m.ogImage.slice(SITE.length)) : undefined;
      flow.push([`${p.key}_share_picture_on_site_host`, share?.status === 200 && share.headers["content-type"] === "image/png" && m.twitterImage === m.ogImage]);
      shares.add(m.ogImage);
      flow.push([`${p.key}_noindex_outside_production`, /noindex/.test(m.robots) && /nofollow/.test(m.robots)]);
      flow.push([`${p.key}_no_referrer_lang_id`, m.referrer === "no-referrer" && m.lang === "id"]);
      const all = `${m.text}\n${m.closed}`;
      const banned = BANNED.exec(all)?.[0];
      flow.push([`${p.key}_no_gated_claim${banned ? `:${banned}` : ""}`, banned === undefined]);
      // The pages are for clinic staff: no system vocabulary (the privacy policy keeps its versioned text).
      if (p.key !== "privasi") flow.push([`${p.key}_plain_words`, !/endpoint|row-level|checksum|dirantai|konsol vendor|basis data/i.test(all)]);
      if (p.noWhatsApp) flow.push([`${p.key}_no_whatsapp_claim`, !/whatsapp/i.test(all)]);
      flow.push([`${p.key}_first_party_only`, m.frames === 0 && m.scripts.every((s) => s.startsWith(`${SITE}/_next/static/`))]);
      flow.push([`${p.key}_placeholder_identity_hidden`, !/\[|NIB|Dukungan|PT /.test(m.footer)]);
      flow.push([`${p.key}_names_its_maker`, m.footer.includes("Dikembangkan oleh TEMAN, merek CV Teknologi Memakmurkan Negeri, Malang, Jawa Timur.")]);
      if (WAITS[p.key]) flow.push([`${p.key}_says_what_waits`, WAITS[p.key].test(m.text.replace(/\s+/g, " "))]);
      flow.push([`${p.key}_no_em_dash`, !all.includes("\u2014")]);
      const dead = m.links.map((l) => l.href).filter((h) => !m.anchors.includes(h) && !PAGES.some((x) => x.path === h) && h !== `${APP}/masuk` && !/^https:\/\/teman\.asia(\/contact\/)?$/.test(h));
      flow.push([`${p.key}_no_dead_link${dead.length > 0 ? `:${dead.join(" ")}` : ""}`, dead.length === 0]);
      const graph = (JSON.parse(m.ld[0] ?? "{}") as { "@graph"?: { "@type": string }[] })["@graph"] ?? [];
      flow.push([`${p.key}_jsonld_types`, m.ld.length <= 1 && graph.map((n) => n["@type"]).join() === (JSON_LD[p.key] ?? ["BreadcrumbList"]).join()]);
      flow.push([`${p.key}_masuk_on_app_host`, m.links.some((l) => l.name === "Masuk" && l.href === `${APP}/masuk`)]);
      flow.push([`${p.key}_ajukan_demo_link`, m.links.filter((l) => l.name === "Ajukan Demo").map((l) => l.href).join(" ")]);
      if (p.key === "beranda") {
        flow.push(["beranda_rooms_lead_to_the_areas", (await page.evaluate(() => [...document.querySelectorAll(".km-house a")].map((a) => a.getAttribute("href")).join(" "))) === PAGES.filter((x) => x.path.startsWith("/fitur/")).map((x) => x.path).join(" ")]);
        flow.push(["beranda_pictures_captioned", (await page.evaluate(() => [...document.querySelectorAll("figure")].filter((f) => f.querySelector("img") && f.innerText.includes("Contoh tampilan dengan data contoh.")).length)) === 1]);
        const ld = JSON.parse(m.ld[0] ?? "{}") as { "@graph"?: Record<string, unknown>[] };
        const org = ld["@graph"]?.find((n) => n["@type"] === "Organization");
        const site = ld["@graph"]?.find((n) => n["@type"] === "WebSite");
        const app = ld["@graph"]?.find((n) => n["@type"] === "SoftwareApplication");
        flow.push(["beranda_jsonld_app_without_price_or_rating", app?.name === "KlinikMu" && app.operatingSystem === "Web" && !/"(offers|price|aggregateRating|review)/i.test(m.ld[0])]);
        const logo = String(org?.logo ?? "");
        flow.push(["beranda_jsonld_logo_on_site_host", logo.startsWith(`${SITE}/_next/static/`) && (await raw(SITE, host.site, logo.slice(SITE.length))).status === 200]);
        // The pictures of Ringkasan Owner begin at whole cards: the row of alerts above them ended in the middle of a word.
        flow.push(["beranda_picture_names_no_cut_row", await page.evaluate(() => !document.querySelector("figure img")?.getAttribute("alt")?.includes("persetujuan"))]);
        flow.push([
          "beranda_jsonld_org_and_website",
          m.ld.length === 1 &&
            org?.name === "KlinikMu" &&
            org.url === `${SITE}/` &&
            org.legalName === undefined &&
            org.contactPoint === undefined &&
            site?.inLanguage === "id-ID" &&
            (site.publisher as { "@id"?: string } | undefined)?.["@id"] === `${SITE}/#organization`,
        ]);
        await page.keyboard.press("Tab");
        flow.push([
          "beranda_keyboard_first_stop_visible",
          await page.evaluate(() => {
            const a = document.activeElement as HTMLElement | null;
            const name = a?.querySelector("span"); // no box around the logo, a line under its name
            return a?.textContent === "KlinikMu" && getComputedStyle(a).outlineStyle === "none" && !!name && getComputedStyle(name).textDecorationLine === "underline";
          }),
        ]);
      }
      // V8: what the fee depends on, never an amount.
      if (p.key === "biaya") flow.push(["biaya_price_line", ["Biaya dihitung per bulan untuk setiap klinik dan ditulis lengkap di penawaran sebelum Anda setuju.", "Jumlah cabang", "Tidak ada penarikan otomatis.", "PPN, jika berlaku, ditulis terpisah."].every((x) => m.text.includes(x)) && !/Rp\s?\d/.test(m.text)]);
      if (p.key === "privasi") {
        flow.push(["privasi_versioned_and_no_patient_data", m.text.includes("Versi 25 Desember 2026") && m.text.includes("Jangan kirim data pasien")]);
        flow.push(["privasi_no_turnstile_sentence_without_key", !m.text.includes("Turnstile")]);
      }
      for (const w of [390, 820, 1180, 1440]) {
        await page.setViewportSize({ width: w, height: 900 });
        await measure(`${p.key}_${w}`, w === 390 || w === 1440 ? `site-${p.key}-${w}.png` : undefined);
      }
      for (const w of [1180, 390]) {
        await page.setViewportSize({ width: w, height: 900 });
        await page.goto(`${SITE}${p.path}`, { waitUntil: "networkidle" });
        await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
        await measure(`${p.key}_200pct_${w}`, `site-${p.key}-200pct-${w}.png`);
      }
      // Choices (_parts.tsx Pick): one view at a time, moved by the arrow keys, and no view wider than a phone at 200 % text.
      // At 360 px, the width of many phones: an engine that keeps room for the scroll bar leaves a 390 px phone about as much.
      await page.setViewportSize({ width: 360, height: 900 });
      const cut = new Set(await cutWords());
      const picks = await page.locator(".km-pick").count();
      for (let i = 0; i < picks; i++) {
        const pick = page.locator(".km-pick").nth(i);
        const shown = () => pick.evaluate((el) => [...el.querySelectorAll<HTMLElement>(":scope > .km-view")].map((v, n) => (v.checkVisibility() ? n : -1)).filter((n) => n >= 0).join());
        const options = await pick.locator("input[type=radio]").count();
        const seen: string[] = [];
        let wide = 0;
        // A page may open with a later choice (Pick `start`): begin at the first one.
        await pick.locator("input[type=radio]").nth(0).focus();
        await page.keyboard.press("Space");
        for (let n = 0; n < options; n++) {
          if (n > 0) await page.keyboard.press("ArrowRight");
          seen.push(await shown());
          wide = Math.max(wide, await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth));
          for (const word of await cutWords()) cut.add(word);
        }
        flow.push([`${p.key}_choice_${i + 1}_arrow_keys_change_the_view`, options > 1 && seen.join("|") === [...Array(options).keys()].join("|")]);
        flow.push([`${p.key}_choice_${i + 1}_every_view_fits_a_phone_at_200pct`, wide <= 0]);
      }
      flow.push([`${p.key}_no_word_cut_in_two_on_a_phone_at_200pct${cut.size > 0 ? `:${[...cut].join(" ")}` : ""}`, cut.size === 0]);
      if (p.key === "biaya") {
        await page.emulateMedia({ media: "print" });
        flow.push(["biaya_prints_only_the_questions", (await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("h1, h2, header, footer")].filter((e) => e.checkVisibility()).map((e) => e.textContent).join("|"))) === "Tanyakan ini ke setiap penyedia"]);
        await page.emulateMedia({ media: null });
      }
    }
    flow.push(["every_page_has_its_own_share_picture", shares.size === PAGES.length]);
    // On a phone the pages the header has no room for are in its Menu (a native disclosure).
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto(`${SITE}/`, { waitUntil: "networkidle" });
    const menuLinks = () =>
      page.evaluate(() => [...document.querySelectorAll<HTMLElement>("header a")].filter((a) => a.checkVisibility()).map((a) => (a.textContent ?? "").trim()).join("|"));
    flow.push(["phone_header_closed", (await menuLinks()) === "KlinikMu|Ajukan Demo"]);
    await page.click("header summary");
    flow.push(["phone_menu_lists_every_page", (await menuLinks()) === "KlinikMu|Ajukan Demo|Fitur|Untuk Siapa|Keamanan|Biaya|Cara Mulai|Tanya Jawab|Situs Klinik|Tentang|Kontak|Masuk"]);
    await measure("beranda_menu_390", "site-beranda-menu-390.png");
    // The menu never stays open over the page: Escape gives focus back to its button, and focus that leaves it closes it.
    const menu = () => page.evaluate(() => ({ open: document.querySelector<HTMLDetailsElement>("header details")!.open, at: document.activeElement?.tagName, inMain: document.activeElement?.closest("main") !== null }));
    await page.keyboard.press("Escape");
    const escaped = await menu();
    flow.push(["phone_menu_escape_closes_and_returns_focus", !escaped.open && escaped.at === "SUMMARY"]);
    await page.keyboard.press("Enter");
    const reopened = await menu();
    for (let i = 0; i < 11; i++) await page.keyboard.press("Tab");
    const left = await menu();
    flow.push(["phone_menu_closes_when_focus_leaves", reopened.open && !left.open && left.inMain]);
    // A jump link shows its heading: under the header where that stays in view, and at 200 % text it does not stay.
    for (const zoom of [false, true]) {
      await page.goto(`${SITE}/tanya-jawab`, { waitUntil: "networkidle" });
      if (zoom) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
      await page.click('main a[href="#data-pasien"]');
      const seen = await page.evaluate(() => {
        const header = document.querySelector("header")!.getBoundingClientRect();
        const heading = document.querySelector("#h-data-pasien")!.getBoundingClientRect();
        return { header: getComputedStyle(document.querySelector("header")!).position, clear: heading.top >= Math.max(0, header.bottom) && heading.bottom <= innerHeight };
      });
      flow.push([`phone_jump_shows_the_heading${zoom ? "_200pct" : ""}`, seen.clear && seen.header === (zoom ? "relative" : "sticky")]);
    }
    const cookies = (await (ctx as unknown as { cookies(): Promise<unknown[]> }).cookies()).length;
    flow.push(["no_cookie_set", cookies === 0]);

    // 3. Profil Vendor filled (synthetic values in this throwaway database): footer and JSON-LD show them; PSE and NPWP never.
    // pg directly, with its own error listener (HYG-015): this plain-node runner cannot load tests/rls/harness.
    const { default: pg } = await import("pg");
    const db = new pg.Client({ connectionString: process.env.BOOKING_OTP_DB_URL });
    db.on("error", () => {});
    await db.connect();
    try {
      await db.query(
        `update vendor_profile set legal_name = $1, nib = $2, pse_number = $3, support_email = $4, support_phone = $5,
           placeholder_fields = array(select f from unnest(placeholder_fields) f where f <> all (array['legal_name','nib','pse_number','support_email','support_phone']))
         where id = 1`,
        [IDENTITY.legal, IDENTITY.nib, IDENTITY.pse, IDENTITY.email, IDENTITY.phone],
      );
    } finally {
      await db.end();
    }
    // The site keeps vendor_identity() for 10 s per process (src/app/klinikmu/_shell.tsx): reload until the filled values show,
    // within that cache life plus 5 s (the first answers may still be the placeholder read of steps 1-2).
    const showsIdentity = async (path: string) => {
      const started = Date.now();
      for (;;) {
        await page.goto(`${SITE}${path}`, { waitUntil: "networkidle" });
        const r = await read();
        if (r.footer.includes(IDENTITY.legal) || Date.now() - started > 15_000) return { r, waited: Date.now() - started };
        await new Promise((ok) => setTimeout(ok, 1_000));
      }
    };
    await page.setViewportSize({ width: 390, height: 900 });
    const { r: filled, waited } = await showsIdentity("/");
    flow.push(["identity_cache_wait_ms (detail)", waited]);
    const ld = JSON.parse(filled.ld[0] ?? "{}") as { "@graph"?: Record<string, unknown>[] };
    const org = ld["@graph"]?.find((n) => n["@type"] === "Organization");
    const contact = org?.contactPoint as { email?: string; telephone?: string } | undefined;
    flow.push(["identity_footer_shows_filled_fields", [IDENTITY.legal, `NIB ${IDENTITY.nib}`, IDENTITY.email, IDENTITY.phone].every((v) => filled.footer.includes(v))]);
    flow.push(["identity_contact_links", filled.links.some((l) => l.href === `mailto:${IDENTITY.email}`) && filled.links.some((l) => l.href === "tel:+622155500101")]);
    flow.push(["identity_jsonld_contact", org?.legalName === IDENTITY.legal && contact?.email === IDENTITY.email && contact?.telephone === IDENTITY.phone]);
    flow.push(["identity_pse_and_npwp_never_shown", !filled.text.includes(IDENTITY.pse) && !/npwp/i.test(filled.text) && !filled.ld[0]?.includes(IDENTITY.pse)]);
    await measure("beranda_identity_390", "site-beranda-identity-390.png");
    await page.setViewportSize({ width: 1440, height: 900 });
    const { r: privacy } = await showsIdentity("/kebijakan-privasi");
    flow.push(["privasi_names_operator_and_contact", privacy.text.includes(`dikelola oleh ${IDENTITY.legal}`) && privacy.links.some((l) => l.href === `mailto:${IDENTITY.email}`)]);
    flow.push(["privasi_pse_never_shown", !privacy.text.includes(IDENTITY.pse)]);
    await measure("privasi_identity_1440", "site-privasi-identity-1440.png");
    await ctx.close();

    writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
    const bad: string[] = [];
    if (consoleErrors.length > 0) bad.push(`console errors: ${consoleErrors.join("; ")}`);
    for (const [k, v] of Object.entries(
      report.layout as Record<string, { overflowX: number; unnamed: number; under?: string[]; touch?: { under: string[] } }>,
    )) {
      if (v.overflowX > 0) bad.push(`${k}: overflowX=${v.overflowX}`);
      if (targetBad(v)) bad.push(`${k}: under=${[...(v.under ?? []), ...(v.touch?.under ?? [])].join(" | ")}`);
      if (v.unnamed > 0) bad.push(`${k}: unnamed=${v.unnamed}`);
    }
    for (const [k, v] of flow) if (v === false) bad.push(`flow ${k} false`);
    if (bad.length > 0) throw new Error(`UI validation failed: ${bad.join(" | ")}`);
    console.log(`UI VALIDATION PASSED: ${flow.length} flows, ${Object.keys(report.layout as object).length} layouts, 0 errors`);
  } finally {
    await browser.close();
  }
}

// Last, so every module-level constant above is initialised before run() reads it.
if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}
