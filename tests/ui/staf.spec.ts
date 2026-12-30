// T-031 browser evidence (UX-3, PR-91) at 390/820/1180/1440 and 200% text: the owner sees
// Staf, Undangan and Kredensial segments, a staff detail with sessions, Pengguna & Akses
// with duties, change log and the read-only matrix; creates an invitation, the invited
// person accepts it from the link and signs in; the owner revokes that new session and
// the device is signed out on its next request. Runs only on request (needs a running
// server and a seed):
//   RUN_UI=1 BASE_URL=... STAF_SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/staf.spec.ts out-dir
// Seed: tests/ui/seeds/staf.seed.ts — run: pnpm ui:run tests/ui/staf.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { targets } from "./support/layout.ts";
import { loaded } from "./support/loaded.ts";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

async function run() {
  const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? `${process.env.PLAYWRIGHT_CORE}/index.mjs` : "playwright-core");
  const BASE = process.env.BASE_URL ?? "http://localhost:3911";
  const OUT = process.argv[2] ?? "/tmp/t031ui";
  const seed = JSON.parse(readFileSync(process.env.STAF_SEED ?? `${OUT}/seed.json`, "utf8")) as { ownerEmail: string; admin_pusatEmail: string; newEmail: string; crossInviteToken: string };
  const PASSPHRASE = "kuda-laut berenang 2026"; // synthetic
  const NEW_PASSPHRASE = "camar putih terbang 2026"; // synthetic
  mkdirSync(OUT, { recursive: true });
  const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
  const flow = report.flow as [string, unknown][];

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

  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    page.on("console", (m: { type(): string; text(): string }) => m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200)));
    await page.goto(`${BASE}/masuk`);
    await page.getByLabel("Email").fill(seed.ownerEmail);
    await page.getByLabel("Kata sandi").fill(PASSPHRASE);
    await page.getByRole("button", { name: "Masuk" }).click();
    await page.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)
    await page.goto(`${BASE}/staf`);
    await page.waitForURL(`${BASE}/aktifkan-2fa`);
    await page.getByLabel("Kata sandi").fill(PASSPHRASE);
    await page.getByRole("button", { name: "Lanjut" }).click();
    const secret = (await page.getByLabel("Kunci autentikator").textContent())!.trim();
    await page.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
    await page.getByRole("button", { name: "Aktifkan" }).click();
    await page.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click(); // step 3 of the enrolment
    await page.getByRole("button", { name: "Selesai" }).click();
    await page.waitForURL(new RegExp(`^${BASE}/(?!masuk|aktifkan-2fa)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)

    // Invite a new front-desk staff member (the link is shown once).
    await page.goto(`${BASE}/staf`);
    await page.getByRole("button", { name: "Undang" }).click();
    const sheet = page.getByRole("dialog", { name: "Undang Staf" });
    // Wave 40 (DEC-156 (1) ended): the Owner is offered every role, those of a branch first and the central ones under "Pusat".
    const offered = (await sheet.getByRole("group", { name: "Peran", exact: true }).getByRole("checkbox").evaluateAll((e: Element[]) => e.map((x) => (x as HTMLInputElement).value))) as string[];
    flow.push(["the Owner may invite all 16 roles, the central ones under Pusat", offered.length === 16 && new Set(offered).size === 16 && (await sheet.getByRole("group", { name: "Pusat", exact: true }).getByRole("checkbox").count()) === 7 ? true : { ok: false, offered }]);
    for (const w of [390, 820, 1440]) {
      await page.setViewportSize({ width: w, height: 844 });
      await page.waitForTimeout(400);
      (report.layout as Record<string, unknown>)[`undang-peran-${w}`] = await page.evaluate(() => ({ overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth) }));
      Object.assign((report.layout as Record<string, object>)[`undang-peran-${w}`], await targets(page));
      await page.screenshot({ path: `${OUT}/undang-peran-${w}.png` });
      await sheet.getByText("Pusat", { exact: true }).evaluate((e: Element) => e.scrollIntoView({ block: "start" }));
      await page.screenshot({ path: `${OUT}/undang-peran-pusat-${w}.png` });
      await sheet.getByLabel("Nama").evaluate((e: Element) => e.scrollIntoView({ block: "center" }));
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    await sheet.getByLabel("Nama").fill("Dewi FO Baru");
    await sheet.getByLabel("Email").fill(seed.newEmail);
    await sheet.getByRole("button", { name: "Buat Undangan" }).click(); // no role yet: refused, and what was typed stays
    await sheet.getByRole("alert").waitFor();
    flow.push(["a refused invitation keeps the name and email", (await sheet.getByLabel("Nama").inputValue()) === "Dewi FO Baru" && (await sheet.getByLabel("Email").inputValue()) === seed.newEmail]);
    await sheet.getByLabel("FO/Kasir").check();
    await page.waitForTimeout(600); // the sheet scrolls this box to where the last press was: layer-press.ts holds a second press there for 450 ms
    await sheet.getByLabel("Cabang Kemang").check();
    await page.waitForTimeout(350);
    await page.screenshot({ path: `${OUT}/undang-390.png` });
    await sheet.getByRole("button", { name: "Buat Undangan" }).click();
    const linkBox = sheet.getByLabel("Tautan undangan");
    await linkBox.waitFor();
    const link = await linkBox.inputValue();
    flow.push(["invitation link created (fragment form, HYG-AUDIT-69)", /\/undangan#[A-Za-z0-9_-]{30,}$/.test(link)]);
    await page.keyboard.press("Escape");

    // Layouts of every page (owner).
    const pages = ["/staf", "/staf?segmen=undangan", "/staf?segmen=kredensial", "/pengguna-akses", ...["tugas", "riwayat", "matriks"].map((x) => `/pengguna-akses?bagian=${x}`)];
    for (const path of pages) {
      for (const w of [390, 820, 1180, 1440]) {
        for (const zoom of [1, 2]) {
          await page.setViewportSize({ width: w, height: 900 });
          await page.goto(`${BASE}${path}`);
          await page.locator("main:visible h1, main:visible h2").first().waitFor(); await loaded(page);
          if (zoom === 2) await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
          (report.layout as Record<string, unknown>)[`${path}-${w}${zoom === 2 ? "@200%" : ""}`] = await page.evaluate(() => {
            // The permission matrix scrolls inside its own region; the page itself must not.
            return {
              overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
            };
          });
          Object.assign((report.layout as Record<string, object>)[`${path}-${w}${zoom === 2 ? "@200%" : ""}`], await targets(page));
          if ((zoom === 1 && (w === 390 || w === 1180)) || (zoom === 2 && w === 390)) {
            const name = path.replace("/", "").replace(/\?(segmen|bagian)=/, "-") || "root";
            await page.screenshot({ path: `${OUT}/${name}-${w}${zoom === 2 ? "-200" : ""}.png`, fullPage: true });
          }
        }
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/staf`);
    flow.push(["staff list", (await page.getByRole("list", { name: "Daftar staf" }).innerText()).replace(/\s+/g, " ").slice(0, 200)]);
    await page.goto(`${BASE}/staf?segmen=undangan`);
    await page.getByRole("list", { name: "Undangan" }).waitFor();
    flow.push(["invitation pending", (await page.locator("main:visible").innerText()).includes("Dewi FO Baru") && (await page.locator("main:visible").innerText()).includes("Menunggu")]);
    await page.goto(`${BASE}/staf?segmen=kredensial`);
    await page.getByRole("list", { name: "Status kredensial" }).waitFor();
    flow.push(["credential segment", (await page.locator("main:visible").innerText()).includes("Belum ada kredensial")]); // T-050 statusBadge copy (licences.ts:150)
    // one part per tab; Riwayat names the invitation made above
    const parts: [string, string, string][] = [["Sesi", "Sesi per staf", "Staf"], ["Tugas", "Tugas", "Admin IT"], ["Riwayat", "Log perubahan akses", "Undangan dibuat"], ["Matriks", "Matriks hak akses", "Owner"]];
    const seen: boolean[] = [];
    await page.setViewportSize({ width: 1180, height: 900 }); // the parts are a column of links there; on a phone, one menu button
    await page.goto(`${BASE}/pengguna-akses`);
    for (const [tab, heading, text] of parts) {
      await page.getByRole("navigation", { name: "Bagian" }).getByRole("link", { name: tab, exact: true }).click();
      await page.getByRole("heading", { name: heading, exact: true }).waitFor(); await loaded(page);
      seen.push((await page.locator("main:visible").innerText()).includes(text));
    }
    flow.push(["access page: one part per tab", seen.length === 4 && seen.every(Boolean)]);

    // The invited person accepts the link in another browser and signs in.
    const other = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p2 = await other.newPage();
    // HYG-AUDIT-69: an old path-form link (handed out before the fragment form) still opens the invitation; its response carries
    // no token and the browser moves it to the fragment.
    const oldLink = link.replace("/undangan#", "/undangan/");
    const oldBody = await (await other.request.get(oldLink)).text();
    flow.push(["old path-form response body carries no token", !oldBody.includes(link.split("#")[1]) && oldBody.includes("location.replace")]);
    await p2.goto(oldLink);
    await p2.getByRole("heading", { name: /^Undangan dari/ }).waitFor();
    await p2.getByText(/Dewi FO Baru/).first().waitFor(); // streamed after the heading (Suspense)
    flow.push(["token gone from the address bar and the page (HYG-AUDIT-69)", p2.url() === `${BASE}/undangan` && !(await p2.content()).includes(link.split("#")[1])]);
    flow.push(["invite page shows clinic and person", (await p2.locator("main:visible").innerText()).includes("PT Klinik Aurelia Sintetis") && (await p2.locator("main:visible").innerText()).includes("Dewi FO Baru")]);
    await p2.screenshot({ path: `${OUT}/terima-390.png`, fullPage: true });
    await p2.getByLabel("Kata sandi baru").fill(NEW_PASSPHRASE);
    await p2.getByLabel("Ulangi kata sandi").fill(NEW_PASSPHRASE);
    await p2.getByRole("button", { name: "Terima Undangan" }).click();
    await p2.waitForURL(`${BASE}/saya/mulai`); // accepted: signed in by itself, first the first pages of the role
    flow.push(["accepted → signed in, Mulai di Sini", true]);
    await p2.goto(`${BASE}/saya/cabang`);
    flow.push(["new staff signed in with the invited role", (await p2.locator("main:visible [data-slot=active-context]").innerText()).includes("Sebagai FO/Kasir")]);
    await p2.goto(link);
    await p2.getByText("Undangan ini tidak berlaku lagi.").waitFor();
    flow.push(["link used once", true]);

    // PR-91: the owner revokes the new staff member's session; the device is signed out.
    await page.goto(`${BASE}/staf`);
    await page.getByRole("link", { name: /Dewi FO Baru/ }).click();
    await page.getByRole("navigation", { name: "Bagian data staf" }).getByRole("link", { name: /^Akses/ }).click();
    await page.getByRole("heading", { name: "Sesi Aktif" }).waitFor();
    await page.screenshot({ path: `${OUT}/detail-390.png`, fullPage: true });
    const started = Date.now();
    await page.getByRole("button", { name: "Cabut Sesi" }).first().click();
    await page.getByRole("button", { name: "Ya, Cabut Sesi" }).click(); // HYG-AUDIT-49: the first press asks
    // The page re-renders with the session marked "dicabut" (the button goes away).
    await page.getByText(/· dicabut/).waitFor();
    await p2.goto(`${BASE}/saya/cabang`);
    await p2.waitForURL(`${BASE}/masuk`);
    flow.push(["revoked device signed out", true]);
    flow.push(["seconds from revoke to signed out", Math.round((Date.now() - started) / 1000)]);
    await other.close();

    // G-30 (HYG-AUDIT-69): an existing account (Ibu Ratna, TOTP enrolled above) opens clinic B's invitation, chooses "Masuk",
    // signs in through /verifikasi and comes back to the invitation (flag cookie, token from the tab), then accepts it.
    const g = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const pg = await g.newPage();
    pg.on("console", (m: { type(): string; text(): string }) => m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200)));
    await pg.goto(`${BASE}/undangan#${seed.crossInviteToken}`);
    await pg.getByRole("heading", { name: "Undangan dari PT Klinik Bintang Sintetis" }).waitFor();
    flow.push(["G-30: invitation opened, token gone from the address bar", pg.url() === `${BASE}/undangan`]);
    await pg.getByRole("link", { name: "Masuk", exact: true }).click();
    await pg.waitForURL(`${BASE}/masuk`);
    flow.push(["G-30: no token in the sign-in URL or its flag cookie", !pg.url().includes(seed.crossInviteToken) && (await g.cookies()).some((c: { name: string; value: string }) => c.name === "clinic_undangan" && c.value === "1")]);
    await pg.getByLabel("Email").fill(seed.ownerEmail);
    await pg.getByLabel("Kata sandi", { exact: true }).fill(PASSPHRASE);
    await pg.getByRole("button", { name: "Masuk" }).click();
    await pg.waitForURL(`${BASE}/verifikasi`);
    await pg.getByLabel("Kode 6 digit").fill(totp(secret));
    await pg.getByRole("button", { name: "Verifikasi" }).click();
    await pg.waitForURL(`${BASE}/undangan`);
    await pg.getByText(`Anda masuk sebagai ${seed.ownerEmail}. Terima undangan`).waitFor();
    flow.push(["G-30: back on the invitation after sign-in and verification", !(await pg.content()).includes(seed.crossInviteToken)]);
    flow.push(["G-30: return flag cleared", !(await g.cookies()).some((c: { name: string }) => c.name === "clinic_undangan")]);
    await pg.screenshot({ path: `${OUT}/g30-kembali-390.png`, fullPage: true });
    await pg.getByRole("button", { name: "Terima Undangan" }).click();
    await pg.waitForURL(`${BASE}/saya/klinik`);
    // Ganti Klinik streams its list; the second clinic is one of the choices once the membership exists.
    flow.push(["G-30: accepted into the second clinic", await pg.getByText("PT Klinik Bintang Sintetis").first().waitFor({ timeout: 15_000 }).then(() => true, () => false)]);
    flow.push(["G-30: the tab's copy of the token is gone", (await pg.evaluate(() => sessionStorage.getItem("link-token:/undangan"))) === null]);
    await g.close();
    // Admin Pusat: the seven roles of a branch, and no word about central ones.
    const pusat = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const ap = await pusat.newPage();
    ap.on("console", (m: { type(): string; text(): string }) => m.type() === "error" && !m.text().includes("caret-color") && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200)));
    await ap.goto(`${BASE}/masuk`);
    await ap.getByLabel("Email").fill(seed.admin_pusatEmail);
    await ap.getByLabel("Kata sandi").fill(PASSPHRASE);
    await ap.getByRole("button", { name: "Masuk" }).click();
    await ap.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`));
    await ap.goto(`${BASE}/staf`);
    await ap.waitForURL(`${BASE}/aktifkan-2fa`);
    await ap.getByLabel("Kata sandi").fill(PASSPHRASE);
    await ap.getByRole("button", { name: "Lanjut" }).click();
    await ap.getByLabel("Masukkan kode 6 digit").fill(totp((await ap.getByLabel("Kunci autentikator").textContent())!.trim()));
    await ap.getByRole("button", { name: "Aktifkan" }).click();
    await ap.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click();
    await ap.getByRole("button", { name: "Selesai" }).click();
    await ap.waitForURL(new RegExp(`^${BASE}/(?!masuk|aktifkan-2fa)[^?#]`));
    await ap.goto(`${BASE}/staf`);
    await ap.getByRole("button", { name: "Undang" }).click();
    const apSheet = ap.getByRole("dialog", { name: "Undang Staf" });
    await apSheet.getByLabel("Nama").waitFor();
    const seven = (await apSheet.getByRole("group", { name: "Peran", exact: true }).getByRole("checkbox").evaluateAll((e: Element[]) => e.map((x) => (x as HTMLInputElement).value))) as string[];
    flow.push(["Admin Pusat may invite the seven roles of a branch, without Pusat", [...seven].sort().join() === "bc,doctor,fo_cashier,manager,nurse,pharmacist,therapist" && (await apSheet.getByText("Pusat", { exact: true }).count()) === 0 ? true : { ok: false, seven }]);
    await ap.waitForTimeout(400);
    await ap.screenshot({ path: `${OUT}/undang-peran-admin-pusat-1440.png` });
    await pusat.close();
    await ctx.storageState({ path: `${OUT}/state.json` });
    await ctx.close();
  } catch (e) {
    report.error = String(e).split("\n").slice(0, 3).join(" ");
    process.exitCode = 1; // HYG-010 C-01: a failed flow fails the runner (the report is kept)
  } finally {
    await browser.close();
  }
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
