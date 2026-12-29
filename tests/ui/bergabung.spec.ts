// Joining (ACCOUNT-FLOWS 2): the Owner invites, copies the message, sends again; the invited person reads who invites, makes a password with the keyboard
// only, is signed in by itself and gets Mulai di Sini once. A role with an authenticator goes on to it. The same on the console for the team, without a
// CSP violation. A dead link has one answer with two ways on. Every page at 1920, 1440, 1180, 768 and 390 and with 200% text: no sideways scroll.
// Seed: tests/ui/seeds/bergabung.seed.ts — run: pnpm ui:run tests/ui/bergabung.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
// Against a clinic that already has signed-in accounts, seed.json carries `states` (files of saved sessions) instead of passwords.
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
  const BASE = process.env.BASE_URL!;
  const VENDOR = process.env.VENDOR_URL!;
  const OUT = process.argv[2] ?? "coverage/ui-runs/bergabung";
  mkdirSync(OUT, { recursive: true });
  const seed = JSON.parse(readFileSync(process.env.SEED ?? `${OUT}/seed.json`, "utf8")) as { password?: string; owner?: string; platform?: string; states?: { owner: string; platform: string } };
  const NEW = "sampan biru pulang petang 2027"; // synthetic
  const stamp = Date.now().toString(36);
  const word = [...stamp].map((c) => String.fromCharCode(97 + (c.charCodeAt(0) % 26))).join(""); // a name takes letters only
  const flow: [string, boolean][] = [], layout: Record<string, object> = {}, noise: string[] = [];
  const check = (what: string, ok: boolean) => { flow.push([what, ok]); console.log(ok ? "ok  " : "FAIL", what); };

  const totp = (secret: string) => {
    const bits = [...secret.replace(/\s/g, "").toUpperCase()].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
    const ctr = Buffer.alloc(8);
    ctr.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
    const m = createHmac("sha1", Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))).update(ctr).digest();
    return String((m.readUInt32BE(m[19] & 15) & 0x7fffffff) % 1e6).padStart(6, "0");
  };

  const browser = await chromium.launch();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Page = any;
  const person = async (state?: string): Promise<Page> => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: state, ...(state ? {} : { extraHTTPHeaders: { "x-real-ip": `203.0.113.${20 + (flow.length % 200)}` } }) });
    await c.addInitScript(`document.addEventListener("securitypolicyviolation", (e) => { console.error("CSP " + e.violatedDirective); });`);
    const p = await c.newPage();
    p.setDefaultTimeout(30_000);
    p.on("console", (m: { type(): string; text(): string }) => m.type() === "error" && !/caret-color|status of (4\d\d)|ERR_CONNECTION_RESET/.test(m.text()) && noise.push(m.text().slice(0, 200)));
    p.on("pageerror", (e: Error) => noise.push(`pageerror ${e.message.slice(0, 200)}`));
    return p;
  };
  const enrol = async (p: Page, password: string) => {
    await p.getByLabel("Kata sandi").fill(password);
    await p.getByRole("button", { name: "Lanjut" }).click();
    const secret = (await p.getByLabel("Kunci autentikator").textContent())!.trim();
    await p.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
    await p.getByRole("button", { name: "Aktifkan" }).click();
    await p.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click();
    await p.getByRole("button", { name: "Selesai" }).click();
  };
  const staff = async (who: "owner" | "platform") => {
    if (seed.states) return person(seed.states[who]);
    const p = await person();
    const host = who === "owner" ? BASE : `${VENDOR}/vendor`;
    await p.goto(`${host}/masuk`);
    await p.getByLabel("Email").fill(seed[who]!);
    await p.getByLabel("Kata sandi").fill(seed.password!);
    await p.getByRole("button", { name: "Masuk" }).click();
    await p.waitForURL(/aktifkan-2fa/);
    await enrol(p, seed.password!);
    await p.waitForURL((u: URL) => u.pathname !== "/" && !/aktifkan-2fa|masuk/.test(u.pathname));
    return p;
  };
  const measure = async (p: Page, name: string, only = "body") => {
    for (const [w, zoom] of [[1920, 1], [1440, 1], [1180, 1], [768, 1], [390, 1], [1440, 2], [390, 2]] as const) {
      await p.setViewportSize({ width: w, height: w === 390 ? 844 : 900 });
      // By script, not a style tag: the console's CSP refuses inline styles.
      await p.evaluate((z: number) => { document.documentElement.style.fontSize = z === 2 ? "200%" : ""; }, zoom);
      await p.waitForTimeout(250);
      const key = `${name}-${w}${zoom === 2 ? "-200" : ""}`;
      const overflow = await p.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth));
      layout[key] = { overflow, ...(await targets(p, only)) };
      if (overflow > 0) check(`${key}: no sideways scroll (${overflow})`, false);
      // Words broken into a column of letters: a fact narrower than about four letters of its own size (a line with an icon may show the icon alone on a phone).
      const squeezed = await p.evaluate(() => [...document.querySelectorAll("main dd, main dt, main p")].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && !e.querySelector("svg") && (e.textContent ?? "").trim().length > 8 && b.width < 4 * parseFloat(getComputedStyle(e).fontSize); }).map((e) => (e.textContent ?? "").slice(0, 30)));
      if (squeezed.length > 0) check(`${key}: text squeezed into letters (${squeezed.join(" | ")})`, false);
      await p.screenshot({ path: `${OUT}/${key}.png`, fullPage: true });
    }
    await p.evaluate(() => { document.documentElement.style.fontSize = ""; });
    await p.setViewportSize({ width: 1440, height: 900 });
  };
  const main = async (p: Page) => (await p.locator("main:visible").first().innerText()).replace(/\s+/g, " ") as string;
  const dead = async (link: string, ask: string, base: string, name: string) => {
    const p = await person();
    await p.goto(link);
    await p.getByText("Undangan ini tidak berlaku lagi.").waitFor();
    const t = await main(p);
    check(`${name}: a dead link says whom to ask`, t.includes(ask));
    check(`${name}: and gives Masuk first, then Butuh Bantuan`, (await p.getByRole("link", { name: "Masuk", exact: true }).getAttribute("href")) === (base === "/masuk" ? "/" : "/vendor") && (await p.getByRole("link", { name: "Butuh Bantuan" }).getAttribute("href")) === `${base}/bantuan`);
    await measure(p, `${name}-mati`);
    await p.context().close();
  };

  try {
    // 1. The Owner invites a front-desk person and a doctor.
    const o = await staff("owner");
    const invite = async (name: string, email: string, role: string) => {
      await o.goto(`${BASE}/staf?segmen=undangan`);
      await o.getByRole("button", { name: "Undang", exact: true }).click();
      const sheet = o.getByRole("dialog", { name: "Undang Staf" });
      await sheet.getByLabel("Nama").fill(name);
      await sheet.getByLabel("Email").fill(email);
      await sheet.getByRole("checkbox", { name: new RegExp(`^${role}`) }).check(); // its hint is part of the name
      const branch = sheet.getByRole("group", { name: /Cabang/ }).getByRole("checkbox").first();
      if (!(await branch.isChecked())) await branch.check();
      await sheet.getByRole("button", { name: "Buat Undangan" }).click();
      const link = await sheet.getByLabel("Tautan undangan").inputValue();
      check(`${role}: Salin Pesan and Salin Tautan`, (await sheet.getByRole("button", { name: "Salin Pesan" }).count()) === 1 && (await sheet.getByRole("button", { name: "Salin Tautan" }).count()) === 1);
      await o.screenshot({ path: `${OUT}/undang-${role.replace(/\W/g, "")}.png` });
      await o.keyboard.press("Escape");
      return link as string;
    };
    const fo = `dewi.${stamp}@klinik-sintetis.test`;
    const lost = await invite(`Dewi Gabung ${word}`, fo, "FO/Kasir");
    const dr = await invite(`dr. Sekar ${word}`, `sekar.${stamp}@klinik-sintetis.test`, "Dokter");
    await o.goto(`${BASE}/staf?segmen=undangan`);
    await measure(o, "daftar-undangan", "main");
    const row = o.getByRole("listitem").filter({ hasText: fo });
    await row.getByRole("button", { name: "Kirim Ulang" }).click();
    await row.getByRole("button", { name: "Ya, Kirim Ulang" }).click();
    const link = await row.getByLabel("Tautan undangan").inputValue();
    check("Kirim Ulang gives another link", link !== lost && /\/undangan#[A-Za-z0-9_-]{43}$/.test(link));
    await o.screenshot({ path: `${OUT}/kirim-ulang.png` });

    // 2. The lost link is dead; the new one tells who invites, for what and until when.
    await dead(lost, "minta undangan baru dari Owner atau Admin Pusat klinik Anda", "/masuk", "undangan");
    const p = await person();
    await p.goto(link);
    await p.getByText("Diundang oleh").waitFor();
    const t = await main(p);
    check("the invitation names person, role, branch, inviter and end", [`Dewi Gabung ${word}`, "FO/Kasir", "Cabang", "Berlaku sampai"].every((x) => t.includes(x)));
    check("no token in the address or the page", p.url() === `${BASE}/undangan` && !(await p.content()).includes(link.split("#")[1]));
    check("no authenticator steps for a role without one", !t.includes("Autentikator"));
    await measure(p, "undangan");

    // 3. Keyboard only: too short, not the same, then right.
    await p.getByLabel("Kata sandi baru", { exact: true }).focus();
    await p.keyboard.type("pendek");
    check("the line counts while typing", (await main(p)).includes("Masih kurang 9 karakter"));
    await p.keyboard.press("Enter");
    check("too short is said and what was typed stays", (await p.locator("form [role=alert]").innerText()).includes("minimal 15") && (await p.getByLabel("Kata sandi baru", { exact: true }).inputValue()) === "pendek");
    await p.keyboard.press("ControlOrMeta+a");
    await p.keyboard.type(NEW);
    check("long enough is said", (await main(p)).includes("Panjangnya cukup"));
    await p.keyboard.press("Tab"); // the eye button
    check("the eye button is next", (await p.evaluate(() => document.activeElement?.getAttribute("aria-label"))) === "Tampilkan karakter");
    await p.keyboard.press("Tab");
    await p.keyboard.type(`${NEW}x`);
    // Two sends within one task of the page are one press (ui/one-send.ts), and typing by script can be that fast: let the page's timers run first.
    const breath = () => p.evaluate(() => new Promise<void>((done) => setTimeout(done)));
    await breath();
    await p.keyboard.press("Enter");
    check("two different passwords are said", (await p.locator("form [role=alert]").innerText()).includes("tidak sama"));
    await p.keyboard.press("Backspace");
    await breath();
    await p.keyboard.press("Enter");

    // 4. Signed in by itself, the first minute once.
    await p.waitForURL(`${BASE}/saya/mulai`);
    await p.getByRole("heading", { name: "Mulai di Sini" }).waitFor();
    const first = await main(p);
    check("Mulai di Sini names the role and three pages", ["FO/Kasir", "Hari Ini", "Kasir", "Buka Hari Ini"].every((x) => first.includes(x)));
    await measure(p, "mulai", "main");
    await p.goto(`${BASE}/`);
    await p.waitForURL(`${BASE}/hari-ini`);
    check("the next start opens the usual page", true);
    await dead(link, "minta undangan baru dari Owner atau Admin Pusat klinik Anda", "/masuk", "undangan-terpakai");

    // 4b. The invitation is accepted, but the answer gets lost: the person still gets in, and only once. The same link in another tab, with another
    //     password, gets the notice in place of the form. A second link pasted while the first one is sent keeps the page.
    const cut = await invite(`Laras ${word}`, `laras.${stamp}@klinik-sintetis.test`, "FO/Kasir");
    const [l, l2] = [await person(), await person()];
    for (const x of [l, l2]) { await x.goto(cut); await x.getByText("Diundang oleh").waitFor(); await x.getByLabel("Kata sandi baru", { exact: true }).fill(x === l ? NEW : `${NEW} lain`); await x.getByLabel("Ulangi kata sandi").fill(x === l ? NEW : `${NEW} lain`); }
    let sends = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const once = async (r: any, first: (r: any) => Promise<void>) => (r.request().method() === "POST" && sends++ === 0 ? first(r) : r.continue());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await l.route("**/undangan", (r: any) => once(r, async () => { await r.fetch(); await r.abort("connectionreset"); }));
    await l.getByRole("button", { name: "Terima Undangan" }).click();
    await l.waitForURL(`${BASE}/saya/mulai`);
    check("an accept whose answer got lost still signs in", sends > 1);
    await l2.getByRole("button", { name: "Terima Undangan" }).click();
    await l2.getByRole("link", { name: "Butuh Bantuan" }).waitFor();
    check("a link used meanwhile: the notice, no form left", (await l2.locator("form").count()) === 0);
    const one = await invite(`Asa ${word}`, `asa.${stamp}@klinik-sintetis.test`, "FO/Kasir");
    const two = await invite(`Beni ${word}`, `beni.${stamp}@klinik-sintetis.test`, "FO/Kasir");
    const sw = await person();
    await sw.goto(one);
    await sw.getByText(`Asa ${word}`).waitFor();
    await sw.getByLabel("Kata sandi baru", { exact: true }).fill(NEW);
    await sw.getByLabel("Ulangi kata sandi").fill(NEW);
    sends = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await sw.route("**/undangan", (r: any) => once(r, async () => { const res = await r.fetch(); await new Promise((z) => setTimeout(z, 3000)); await r.fulfill({ response: res }); }));
    await sw.getByRole("button", { name: "Terima Undangan" }).click();
    await sw.waitForTimeout(300);
    await sw.evaluate((h: string) => { location.hash = h; }, two.split("#")[1]);
    await sw.getByText(`Beni ${word}`).waitFor();
    await sw.waitForTimeout(2500);
    check("a second link pasted meanwhile keeps the page", sw.url() === `${BASE}/undangan` && (await main(sw)).includes(`Beni ${word}`) && (await sw.getByRole("button", { name: "Terima Undangan" }).count()) === 1);

    // 5. A doctor goes on to the authenticator.
    const d = await person();
    await d.goto(dr);
    await d.getByText("Diundang oleh").waitFor();
    check("a doctor sees the three steps first", (await main(d)).includes("Kode cadangan"));
    await measure(d, "undangan-dokter");
    await d.getByLabel("Kata sandi baru", { exact: true }).fill(NEW);
    await d.getByLabel("Ulangi kata sandi").fill(NEW);
    await d.getByRole("button", { name: "Terima Undangan" }).click();
    await d.waitForURL(`${BASE}/aktifkan-2fa`);
    await enrol(d, NEW);
    await d.waitForURL(`${BASE}/saya/mulai`);
    await d.getByRole("heading", { name: "Mulai di Sini" }).waitFor();
    check("after the authenticator the doctor gets Mulai di Sini", (await main(d)).includes("Antrean Dokter"));

    // 6. The team: the same on the console host.
    const v = await staff("platform");
    await v.goto(`${VENDOR}/vendor/tim`);
    await v.getByRole("button", { name: "Undang Anggota" }).click();
    await v.getByLabel("Nama lengkap").fill(`Sari Gabung ${word}`);
    const team = `sari.${stamp}@vendor-sintetis.test`;
    await v.getByLabel("Email", { exact: true }).fill(team);
    const second = seed.states ? "Penyiapan Klinik" : "Pemilik Platform"; // step 8 needs a second Pemilik Platform; a shared clinic gets none
    await v.getByRole("checkbox", { name: new RegExp(`^${second}`) }).check();
    await v.getByRole("button", { name: "Buat Undangan" }).click();
    const old = (await v.getByLabel("Tautan undangan tim").innerText()).trim();
    check("console: Salin Pesan", (await v.getByRole("button", { name: "Salin Pesan" }).count()) === 1);
    await v.goto(`${VENDOR}/vendor/tim`);
    const open = v.getByRole("list", { name: "Undangan terbuka" }).getByRole("listitem").filter({ hasText: team });
    await open.getByRole("button", { name: "Kirim Ulang" }).click();
    await open.getByRole("dialog", { name: "Kirim Ulang" }).getByRole("button", { name: "Kirim Ulang" }).click();
    const fresh = (await v.getByLabel("Tautan undangan tim").innerText()).trim();
    check("console: Kirim Ulang gives another link", fresh !== old && /\/vendor\/undangan#[A-Za-z0-9_-]{43}$/.test(fresh));
    await measure(v, "tim-tautan", "main");
    await dead(old, "minta undangan baru dari Pemilik Platform", "/vendor/masuk", "undangan-tim");
    const s = await person();
    await s.goto(fresh);
    await s.getByText("Diundang oleh").waitFor();
    const team2 = await main(s);
    check("the console invitation names role, end and the three steps", [second, "Berlaku sampai", "Kode cadangan"].every((x) => team2.includes(x)));
    await measure(s, "undangan-tim");
    await s.getByLabel("Kata sandi baru", { exact: true }).fill(NEW);
    await s.getByLabel("Ulangi kata sandi").fill(NEW);
    await s.getByRole("button", { name: "Terima Undangan" }).click();
    await s.waitForURL(`${VENDOR}/vendor/aktifkan-2fa`);
    check("console: signed in by itself, on to the authenticator", true);

    // 7. Recovery pages: a link nobody made has the one neutral answer on both hosts; the console's own pages open.
    for (const [host, base, name] of [[BASE, "/masuk", "pulihkan"], [`${VENDOR}/vendor`, "/vendor/masuk", "pulihkan-tim"]] as const) {
      const r = await person();
      await r.goto(`${host}${base === "/masuk" ? "/masuk" : ""}/pulihkan#${"A".repeat(43)}`);
      await r.getByText("Tautan pemulihan ini tidak berlaku lagi.").waitFor();
      check(`${name}: neutral answer`, (await main(r)).includes("Minta tautan baru dari orang yang memberikannya."));
      await measure(r, name);
      await r.context().close();
    }
    for (const [path, name] of [["/vendor/pemulihan", "pemulihan"], ["/vendor/pemulihan/ajukan?klinik=tim", "pemulihan-ajukan"]] as const) {
      await v.goto(`${VENDOR}${path}`);
      await v.getByRole("heading", { level: 1 }).first().waitFor(); await loaded(v);
      await measure(v, name, "main");
    }

    // 8. Console recovery (0415): one Pemilik Platform asks after the identity check, the other approves and gives the link, the Owner uses it once.
    if (!seed.states) {
      await enrol(s, NEW);
      await s.waitForURL((u: URL) => u.pathname !== "/" && !/aktifkan-2fa|masuk/.test(u.pathname));
      await v.goto(`${VENDOR}/vendor/pemulihan/ajukan`);
      await v.getByLabel("Akun dari").selectOption({ label: "PT Klinik Gabung Sintetis" });
      await v.getByRole("button", { name: "Lanjut" }).click();
      const ask = v.getByRole("form", { name: "Pemeriksaan identitas" });
      await ask.getByLabel("Dihubungi lewat").selectOption("phone");
      await ask.getByLabel("Wajah dan KTP dilihat lewat").selectOption("video");
      await ask.getByRole("checkbox").check();
      await ask.getByLabel("Catatan pemeriksaan").fill("Ditelepon balik ke nomor di kontrak, lalu panggilan video");
      await ask.getByRole("button", { name: "Ajukan ke Pemilik Platform" }).click();
      await v.waitForURL(`${VENDOR}/vendor/pemulihan`);
      await v.getByText("Anda yang mengajukan. Menunggu Pemilik Platform lain.").waitFor();
      check("the asker cannot approve", (await v.getByRole("button", { name: "Setujui dan Buat Tautan" }).count()) === 0);
      await measure(v, "pemulihan-menunggu", "main");
      await s.goto(`${VENDOR}/vendor/pemulihan`);
      const other = () => s.getByRole("link", { name: "Ajukan Pemulihan" }).evaluate((e: Element) => getComputedStyle(e).backgroundColor);
      const filled = await other();
      await s.getByRole("button", { name: "Setujui dan Buat Tautan" }).click();
      await s.getByRole("group", { name: "Setujui dan Buat Tautan" }).getByRole("button", { name: "Setujui dan Buat Tautan" }).click();
      const back = (await s.getByLabel("Tautan pemulihan").innerText()).trim();
      await s.waitForTimeout(400); // its colour changes in a transition
      check("while the link stands open, Ajukan Pemulihan is a plain button", (await other()) !== filled);
      check("the other Pemilik Platform gets the link of the clinic's host", back.startsWith(`${BASE}/masuk/pulihkan#`));
      await measure(s, "pemulihan-tautan", "main");
      const r = await person();
      await r.goto(back);
      await r.getByLabel("Kata sandi baru", { exact: true }).fill(NEW);
      await measure(r, "pulihkan-terbuka");
      await r.getByLabel("Ulangi kata sandi").fill(NEW);
      await r.getByRole("button", { name: "Simpan Kata Sandi" }).click();
      await r.waitForURL((u: URL) => u.pathname !== "/" && u.pathname !== "/masuk/pulihkan");
      await r.screenshot({ path: `${OUT}/setelah-pulih.png` });
      await o.goto(`${BASE}/staf`);
      await o.waitForURL(/\/masuk/);
      check("the Owner's old session has ended", true);
      const again = await person();
      await again.goto(back);
      await again.getByText("Tautan pemulihan ini tidak berlaku lagi.").waitFor();
      check("the link works once", true);
      await s.goto(`${VENDOR}/vendor/pemulihan`);
      const rows = s.getByRole("list", { name: "Riwayat pemulihan akses" }), table = s.getByRole("table", { name: "Riwayat pemulihan akses" });
      await table.waitFor();
      check("the used recovery is in the history as a table row", (await table.locator("tr:is([data-recovery], :has([data-recovery]))").count()) === 1 && !(await rows.isVisible()));
      await s.setViewportSize({ width: 390, height: 844 });
      await rows.waitFor();
      check("and on a phone as a row of a list", (await rows.getByRole("listitem").count()) === 1 && !(await table.isVisible()));
      await measure(s, "pemulihan-riwayat", "main");
    }
  } catch (e) {
    check(`stopped: ${String(e).split("\n")[0].slice(0, 300)}`, false);
    for (const [i, c] of browser.contexts().entries()) for (const [j, q] of c.pages().entries()) await q.screenshot({ path: `${OUT}/stopped-${i}-${j}.png` }).catch(() => {});
  } finally {
    await browser.close();
  }
  check(`no console error and no CSP violation${noise.length ? `: ${noise.slice(0, 5).join(" | ")}` : ""}`, noise.length === 0);
  writeFileSync(`${OUT}/report.json`, JSON.stringify({ flow, layout, console: noise }, null, 1));
  if (flow.some(([, ok]) => !ok)) process.exitCode = 1;
}
