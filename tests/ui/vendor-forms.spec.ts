// The forms of the vendor console in a browser (T-129, HYG-024, PR-87, RATE-5, ADR-7), with real requests to the console's own routes:
//   1. Catatan Aktivitas: a reversed range is refused without a request, a CSV file comes down, a missing code and a lost connection are said;
//   2. Dokumen Klinik: a version is saved and made active, and the table shows it; a missing code is said;
//   3. Profil Perusahaan, Situs Klinik (Izin), Catatan Aktivitas, Dokumen Klinik and Kesehatan Sistem at 390, 820, 1180 and 1440: no sideways
//      scroll, targets of full size, no refusal of the CSP, no console error.
// Seed: tests/ui/seeds/vendor-kesehatan.seed.ts — run: pnpm ui:run tests/ui/vendor-forms.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { targets } from "./support/layout.ts";
import { hydrated } from "./support/loaded.ts";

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

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

async function run() {
  const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? `${process.env.PLAYWRIGHT_CORE}/index.mjs` : "playwright-core");
  const VENDOR = process.env.VENDOR_URL!, OUT = process.argv[2];
  const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; vendor: { po: string; sup: string } };
  mkdirSync(OUT, { recursive: true });
  const report = { layout: {} as Record<string, object>, flow: [] as [string, boolean][], console: [] as string[], error: undefined as string | undefined };
  const { flow } = report;
  const watchCsp = `document.addEventListener("securitypolicyviolation", (e) => { (window.__csp ??= []).push(e.violatedDirective + " " + (e.blockedURI || "inline")); });`;
  const browser = await chromium.launch();
  try {
    const signIn = async (email: string) => {
      const ctx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        acceptDownloads: true,
        extraHTTPHeaders: { "x-real-ip": "203.0.113.10" },
      });
      const page = await ctx.newPage();
      page.on("console", (m: { type(): string; text(): string }) => {
        if (m.type() === "error" && !/status of 40[134]|Failed to load resource: net::ERR_FAILED/.test(m.text())) report.console.push(m.text().slice(0, 200));
      });
      await page.addInitScript(watchCsp);
      await page.goto(`${VENDOR}/vendor/masuk`);
      await page.getByLabel("Email").fill(email);
      await page.getByLabel("Kata sandi").fill(seed.password);
      await page.getByRole("button", { name: "Masuk" }).click();
      await page.waitForURL(/\/vendor\/(aktifkan-2fa|verifikasi)$/);
      await page.getByLabel("Kata sandi").fill(seed.password);
      await page.getByRole("button", { name: "Lanjut" }).click();
      const secret = (await page.getByLabel("Kunci autentikator").innerText()).trim();
      await page.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
      await page.getByRole("button", { name: "Aktifkan" }).click();
      await page.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click(); // step 3 of the enrolment
      await page.getByRole("button", { name: "Selesai" }).click();
      await page.waitForURL(`${VENDOR}/vendor`);
      return { ctx, page };
    };

    // 1. Platform owner: /vendor/audit, /vendor/templat, /vendor/profil, /vendor/flag
    const po = await signIn(seed.vendor.po);
    const closeCode = async () => {
      await po.page.locator("dialog[open] [name=code]").waitFor();
      await po.page.keyboard.press("Escape");
    };
    try {
      // 1a. /vendor/audit: reversed range -> 0 HTTP requests, real DOM alert
      await po.page.goto(`${VENDOR}/vendor/audit`);
      await po.page.getByRole("heading", { name: "Catatan Aktivitas" }).waitFor();
      let exportPosts = 0;
      po.page.on("request", (req: { url(): string; method(): string }) => {
        if (req.url().includes("/vendor/api/console/audit-export") && req.method() === "POST") exportPosts += 1;
      });
      await hydrated(po.page, "#audit-periode"); // typed before React is there, the period would be lost
      await po.page.locator('form[aria-label="Saring catatan"] summary').click(); // the fields stand behind "Filter"
      await po.page.locator("#audit-periode").fill("2026-11-27 sampai 2026-11-26");
      await po.page.getByRole("button", { name: "Terapkan" }).click();
      await po.page.waitForURL(/dari=2026-11-27&sampai=2026-11-26/);
      await po.page.getByRole("button", { name: "Unduh CSV" }).click();
      await po.page.locator('main:visible [role="alert"]').waitFor();
      flow.push(["audit: a reversed range is refused in words", (await po.page.locator('main:visible [role="alert"]').innerText()) === "Tanggal mulai tidak boleh lebih akhir dari tanggal selesai."]);
      flow.push(["audit: and nothing was sent", exportPosts === 0]);

      // 1b. /vendor/audit: valid full-day range -> real POST to DB, real CSV download + DOM status notice
      await po.page.goto(`${VENDOR}/vendor/audit?dari=2026-11-25&sampai=2026-11-26`);
      const [download] = await Promise.all([
        po.page.waitForEvent("download"),
        po.page.getByRole("button", { name: "Unduh CSV" }).click(),
      ]);
      flow.push(["audit: the file has its name", download.suggestedFilename() === "catatan-aktivitas.csv"]);
      const dlPath = await download.path();
      const csvText = readFileSync(dlPath!, "utf8");
      flow.push(["audit: the CSV has its columns", csvText.startsWith("id,at,actor_name,actor_role,action,tenant_id,tenant_name,outcome,reason_code,client_ip,about\r\n")]);
      await po.page.locator('main:visible form [role="status"]').waitFor();
      flow.push(["audit: the page says that the file came", (await po.page.locator('main:visible form [role="status"]').innerText()) === "Berkas catatan-aktivitas.csv diunduh."]);
      flow.push(["audit: one request for one file", exportPosts === 1]);

      // 1c. /vendor/audit: HTTP 403 totp_not_verified -> real DOM alert
      await po.page.route("**/vendor/api/console/audit-export", (route: { fulfill(o: object): Promise<void> }) =>
        route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ ok: false, code: "ERR_FORBIDDEN", reason: "totp_not_verified" }),
        }),
      );
      await po.page.getByRole("button", { name: "Unduh CSV" }).click();
      await closeCode(); // the page asks for a code first
      await po.page.locator('main:visible [role="alert"]').waitFor();
      flow.push([`${new URL(po.page.url()).pathname}: without a code the page asks for one`, (await po.page.locator('main:visible [role="alert"]').innerText()) === "Perlu kode autentikator untuk ini. Tekan tombolnya lagi, lalu masukkan kodenya."]);
      await po.page.unroute("**/vendor/api/console/audit-export");

      // 1d. /vendor/audit: network drop -> real DOM connection-error alert
      await po.page.route("**/vendor/api/console/audit-export", (route: { abort(r: string): Promise<void> }) =>
        route.abort("failed"),
      );
      await po.page.getByRole("button", { name: "Unduh CSV" }).click();
      await po.page.locator('main:visible [role="alert"]').waitFor();
      flow.push(["audit: a lost connection is said", (await po.page.locator('main:visible [role="alert"]').innerText()) === "Koneksi terputus. Coba Lagi."]);
      await po.page.unroute("**/vendor/api/console/audit-export");

      // 2a. /vendor/templat: real POST save + activate -> real DOM status + router.refresh() shows v1 Aktif
      await po.page.goto(`${VENDOR}/vendor/templat`);
      await po.page.getByRole("heading", { name: "Dokumen Klinik" }).waitFor();
      await po.page.locator("#tpl-kind").selectOption("syarat-ketentuan");
      await po.page.locator("#tpl-body").fill("Syarat dan ketentuan resmi {{klinik.nama}} untuk publik.");
      await po.page.getByLabel("Aktifkan versi ini untuk situs publik").check();
      await po.page.getByRole("button", { name: "Simpan Versi" }).click();
      await po.page.locator('main:visible form [role="status"]').getByText("Dokumen v1 disimpan dan diaktifkan.").waitFor();
      await po.page.locator('li[data-kind="syarat-ketentuan"][data-version="1"]').waitFor();
      flow.push(["template: the saved version is the active one", (await po.page.getByRole("main").innerText()).includes("Aktif")]);

      // 2b. /vendor/templat: HTTP 403 totp_not_verified -> real post.ts translates & renders DOM alert
      await po.page.route("**/vendor/api/console/template-save", (route: { fulfill(o: object): Promise<void> }) =>
        route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ ok: false, code: "ERR_FORBIDDEN", reason: "totp_not_verified" }),
        }),
      );
      await po.page.locator("#tpl-body").fill("Syarat dan ketentuan versi dua {{klinik.nama}} untuk publik.");
      await po.page.getByRole("button", { name: "Simpan Versi" }).click();
      await closeCode();
      await po.page.locator('main:visible [role="alert"]').waitFor();
      flow.push([`${new URL(po.page.url()).pathname}: without a code the page asks for one`, (await po.page.locator('main:visible [role="alert"]').innerText()) === "Perlu kode autentikator untuk ini. Tekan tombolnya lagi, lalu masukkan kodenya."]);
      await po.page.unroute("**/vendor/api/console/template-save");

      // 3. /vendor/profil (storageLocations) & /vendor/flag + responsive 390/820/1180/1440 checks
      for (const [path, heading] of [
        ["/vendor/profil", "Profil Perusahaan"],
        ["/vendor/profil?ubah=profil", "Profil Perusahaan"],
        ["/vendor/profil?bagian=kepatuhan", "Profil Perusahaan"],
        ["/vendor/profil?bagian=lokasi", "Profil Perusahaan"],
        ["/vendor/profil?bagian=lokasi&ubah=lokasi", "Profil Perusahaan"],
        ["/vendor/profil?bagian=jaringan", "Profil Perusahaan"],
        ["/vendor/flag", "Situs Klinik"],
        ["/vendor/audit", "Catatan Aktivitas"],
        ["/vendor/templat", "Dokumen Klinik"],
      ] as const) {
        for (const width of [390, 820, 1180, 1440]) {
          await po.page.setViewportSize({ width, height: 900 });
          await po.page.goto(`${VENDOR}${path}`);
          await po.page.getByRole("heading", { name: heading }).waitFor();
          if (path === "/vendor/templat" && width >= 820) {
            const tall = await po.page.evaluate(() => ["#tpl-body", 'pre[aria-labelledby="tpl-preview"]'].map((x) => Math.round(document.querySelector(x)!.getBoundingClientRect().height)));
            flow.push([`template ${width}: the text and its preview are equally tall (${tall.join(", ")})`, tall[0] > 0 && tall[0] === tall[1]]);
          }
          if (path === "/vendor/profil?bagian=lokasi" && width === 1440) {
            flow.push(["profile: Lokasi Penyimpanan Data", (await po.page.getByRole("main").innerText()).includes("Lokasi penyimpanan data")]);
          }
          report.layout[`${path}@${width}`] = { overflowX: await po.page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth)), ...(await targets(po.page)) };
          report.console.push(...(await po.page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? [])).map((v: string) => `CSP ${v}`));
        }
      }

      // 4. Support role: /vendor/kesehatan at 390/820/1180/1440
      const sup = await signIn(seed.vendor.sup);
      try {
        for (const width of [390, 820, 1180, 1440]) {
          await sup.page.setViewportSize({ width, height: 900 });
          await sup.page.goto(`${VENDOR}/vendor/kesehatan`);
          await sup.page.getByRole("heading", { name: "Kesehatan Sistem" }).waitFor();
          report.layout[`/vendor/kesehatan@${width}`] = { overflowX: await sup.page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth)), ...(await targets(sup.page)) };
          report.console.push(...(await sup.page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? [])).map((v: string) => `CSP ${v}`));
        }
      } finally {
        await sup.ctx.close();
      }
    } catch (e) {
      await po.page.screenshot({ path: `${OUT}/stopped-here.png`, fullPage: true }).catch(() => {});
      throw e;
    } finally {
      await po.ctx.close();
    }
  } catch (e) {
    report.error = String(e).split("\n")[0];
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
}
