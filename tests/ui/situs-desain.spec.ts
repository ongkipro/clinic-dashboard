// A custom design of a clinic site (docs/site-designs.md, drizzle/0429) in a browser at 390 / 820 / 1180 / 1440 and 200 % text, without JavaScript:
// - before: the public site shows the default; the preview link shows the design with its note, noindex, no way to book, and marks the preview as seen;
// - a broken token opens nothing;
// - active: the public pages show the design, the booking page and the policies stay ours; every page has one h1, nothing runs sideways, no console error;
// - a design this build does not have, and the feature switched off: the default page at once.
// Seed: tests/ui/seeds/situs-desain.seed.ts — run: pnpm ui:run tests/ui/situs-desain.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { readFileSync, writeFileSync } from "node:fs";
import { testClient } from "../rls/harness";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const OUT = process.argv[2];
  const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { slug: string; tenantId: string; treatmentSlug: string; branchSlug: string };
  const { staff, token } = JSON.parse(readFileSync(`${OUT}/desain.json`, "utf8")) as { staff: string; token: string };
  const CLINIC = `http://${seed.slug}.${process.env.CLINIC_BASE}`, PREVIEW = `${process.env.BOOKING_BASE}/pratinjau/${token}`;
  const db = testClient({ connectionString: process.env.BOOKING_OTP_DB_URL });
  await db.connect();
  const browser = await chromium.launch({ headless: true });
  const flow: [string, boolean][] = [], errors: string[] = [];
  const check = (what: string, ok: boolean) => { flow.push([what, ok]); };

  type Seen = { status: number; html: string; h1: number; over: number; robots: string; bar: number; rows: number; times: number[]; more: boolean };
  async function look(url: string, name: string, width: number, zoom = false): Promise<Seen> {
    const ctx = await browser.newContext({ viewport: { width, height: width < 700 ? 844 : 900 }, javaScriptEnabled: false });
    const page = await ctx.newPage();
    page.on("console", (m: { type(): string; text(): string }) => { if (m.type() === "error" && !/404/.test(m.text())) errors.push(`${name} ${width}: ${m.text().slice(0, 200)}`); });
    const res = await page.goto(url, { waitUntil: "load" });
    if (zoom) await page.evaluate(() => document.documentElement.style.setProperty("font-size", "200%", "important")); // addStyleTag waits for ever without JavaScript
    const html = (await page.content()) as string;
    const over = (await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth)) as number;
    const robots = ((await page.locator('meta[name="robots"]').first().getAttribute("content", { timeout: 1000 }).catch(() => "")) ?? "") as string;
    const h1 = (await page.locator("h1").count()) as number;
    // The phone's bar: its height as a share of the window, and on how many lines its buttons stand (CS-01).
    const { bar, rows, times, more } = (await page.evaluate(() => {
      const nav = [...document.querySelectorAll("nav")].find((n) => getComputedStyle(n).position === "fixed" && getComputedStyle(n).display !== "none");
      const list = document.querySelector("main ol > li a");
      const edge = list?.getBoundingClientRect().right ?? 0;
      // how far each duration ends before the right edge of its row (CS-02)
      const times = [...document.querySelectorAll("main ol > li a span")].filter((e) => /^\d+ menit$/.test(e.textContent ?? "")).map((e) => Math.round(edge - e.getBoundingClientRect().right));
      const h2 = document.getElementById("perawatan"), link = h2?.closest("section")?.querySelector('a[href="/perawatan"]');
      const more = !h2 || !link || link.getBoundingClientRect().top < h2.getBoundingClientRect().bottom;
      return { bar: nav ? nav.getBoundingClientRect().height / innerHeight : 0, rows: nav ? new Set([...nav.children].map((c) => Math.round(c.getBoundingClientRect().top))).size : 0, times, more };
    })) as Pick<Seen, "bar" | "rows" | "times" | "more">;
    await page.screenshot({ path: `${OUT}/${name}-${width}${zoom ? "-200" : ""}.png`, fullPage: true });
    await ctx.close();
    return { status: res?.status() ?? 0, html, h1, over, robots, bar, rows, times, more };
  }
  const studio = (html: string) => /class="[^"]*studio[^"]*"/.test(html);

  try {
    const before = await look(`${CLINIC}/`, "standar", 1440);
    check("the public home shows the default while a preview waits", before.status === 200 && !studio(before.html));

    const bad = await look(`${process.env.BOOKING_BASE}/pratinjau/${token.slice(0, -2)}xx`, "token-rusak", 1440);
    check("a changed token opens nothing", !studio(bad.html) && bad.html.includes("Pratinjau tidak bisa dibuka"));
    const unseen = await db.query("select opened_at from tenant_site_designs where tenant_id = $1", [seed.tenantId]);
    check("the changed token did not mark the preview as seen", unseen.rows[0].opened_at === null);

    for (const width of [390, 1440]) {
      const p = await look(PREVIEW, "pratinjau", width);
      check(`preview ${width}: the design, its note, one h1, nothing sideways`, p.status === 200 && studio(p.html) && p.html.includes("Pratinjau, belum tampil untuk pasien.") && p.h1 === 1 && p.over <= 0);
      check(`preview ${width}: not for search engines`, /noindex/.test(p.robots));
      const outside = [...p.html.matchAll(/<a[^>]*href="(\/[^"]*)"/g)].map((m) => m[1]).filter((h) => !h.startsWith(`/pratinjau/`));
      check(`preview ${width}: every link stays in the preview ${outside.slice(0, 3)}`, outside.length === 0);
    }
    const book = await look(`${PREVIEW}/booking`, "pratinjau-booking", 1440);
    check("the preview takes no booking", !/<form/.test(book.html) && book.html.includes("janji tidak bisa dibuat"));
    const seen = await db.query("select opened_at from tenant_site_designs where tenant_id = $1", [seed.tenantId]);
    check("opening the preview marks it as seen", seen.rows[0].opened_at !== null);

    await db.query(`update tenant_site_designs set state = 'active', activated_by = $2, activated_at = clock_timestamp(), decision_ref = 'DEC-234', reason = 'Klinik sintetis setuju' where tenant_id = $1`, [seed.tenantId, staff]);
    const pages: [string, string][] = [["beranda", "/"], ["perawatan", "/perawatan"], ["satu-perawatan", `/perawatan/${seed.treatmentSlug}`], ["cabang", "/cabang"], ["satu-cabang", `/cabang/${seed.branchSlug}`]];
    for (const [name, path] of pages)
      for (const [width, zoom] of [[390, false], [820, false], [1180, false], [1440, false], [390, true], [1440, true]] as const) {
        const p = await look(`${CLINIC}${path}`, name, width, zoom);
        check(`${name} ${width}${zoom ? " 200%" : ""}: the design, one h1, nothing sideways (${p.status}, ${p.h1}, ${p.over})`, p.status === 200 && studio(p.html) && p.h1 === 1 && p.over <= 0);
        check(`${name} ${width}${zoom ? " 200%" : ""}: the way to book and the policies are there`, p.html.includes("/booking") && p.html.includes("kebijakan-privasi"));
        if (width === 390) check(`${name} 390${zoom ? " 200%" : ""}: the bar is one row and under a sixth of the window (${p.rows}, ${p.bar.toFixed(2)})`, p.rows === 1 && p.bar < 1 / 6);
        if (name === "perawatan" && width >= 1180 && !zoom) check(`perawatan ${width}: the time stands at the right edge of its row (${p.times})`, p.times.length > 0 && p.times.every((d) => d >= 0 && d < 8));
        if (name === "beranda" && width === 820) check("beranda 820: the link stands on the line of its heading", p.more);
        if (name === "satu-perawatan") check(`satu-perawatan ${width}${zoom ? " 200%" : ""}: address, hours and the way back`, /Jl\. Kemang Raya 1/.test(p.html.slice(p.html.indexOf('id="cabang-perawatan"'), p.html.indexOf("<footer"))) && p.html.includes('aria-label="Breadcrumb"'));
      }
    // No photo of its own: a shared link shows the drawn picture (share-picture.tsx), served by the built app.
    const drawn = /property="og:image" content="[^"]*?(\/media\/public\/[^"]+\.png)"/.exec((await look(`${CLINIC}/`, "bagikan", 1440)).html)?.[1];
    const asker = await browser.newContext();
    const png = drawn ? await asker.request.get(`${CLINIC}${drawn}`) : null;
    check(`the shared link's drawn picture is served (${drawn?.slice(0, 40)}, ${png?.status()})`, png?.status() === 200 && png.headers()["content-type"] === "image/png");
    await asker.close();
    for (const [name, path] of [["booking", "/booking"], ["privasi", "/kebijakan-privasi"]]) {
      const p = await look(`${CLINIC}${path}`, name, 1440);
      check(`${name}: ours, not the design's`, p.status === 200 && !studio(p.html));
    }

    await db.query("update tenant_feature_flags set enabled = false where tenant_id = $1 and flag_key = 'site_custom_design'", [seed.tenantId]);
    check("the feature off: the default at once", !studio((await look(`${CLINIC}/`, "fitur-mati", 1440)).html));
    await db.query("update tenant_feature_flags set enabled = true where tenant_id = $1 and flag_key = 'site_custom_design'", [seed.tenantId]);
    await db.query("update tenant_site_designs set state = 'ended', ended_by_vendor = $2, ended_at = clock_timestamp(), end_reason = 'Uji desain hilang' where tenant_id = $1", [seed.tenantId, staff]);
    await db.query(`insert into tenant_site_designs (tenant_id, design_key, contract, created_by, state, opened_at, activated_by, activated_at, decision_ref, reason)
      values ($1, 'desain-tidak-ada', 1, $2, 'active', clock_timestamp(), $2, clock_timestamp(), 'DEC-234', 'Uji desain hilang')`, [seed.tenantId, staff]);
    const gone = await look(`${CLINIC}/`, "desain-hilang", 1440);
    check("a design this build does not have: the default page", gone.status === 200 && !studio(gone.html) && gone.h1 === 1);
  } finally {
    await browser.close();
    await db.end();
  }
  check(`no console error ${errors.slice(0, 3).join(" | ")}`, errors.length === 0);
  const failed = flow.filter(([, ok]) => !ok);
  writeFileSync(`${OUT}/report.json`, JSON.stringify({ flow, layout: {}, console: errors, error: null }, null, 1));
  console.log(`${flow.length - failed.length} of ${flow.length} checks passed`);
  for (const [what] of failed) console.log(`FAIL ${what}`);
  if (failed.length > 0) process.exitCode = 1;
}
