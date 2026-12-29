// What the pages of the console do since they are built from the library (wave 32, DEC-384), where only a browser is a proof. A platform owner
// and Dukungan, synthetic data:
//   1. a refused form shows the label of its first wrong field under the header, at 390 px and with 200 % text;
//   2. the clinic search has no button and Enter sends it, also before the scripts are there; a folded form opens before them too;
//   3. a clinic's record: the note is written behind its fold; "Status klinik" stands last, unless a request waits: then before the summary;
//   4. "Mulai Beroperasi" that cannot be pressed says why; a jump to a part of a page is not covered by the header;
//   5. Sesi Dukungan: a row's menu asks in a dialog, from the table and from a row of a phone; Escape and Batal give the focus back to the menu's
//      button; a reason the server refuses stays typed; a button that works keeps its words; the banner ends the session.
// Runs on request: RUN_UI=1 VENDOR_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/vendor-pages.spec.ts out-dir
// Seed: tests/ui/seeds/vendor-pages.seed.ts — run: pnpm ui:run tests/ui/vendor-pages.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { targets } from "./support/layout.ts";
import { hydrated, loaded } from "./support/loaded.ts";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

function totp(secret: string): string {
  const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.toUpperCase()].map((c) => a.indexOf(c).toString(2).padStart(5, "0")).join("");
  const ctr = Buffer.alloc(8);
  ctr.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const m = createHmac("sha1", Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))).update(ctr).digest();
  return String((m.readUInt32BE(m[19] & 15) & 0x7fffffff) % 1e6).padStart(6, "0");
}

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const VENDOR = process.env.VENDOR_URL!, OUT = process.argv[2];
  type Clinic = { id: string; name: string };
  const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; vendor: { po: string; sup: string }; live: Clinic; starting: Clinic };
  mkdirSync(OUT, { recursive: true });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- playwright-core is resolved at run time (no types in the repository)
  type P = any;
  const flow: [string, unknown][] = [], layout: Record<string, object> = {}, noise: string[] = [];
  let state = "start", noScripts = false;
  let error: string | undefined;
  const check = (what: string, ok: boolean, detail: unknown = "") => { flow.push([what, ok || { ok: false, detail }]); console.log(ok ? "ok  " : "FAIL", what, ok ? "" : JSON.stringify(detail)); };

  const browser = await chromium.launch();
  const signIn = async (email: string, ip: string): Promise<P> => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } });
    await c.exposeBinding("cspRefused", (_: unknown, x: string) => { noise.push(`${state}: CSP ${x}`); });
    await c.addInitScript(`document.addEventListener("securitypolicyviolation", (e) => window.cspRefused(location.pathname + " " + e.effectiveDirective + " " + (e.blockedURI || "inline") + " " + (e.sourceFile || "document") + ":" + e.lineNumber));`);
    const p = await c.newPage();
    p.setDefaultTimeout(20_000);
    // 400 to 422: the refusals asked for on purpose; the scripts cut off in part 2
    p.on("console", (m: { type(): string; text(): string }) => { if (m.type() === "error" && !/status of (400|401|403|404|409|422)/.test(m.text()) && !(noScripts && /ERR_FAILED/.test(m.text()))) noise.push(`${state}: ${m.text().slice(0, 200)}`); });
    p.on("pageerror", (e: Error) => { if (!noScripts) noise.push(`${state}: pageerror ${e.message.slice(0, 200)}`); });
    await p.goto(`${VENDOR}/vendor/masuk`);
    await p.getByLabel("Email").fill(email);
    await p.getByLabel("Kata sandi").fill(seed.password);
    await p.getByRole("button", { name: "Masuk" }).click();
    await p.waitForURL(/\/vendor\/aktifkan-2fa$/);
    await p.getByLabel("Kata sandi").fill(seed.password);
    await p.getByRole("button", { name: "Lanjut" }).click();
    const secret = (await p.getByLabel("Kunci autentikator").textContent()).trim();
    await p.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
    await p.getByRole("button", { name: "Aktifkan" }).click();
    await p.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click(); // step 3 of the enrolment
    await p.getByRole("button", { name: "Selesai" }).click();
    await p.waitForURL(`${VENDOR}/vendor`);
    return p;
  };
  const HEADER = '[data-slot="shell-header"]';
  const open = async (p: P, path: string, w = 1440) => {
    await p.setViewportSize({ width: w, height: w < 700 ? 844 : 900 });
    await p.goto(`${VENDOR}${path}`);
    await p.locator("main:visible h1").first().waitFor(); await loaded(p);
    if (!noScripts) await hydrated(p, `${HEADER} button`);
  };
  const large = (p: P) => p.evaluate(() => document.documentElement.style.setProperty("font-size", "200%", "important")); // the CSP refuses a style tag
  const settle = (p: P) => p.waitForTimeout(600); // a second press at the same place within 450 ms is no press (components/ui/layer-press.ts)
  const shoot = async (p: P, name: string) => {
    layout[name] = { overflowX: await p.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth)), ...(await targets(p)) };
    await p.screenshot({ path: `${OUT}/${name}.png` });
  };
  const focused = (l: P): Promise<boolean> => l.evaluate((e: Element) => e === document.activeElement);
  const focusAt = (p: P): Promise<string> => p.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.id ?? ""}`);
  /** The element stands in the window, under the header. */
  const inView = async (p: P, selector: string, what: string) => {
    await p.waitForTimeout(700); // a smooth scroll
    const at = await p.evaluate(([s, h]: string[]) => { const r = document.querySelector(s)!.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, header: document.querySelector(h)!.getBoundingClientRect().bottom, height: innerHeight }; }, [selector, HEADER]);
    check(what, at.top >= at.header && at.bottom <= at.height, at);
  };

  let po: P, sup: P;
  try {
    state = "sign-in";
    po = await signIn(seed.vendor.po, "203.0.113.10");
    sup = await signIn(seed.vendor.sup, "203.0.113.11");

    state = "create form";
    for (const big of [false, true]) {
      await open(po, "/vendor/tenant/baru", 390);
      if (big) await large(po);
      await po.getByRole("button", { name: "Tambah Klinik" }).click();
      await po.locator('#legalName[aria-invalid="true"]').waitFor();
      check(`create form 390${big ? " at 200 %" : ""}: the first wrong field has the focus`, await focused(po.locator("#legalName")), await focusAt(po));
      await inView(po, 'label[for="legalName"]', `create form 390${big ? " at 200 %" : ""}: its label stands under the header, in view`);
      await shoot(po, `tambah-klinik-ditolak-390${big ? "-200" : ""}`);
    }

    for (const early of [false, true]) {
      state = early ? "search before the scripts" : "search";
      noScripts = early;
      if (early) await po.route("**/_next/static/**/*.js*", (r: P) => r.abort());
      await open(po, "/vendor/tenant");
      const search = po.locator('main:visible form[role="search"]');
      check(`${state}: no button`, (await search.getByRole("button").count()) === 0);
      await search.getByLabel("Cari klinik").fill("penyiapan");
      await search.getByLabel("Cari klinik").press("Enter");
      await po.waitForURL(/\/vendor\/tenant\?cari=penyiapan$/);
      await po.getByText("1 dari 2 klinik").waitFor();
      check(`${state}: Enter gives the clinic that fits`, (await po.getByRole("link", { name: seed.starting.name }).count()) > 0 && (await po.getByRole("link", { name: seed.live.name }).count()) === 0);
      if (!early) continue;
      await open(po, "/vendor/profil?bagian=jaringan");
      check("fold before the scripts: closed at first", !(await po.locator("#ip-cidr").isVisible()));
      await po.locator('main:visible summary:has-text("Tambah rentang alamat")').click();
      check("fold before the scripts: a press opens the form", await po.locator("#ip-cidr").isVisible());
      await po.unroute("**/_next/static/**/*.js*");
    }
    await open(po, "/vendor/tenant");
    noScripts = false;

    state = "clinic record";
    const record = `/vendor/tenant/${seed.live.id}`;
    const after = (p: P, a: string, b: string): Promise<boolean> => p.evaluate(([x, y]: string[]) => Boolean(document.querySelector(y)!.compareDocumentPosition(document.querySelector(x)!) & Node.DOCUMENT_POSITION_FOLLOWING), [a, b]);
    await open(po, record);
    check("record: Status klinik is the last part", (await po.locator("main:visible section[id]").evaluateAll((x: Element[]) => x.map((e) => e.id))).at(-1) === "siklus");
    check("record: the note is folded", !(await po.getByLabel("Tulis catatan", { exact: true }).isVisible()));
    await po.locator("#catatan summary").click();
    await po.getByLabel("Tulis catatan", { exact: true }).fill("Owner minta pelatihan kasir hari Senin");
    await po.getByRole("button", { name: "Simpan Catatan" }).click();
    await po.getByRole("list", { name: "Catatan tersimpan" }).getByText("Owner minta pelatihan kasir hari Senin").waitFor();
    check("record: a note is written behind the fold and stands in the list", true);
    await open(sup, record);
    await sup.getByRole("button", { name: "Ajukan Penangguhan" }).click();
    await sup.getByLabel("Alasan", { exact: true }).fill("Uji: tagihan belum dibayar dua bulan");
    await sup.getByRole("button", { name: "Kirim Pengajuan" }).click();
    await sup.getByRole("list", { name: "Pengajuan perubahan status" }).waitFor();
    await open(po, record, 390);
    check("record: a request that waits stands before the summary", await after(po, "#ringkasan", "#siklus"));
    await po.getByRole("link", { name: "Lihat pengajuannya" }).click();
    await inView(po, "#siklus h2", "record 390: the jump to the request is not covered by the header");
    await shoot(po, "klinik-pengajuan-390");

    state = "go-live";
    await open(po, `/vendor/onboarding/${seed.starting.id}`);
    const start = po.getByRole("button", { name: "Mulai Beroperasi" });
    check("Penyiapan: Mulai Beroperasi cannot be pressed and says why", (await start.getAttribute("aria-disabled")) === "true"
      && (await start.evaluate((e: Element) => document.getElementById(e.getAttribute("aria-describedby") ?? "")?.textContent ?? "")).includes("Belum bisa mulai beroperasi."));

    state = "notice";
    await open(po, "/vendor/gangguan/baru");
    await hydrated(po, "#judul");
    await po.getByLabel("Judul", { exact: true }).fill("Uji: pesan terlambat terkirim");
    await po.getByLabel("Keterangan untuk klinik", { exact: true }).fill("Pesan pengingat terlambat. Booking dan kasir tetap bisa dipakai.");
    await po.getByRole("radio", { name: "Semua klinik" }).check();
    await po.getByRole("button", { name: "Simpan Draf" }).click();
    await po.waitForURL(/\/vendor\/gangguan\/[0-9a-f-]{36}\?ok=draf$/);
    const notice = new URL(po.url()).pathname;
    await po.getByRole("button", { name: "Terbitkan", exact: true }).click();
    await po.getByRole("group", { name: "Terbitkan", exact: true }).or(po.getByRole("dialog", { name: "Terbitkan", exact: true })).getByRole("button", { name: "Terbitkan", exact: true }).click();
    await po.waitForURL(/\?ok=terbit$/);
    for (const big of [false, true]) {
      await open(po, notice, 390);
      if (big) await large(po);
      await po.evaluate(() => { location.hash = "kabar"; });
      await inView(po, "#kabar h2", `notice 390${big ? " at 200 %" : ""}: the jump to Tambah kabar is not covered by the header`);
    }

    state = "support session";
    const purpose = "Uji: menelusuri pengaturan cabang";
    await open(sup, "/vendor/sesi");
    await hydrated(sup, "#s-purpose");
    await sup.locator("#ajukan-sesi").getByLabel("Klinik", { exact: true }).selectOption({ label: seed.live.name });
    await sup.getByLabel("Tujuan", { exact: true }).fill(purpose);
    await sup.locator('#ajukan-sesi summary:has-text("Pengaturan klinik")').click();
    await sup.locator('#ajukan-sesi details[open] input[type="checkbox"]').first().check();
    await sup.route("**/vendor/api/console/support-open", async (r: P) => { await new Promise((go) => setTimeout(go, 1_500)); await r.continue(); });
    const send = sup.getByRole("button", { name: "Ajukan Sesi", exact: true });
    await send.click();
    await sup.locator('#ajukan-sesi button[type="submit"][aria-busy="true"]').waitFor();
    check("Ajukan Sesi: while it works the button keeps its words", (await send.innerText()).trim() === "Ajukan Sesi");
    const banner = sup.locator(`main:visible [data-support-session]`);
    await banner.waitFor();
    await sup.unroute("**/vendor/api/console/support-open");

    const ask = sup.getByRole("dialog", { name: `Perpanjang sesi ${seed.live.name}` }), end = sup.getByRole("dialog", { name: "Akhiri Sesi", exact: true });
    const menu = sup.getByRole("button", { name: `Aksi sesi ${seed.live.name}` }); // the one in view: of the table, or of the row of a phone
    const choose = async (name: string) => { await settle(sup); await menu.click(); await sup.getByRole("button", { name, exact: true }).and(sup.locator("[popover] button")).click(); };
    for (const w of [1440, 390]) {
      state = `support session ${w}`;
      await open(sup, "/vendor/sesi", w);
      for (const [name, box] of [["Perpanjang", ask], ["Akhiri Sesi", end]] as const) for (const how of ["Escape", "Batal"]) {
        await choose(name);
        await box.waitFor();
        if (how === "Escape") { await shoot(sup, `sesi-${name === "Perpanjang" ? "perpanjang" : "akhiri"}-${w}`); await sup.keyboard.press("Escape"); }
        else await box.getByRole("button", { name: "Batal" }).click();
        await box.waitFor({ state: "hidden" });
        check(`${state}: ${name}, ${how}: the menu's button has the focus again`, await focused(menu), await focusAt(sup));
      }
      // The database wants another reason than the purpose: a real refusal.
      await choose("Perpanjang");
      await ask.getByLabel("Alasan perpanjangan").fill(purpose);
      await ask.getByRole("button", { name: "Perpanjang Sesi" }).click();
      await ask.getByRole("alert").waitFor();
      check(`${state}: a refused reason stays typed in the open dialog`, (await ask.getByLabel("Alasan perpanjangan").inputValue()) === purpose);
    }
    await ask.getByLabel("Alasan perpanjangan").fill("Uji: pengaturan cabang kedua belum diperiksa");
    await ask.getByRole("button", { name: "Perpanjang Sesi" }).click();
    await ask.waitFor({ state: "detached" });
    await open(sup, "/vendor/sesi", 390);
    await menu.click();
    check("support session 390: extended once from the row of a phone, not offered again", (await sup.locator("[popover] button:visible").allInnerTexts()).join() === "Akhiri Sesi", await sup.locator("[popover] button:visible").allInnerTexts());
    await sup.keyboard.press("Escape");

    state = "banner";
    const stop = banner.getByRole("button", { name: "Akhiri Sesi" });
    await settle(sup);
    await stop.click();
    await end.waitFor();
    await sup.keyboard.press("Escape");
    await end.waitFor({ state: "hidden" });
    check("banner: Escape gives the focus back to its button", await focused(stop), await focusAt(sup));
    await settle(sup);
    await stop.click();
    await end.getByRole("button", { name: "Akhiri Sesi" }).click();
    await banner.waitFor({ state: "detached" });
    await sup.getByRole("heading", { name: "Sesi yang sudah berakhir" }).waitFor();
    check("banner: the session ends from its dialog", true);
  } catch (e) {
    error = `${state}: ${String(e).split("\n").slice(0, 3).join(" ")}`;
    process.exitCode = 1;
    for (const [i, p] of [po, sup].entries()) await p?.screenshot({ path: `${OUT}/stopped-${i}.png` }).catch(() => {});
  } finally {
    await browser.close();
    writeFileSync(`${OUT}/report.json`, JSON.stringify({ layout, flow, console: noise, error }, null, 2));
  }
}
