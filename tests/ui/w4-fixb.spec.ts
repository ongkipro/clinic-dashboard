// Audit wave 4, fix lane B browser evidence at 390 and 1440 (synthetic seed: tests/ui/seeds/w4-fixb.seed.ts; the run
// command is below):
// - IAM-7 / DEC-142: /hari-ini left open as FO (the board polls with the passive cookie) covers itself at about 120 s
//   (UX-10) and is locked on the server; /terkunci says "2 menit"; a BC session idle past the SET-35 default says "15 menit"; the password unlocks.
// - F-allergy: the BC intake's allergy row lists every un-cleared prior allergy ("Mira Dua Alergi": two), not only the latest.
// - HYG-AUDIT-5: Impor Pasien "Simpan untuk Persetujuan" keeps its key after an unknown outcome (the executor's
//   statement hits a lock timeout while the test holds import_batches) and the retry stages once; the same key sent
//   twice answers "sudah tersimpan sebelumnya" and adds no batch.
// - F-coarse: calendar day cells are 44 x 44 px on a touch pointer (820 popover, 390 sheet) and 36 x 36 px with a mouse.
// Needs BOOKING_OTP_DB_URL (the admin URL of the throwaway run database only) for the session clock and the lock.
// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json BOOKING_OTP_DB_URL=... PLAYWRIGHT_CORE=... node tests/ui/w4-fixb.spec.ts out-dir
// Seed: tests/ui/seeds/w4-fixb.seed.ts — run: pnpm ui:run tests/ui/w4-fixb.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  // Under node --experimental-strip-types the harness's own extensionless imports need a resolver (tests/ui/support/ts-ext-hook.mjs).
  const { testClient } = await import("../rls/harness");
  const BASE = process.env.BASE_URL!;
  const OUT = process.argv[2];
  const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as {
    password: string; people: Record<string, { email: string }>; visits: Record<string, string>; executorUrl: string;
  };
  mkdirSync(OUT, { recursive: true });
  const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
  const flow = report.flow as [string, unknown][];
  const admin = testClient({ connectionString: process.env.BOOKING_OTP_DB_URL! });
  await admin.connect();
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
  // Playwright objects, loaded at run time from PLAYWRIGHT_CORE (no project dependency).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type P = any;
  const onConsole = (m: { type(): string; text(): string }) =>
    m.type() === "error" && !m.text().includes("status of 404") && (report.console as string[]).push(m.text().slice(0, 200));
  const browser = await chromium.launch();
  let ip = 10;
  const ctxOf = (width: number, touch = false) =>
    browser.newContext({ viewport: { width, height: 900 }, hasTouch: touch, isMobile: touch, extraHTTPHeaders: { "x-real-ip": `203.0.113.${ip++}` } });
  async function signIn(page: P, email: string, totpRole: boolean) {
    await page.goto(`${BASE}/masuk`);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Kata sandi").fill(seed.password);
    await page.getByRole("button", { name: "Masuk" }).click();
    await page.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`)); // the landing page, past "/" (its streamed redirect must not overtake the next goto; HYG-AUDIT-70)
    if (!totpRole) return;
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
  }
  async function measure(page: P, key: string) {
    (report.layout as Record<string, unknown>)[key] = await page.evaluate(() => {
      const vis = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const ctl = [...document.querySelectorAll(":is(main, [data-screen-lock]) :is(a, button, input:not([type=hidden]), textarea, select)")].filter(vis);
      return {
        overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
        unnamed: ctl.filter((e) => !(e.getAttribute("aria-label") || e.textContent?.trim() || (e as HTMLInputElement).labels?.length)).length,
        wide: [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 3).map((e) => e.tagName),
      };
    });
    await page.screenshot({ path: `${OUT}/${key}.png`, fullPage: true });
  }
  // Wait for the stated duration or the generic line.
  const lead = async (page: P) => {
    await page.getByText(/Tidak ada aktivitas selama \d+ menit/).waitFor({ timeout: 15_000 }).catch(() => undefined);
    return (await page.locator("main:visible").innerText()) as string;
  };
  let current: P = null;
  async function unlock(page: P) {
    await page.getByLabel("Kata sandi").fill(seed.password);
    await page.getByRole("button", { name: "Buka Kunci" }).click();
    await page.waitForURL((u: URL) => !u.pathname.startsWith("/terkunci")).catch(async (e: Error) => {
      throw new Error(`not unlocked, the screen says: ${((await page.locator("main:visible").innerText()) as string).replace(/\s+/g, " ")} | ${e.message}`);
    });
  }

  try {
    // 1. FO: /hari-ini left open (no input) at 390 and 1440, in parallel; real time, no fake clock.
    const foLock = async (w: number) => {
      const ctx = await ctxOf(w);
      const p = await ctx.newPage();
      p.on("console", onConsole);
      await signIn(p, seed.people.fo.email, false);
      await p.goto(`${BASE}/hari-ini`);
      await p.getByRole("heading", { level: 1 }).waitFor();
      const t0 = Date.now();
      const cover = p.locator("[data-screen-lock]"); // DECIDED-q-ux UX-10: the page covers itself, on the same address
      await cover.waitFor({ timeout: 240_000 });
      const s = Math.round((Date.now() - t0) / 1000);
      const said = (await cover.innerText()) as string;
      flow.push([`the cover over /hari-ini at ${w} (FO): the same address, 2 menit, the password asked`, new URL(p.url()).pathname === "/hari-ini"
        && said.includes("Tidak ada aktivitas selama 2 menit.") && (await cover.getByLabel("Kata sandi").count()) === 1]);
      await measure(p, `tirai-fo-${w}`);
      await p.goto(`${BASE}/hari-ini`); // the server is locked too: a page opened now is /terkunci
      await p.waitForURL(/\/terkunci/);
      await p.getByRole("heading", { name: "Layar terkunci" }).waitFor();
      const text = await lead(p);
      // 120 s on the page's own clock, or at the next 30 s board refresh after it.
      flow.push([`FO /hari-ini open at ${w} locks after ${s} s (120 s rule + one 30 s poll)`, s >= 118 && s <= 160]);
      flow.push([`/terkunci at ${w} (FO): "Tidak ada aktivitas selama 2 menit"`, text.includes("Tidak ada aktivitas selama 2 menit, jadi layar dikunci.")]);
      await measure(p, `terkunci-fo-${w}`);
      await unlock(p);
      flow.push([`FO at ${w} unlocks with the password`, !p.url().includes("/terkunci")]);
      await ctx.close();
    };
    await Promise.all([foLock(390), foLock(1440)]);

    // 2. BC (non-FO, no TOTP): idle past the SET-35 default (15 min, session clock moved back) → "15 menit"; then the intake.
    for (const w of [390, 1440]) {
      const ctx = await ctxOf(w);
      const p = await ctx.newPage();
      p.on("console", onConsole);
      await signIn(p, seed.people.bc.email, false);
      await p.goto(`${BASE}/pendampingan`);
      await p.getByRole("heading", { level: 1 }).waitFor();
      const moved = await admin.query(
        `update auth_session set last_active_at = now() - interval '16 minutes' where user_id = (select id from auth_user where email = $1) and locked_at is null`,
        [seed.people.bc.email]);
      await p.goto(`${BASE}/pendampingan`);
      await p.waitForURL(/\/terkunci/);
      const text = await lead(p);
      flow.push([`/terkunci at ${w} (BC, ${moved.rowCount} session moved back 16 min): "selama 15 menit"`, text.includes("Tidak ada aktivitas selama 15 menit, jadi layar dikunci.") && !text.includes("2 menit")]);
      await measure(p, `terkunci-bc-${w}`);
      await unlock(p);

      await p.goto(`${BASE}/pendampingan/${seed.visits.mira}`);
      const allergy = p.getByRole("group", { name: "Alergi", exact: true });
      const list = allergy.getByRole("list", { name: "Alergi tercatat dari kunjungan sebelumnya" });
      await list.waitFor();
      const items = (await list.getByRole("listitem").allInnerTexts()) as string[];
      flow.push([`BC intake at ${w}: both prior allergies listed (${items.length})`, items.length === 2
        && items.some((t) => t.startsWith("Sulfonamida")) && items.some((t) => t.startsWith("Lateks"))
        && (await allergy.getByLabel("Sama seperti kunjungan lalu").count()) === 1]);
      await measure(p, `intake-alergi-${w}`);
      await ctx.close();
    }

    // 3. Impor Pasien stage key (owner, TOTP).
    const execRole = decodeURIComponent(new URL(seed.executorUrl).username);
    await admin.query(`alter role "${execRole.replace(/"/g, '""')}" set lock_timeout = '1500ms'`);
    const batches = async () => Number((await admin.query(`select count(*)::int as n from import_batches`)).rows[0].n);
    const owner = await ctxOf(1440);
    const op = await owner.newPage();
    current = op;
    op.on("console", onConsole);
    await signIn(op, seed.people.own.email, true);
    // layer-press.ts: a press at the place of the one before counts as the same press for 450 ms (1), and the button an answer puts there rests (2).
    const rested = async (p: P) => { await p.waitForTimeout(500); await p.locator("[data-rest]").first().waitFor({ state: "detached" }); };
    const keys: string[] = [];
    let phase = "";
    op.on("request", (r: P) => {
      const body = r.method() === "POST" && r.headers()["next-action"] ? (r.postData() ?? "") : "";
      // React posts a useActionState form's fields with a prefix ("_1_key").
      const m = /name="(?:_?\d+_)?key"\r\n\r\n([0-9a-f-]{36})/i.exec(body);
      if (m && /Simpan/.test(phase)) keys.push(`${phase}:${m[1]}`);
      else if (body && /Simpan/.test(phase)) {
        report.debug ??= [];
        (report.debug as string[]).push([...body.matchAll(/name="([^"]+)"/g)].map((x) => x[1]).join(","));
      }
    });
    for (const w of [390, 1440]) {
      await op.setViewportSize({ width: w, height: 900 });
      await op.goto(`${BASE}/pasien/impor`);
      const csv = `kode_pasien,nama,tanggal_lahir,jenis_kelamin,nik,no_hp,kode_cabang\nPAT-W${w},Pasien Sintetis ${w},1990-01-01,perempuan,3171010101900009,081234567800,KMG\n`;
      await op.locator('input[type="hidden"][name="cutover"]').waitFor({ state: "attached" });
      await op.getByLabel("Tanggal peralihan").fill("25/11/2026");
      await op.getByLabel("Berkas Pasien").setInputFiles({ name: "pasien.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
      await op.getByLabel(/Berkas ini data contoh/).check();
      await op.getByRole("button", { name: "Jalankan Uji Coba" }).click();
      const save = op.getByRole("button", { name: "Simpan untuk Persetujuan" });
      await save.waitFor();
      // React resets a form after its action; the Impor form cancels that reset, so the ticked declaration stays (HYG-AUDIT-62).
      const synth = op.getByLabel(/Berkas ini data contoh/);
      flow.push([`Impor at ${w}: the synthetic declaration survives the dry run`, await synth.isChecked()]);
      const before = await batches();
      // Unknown outcome: the test holds import_batches, so the executor's statement times out (not a known refusal).
      await admin.query("begin");
      await admin.query("lock table public.import_batches in access exclusive mode");
      phase = `${w} Simpan 1 (unknown)`;
      await synth.check();
      await rested(op);
      await save.click();
      await op.getByRole("alert").filter({ hasText: "Batch belum pasti tersimpan" }).waitFor({ timeout: 30_000 });
      await admin.query("commit");
      phase = `${w} Simpan 2 (retry)`;
      await synth.check();
      await rested(op);
      await save.click();
      await op.getByRole("status").filter({ hasText: "disimpan dan menunggu persetujuan" }).waitFor({ timeout: 30_000 });
      const k = keys.filter((x) => x.startsWith(`${w} `)).map((x) => x.split(":")[1]);
      const after2 = await batches();
      flow.push([`Impor at ${w}: the retry after an unknown outcome sends the same key (${k.join(" / ")}) and stages one batch (${before} → ${after2})`, k.length === 2 && k[0] === k[1] && after2 === before + 1]);
      await measure(op, `impor-retry-${w}`);
      // A known answer rotates the key; that key sent twice (a duplicated request) is answered as a replay, no new batch.
      phase = `${w} Simpan 3 (twice)`;
      await op.route("**/pasien/impor", async (route: P) => {
        if (route.request().method() !== "POST") return route.continue();
        await route.fetch();
        await route.fulfill({ response: await route.fetch() });
      }, { times: 1 });
      await synth.check();
      await rested(op);
      await save.click();
      await op.getByRole("status").filter({ hasText: "sudah tersimpan sebelumnya, jadi tidak ada batch baru" }).waitFor({ timeout: 30_000 });
      const k3 = keys.filter((x) => x.startsWith(`${w} Simpan 3`)).map((x) => x.split(":")[1]);
      const after3 = await batches();
      flow.push([`Impor at ${w}: a new key (${k3[0]}) after the known answer; sent twice it stages once (${after2} → ${after3}) and shows the replay`, k3.length >= 1 && k3[0] !== k[1] && after3 === before + 2]);
      await measure(op, `impor-replay-${w}`);
    }
    await admin.query(`alter role "${execRole.replace(/"/g, '""')}" reset lock_timeout`);
    await owner.close();

    // 4. Calendar day cells (Pasien Baru, Tanggal lahir): touch 820 popover and 390 sheet ≥ 44 x 44; mouse 1440 = 36 x 36.
    for (const [w, touch] of [[820, true], [390, true], [1440, false]] as const) {
      const ctx = await ctxOf(w, touch);
      const p = await ctx.newPage();
      p.on("console", onConsole);
      await signIn(p, seed.people.fo.email, false);
      await p.goto(`${BASE}/pasien/baru`, { waitUntil: "networkidle" }); // hydrated: the step button works
      await p.getByRole("button", { name: "Isi Data Pasien Baru" }).click();
      await p.getByRole("button", { name: "Buka kalender" }).first().click();
      await p.locator('[data-year="1990"]').click(); // a date of birth starts with the year
      await p.getByRole("button", { name: "Agustus", exact: true }).click();
      await p.locator("[data-date]").first().waitFor();
      // the calendar grows while it opens: measure when that is over
      await p.evaluate(() => Promise.all(document.getAnimations().filter((a) => (a.effect as KeyframeEffect).target?.querySelector("[data-date]")).map((a) => a.finished)));
      const m = await p.evaluate(() => {
        const r = [...document.querySelectorAll("[data-date]")].map((e) => e.getBoundingClientRect());
        return { minW: Math.min(...r.map((x) => Math.round(x.width))), minH: Math.min(...r.map((x) => Math.round(x.height))), maxW: Math.max(...r.map((x) => Math.round(x.width))), right: Math.max(...r.map((x) => Math.round(x.right))), vw: innerWidth };
      });
      (report.layout as Record<string, unknown>)[`kalender-${w}${touch ? "-touch" : ""}`] = m;
      await p.screenshot({ path: `${OUT}/kalender-${w}${touch ? "-touch" : "-mouse"}.png` });
      flow.push([`calendar days at ${w} ${touch ? "touch" : "mouse"}: ${m.minW} x ${m.minH} px`, touch ? m.minW >= 44 && m.minH >= 44 && m.right <= m.vw : m.minW === 36 && m.maxW === 36 && m.minH === 36]);
      await ctx.close();
    }
    flow.push(["no console error", (report.console as string[]).length === 0]);
  } catch (e) {
    report.error = String(e).split("\n").slice(0, 4).join(" | ");
    if (current) await current.screenshot({ path: `${OUT}/failure.png`, fullPage: true }).catch(() => undefined);
    process.exitCode = 1;
  } finally {
    await browser.close();
    await admin.end();
  }
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
