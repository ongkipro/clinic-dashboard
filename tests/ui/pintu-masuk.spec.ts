// The ways in and back, in a real browser (ACCOUNT-FLOWS.md): sign-in with its refusals, the wanted page, the authenticator in three steps with a
// mouse and on one phone, a new phone with a recovery code, an ended session signed in again over the open page, change of person, the first
// branch of the day, the help pages of both hosts, and the layout at five widths, 200 % text, a low phone and with the keyboard alone.
// Seed: tests/ui/seeds/pintu-masuk.seed.ts — run: pnpm ui:run tests/ui/pintu-masuk.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { loaded } from "./support/loaded.ts";
import { targets } from "./support/layout.ts";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

function totp(secret: string): string {
  const bits = [...secret.toUpperCase()].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const ctr = Buffer.alloc(8);
  ctr.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const m = createHmac("sha1", Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))).update(ctr).digest();
  const o = m[19] & 15;
  return String((m.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0");
}

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const BASE = process.env.BASE_URL!;
  const VENDOR = process.env.VENDOR_URL!;
  const OUT = process.argv[2];
  const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string; staffId: string; name: string }> };
  mkdirSync(OUT, { recursive: true });
  const report = { layout: {} as Record<string, object>, flow: [] as [string, unknown][], console: [] as string[] };
  const { flow, layout } = report;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- playwright-core is loaded from a path, without types
  type P = any;
  const browser: P = await chromium.launch();
  let ip = 10; // each browser its own address: three sign-ins in ten seconds from one are the limit
  const open = async (opts: object = {}): Promise<P> => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": `203.0.113.${ip++}` }, ...opts });
    const p = await ctx.newPage();
    p.setDefaultTimeout(20_000);
    // Every refused password, code or session is answered 400 or 401, another person on the cover 409, and the browser logs that.
    p.on("console", (m: P) => m.type() === "error" && !/status of 40[0139]|caret-color|ERR_FAILED/.test(m.text()) && report.console.push(`${new URL(p.url()).pathname} ${m.text().slice(0, 200)}`));
    return p;
  };
  const alert = (p: P, text: string) => p.getByRole("alert").filter({ hasText: text }).waitFor();
  const at = (p: P) => new URL(p.url()).pathname + new URL(p.url()).search;
  const active = (p: P) => p.evaluate(() => document.activeElement?.getAttribute("name"));
  const signIn = async (p: P, who: string, password = seed.password) => {
    await p.getByLabel("Email").fill(seed.people[who].email);
    await p.getByLabel("Kata sandi", { exact: true }).fill(password);
    await p.keyboard.press("Enter");
  };
  const text = (x: string) => new RegExp(x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

  try {
    // 1. An old bookmark, three wrong passwords, then the page that was wanted.
    {
      const p = await open();
      await p.goto(`${BASE}/pasien?q=sari`);
      await p.waitForURL(`${BASE}/masuk`); // the wanted address left the bar
      flow.push(["the first field has the focus", (await active(p)) === "email"]);
      for (let i = 1; i <= 3; i++) {
        await signIn(p, "fo", "salah sekali kata sandinya");
        await alert(p, "Email atau kata sandi salah.");
        await p.waitForFunction(() => (document.querySelector("[name=password]") as HTMLInputElement).value === "");
        flow.push([`wrong password ${i}: address kept, focus in the empty password, help ${i < 3 ? "not yet" : "shown"}`,
          (await p.getByLabel("Email").inputValue()) === seed.people.fo.email && (await active(p)) === "password" && (await p.getByText("Masih belum bisa?").count()) === (i < 3 ? 0 : 1)]);
        if (i === 3) await p.screenshot({ path: `${OUT}/masuk-salah-1440.png` });
        await p.waitForTimeout(4_000);
      }
      await p.locator("[name=password]").evaluate((el: HTMLElement) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "A", bubbles: true, modifierCapsLock: true })));
      flow.push(["Caps Lock is said", await p.getByText("Caps Lock menyala").waitFor().then(() => true, () => false)]);
      await p.getByRole("button", { name: "Tampilkan karakter" }).click();
      flow.push(["the password can be shown", (await p.locator("[name=password]").getAttribute("type")) === "text"]);
      await p.waitForTimeout(6_000);
      await signIn(p, "fo");
      await p.waitForURL(`${BASE}/pasien?q=sari`);
      flow.push(["after the sign-in: the wanted page", at(p)]);

      // 2. The session ends while a form is open: signed in again on the cover, and the text is still there.
      await p.goto(`${BASE}/pasien/baru`, { waitUntil: "networkidle" });
      const typed = async (value: string) => {
        await p.getByRole("button", { name: "Isi Data Pasien Baru" }).click();
        await p.getByLabel("Nama lengkap", { exact: true }).fill(value);
      };
      await typed("Rina Kartika");
      const end = () => p.evaluate(() => fetch("/api/auth/sign-out", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.status));
      const cover = p.getByRole("dialog", { name: "Sesi Anda sudah berakhir" });
      const covered = async () => {
        flow.push(["the session ended elsewhere", (await end()) === 200]);
        await p.waitForTimeout(16_000); // the page reports input at most every 15 s
        await p.keyboard.press("Shift");
        await cover.waitFor();
      };
      await covered();
      await p.screenshot({ path: `${OUT}/sesi-berakhir-1440.png` });
      await cover.getByLabel("Email").fill(seed.people.fo.email);
      await cover.getByLabel("Kata sandi", { exact: true }).fill(seed.password);
      await p.keyboard.press("Enter");
      await cover.waitFor({ state: "detached" });
      flow.push(["signed in on the cover: same page, same text", at(p) === "/pasien/baru" && (await p.getByLabel("Nama lengkap", { exact: true }).inputValue()) === "Rina Kartika"]);

      // 3. Change of person: asked first while text would be lost.
      await covered();
      await cover.getByRole("button", { name: "Keluar dan masuk sebagai pengguna lain" }).click();
      flow.push(["leaving asks about the unsaved text", await cover.getByText("belum disimpan dan akan hilang").waitFor().then(() => true, () => false)]);
      await cover.getByRole("button", { name: "Kembali" }).click();
      await cover.getByLabel("Email").fill(seed.people.fo2.email);
      await cover.getByLabel("Kata sandi", { exact: true }).fill(seed.password);
      await Promise.all([p.waitForEvent("load"), p.keyboard.press("Enter")]);
      await p.locator("main:visible h1").first().waitFor();
      await loaded(p);
      flow.push(["another person does not land on the address of the first", at(p) !== "/pasien/baru" && at(p)]);
      flow.push(["another person never gets the page of the first", !(await p.locator("body").innerText()).includes("Rina Kartika") && (await p.getByLabel("Nama lengkap", { exact: true }).inputValue().catch(() => "")) !== "Rina Kartika"]);
      await p.goto(`${BASE}/pasien`);
      await p.evaluate(() => fetch("/api/auth/sign-out", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
      await p.goto(`${BASE}/masuk`);
      await p.waitForTimeout(8_000);
      await signIn(p, "fo");
      await p.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`));
      flow.push(["the first person starts at the own home, not at the page of the second", at(p) !== "/pasien" && at(p)]);
      await p.context().close();
    }

    // 4. The authenticator in three steps, with a mouse.
    let codes: string[] = [];
    let secret = "";
    {
      const p = await open({ acceptDownloads: true });
      await p.goto(`${BASE}/masuk`);
      await signIn(p, "fin");
      await p.waitForURL(`${BASE}/aktifkan-2fa`);
      await p.getByLabel("Kata sandi", { exact: true }).fill(seed.password);
      await p.keyboard.press("Enter");
      secret = (await p.getByLabel("Kunci autentikator").innerText()).trim();
      flow.push(["with a mouse the QR code stands open", await p.getByRole("img", { name: "Kode QR autentikator" }).isVisible()]);
      await p.screenshot({ path: `${OUT}/autentikator-1440.png` });
      for (let i = 0; i < 2; i++) {
        await p.getByLabel("Masukkan kode 6 digit").fill("000000");
        await p.keyboard.press("Enter");
        await alert(p, "Kode tidak cocok.");
        await p.waitForFunction(() => (document.querySelector("[name=code]") as HTMLInputElement).value === "");
      }
      flow.push(["the second wrong code names the reloaded page", await p.getByText("Hapus KlinikMu yang lama").isVisible()]);
      await p.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
      await p.keyboard.press("Enter");
      const list = p.getByRole("list", { name: "Kode cadangan" }).locator("li");
      await list.first().waitFor();
      codes = await list.allInnerTexts();
      flow.push(["ten recovery codes", codes.length === 10]);
      const [file] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: "Unduh Kode" }).click()]);
      const saved = readFileSync(await file.path(), "utf8");
      flow.push(["the file holds every code", codes.every((c) => saved.includes(c)) && file.suggestedFilename()]);
      await p.getByRole("button", { name: "Selesai" }).click();
      await alert(p, "Centang dulu bahwa kode sudah Anda simpan.");
      await p.screenshot({ path: `${OUT}/kode-cadangan-1440.png` });
      await p.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click();
      await p.getByRole("button", { name: "Selesai" }).click();
      await p.waitForURL(new RegExp(`^${BASE}/(?!masuk|aktifkan-2fa)[^?#]`));
      flow.push(["enrolled and at home", at(p)]);
      await p.context().close();
    }

    // 5. The phone is gone: in with a recovery code, then a new authenticator, all on the new phone.
    {
      const p = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
      await p.goto(`${BASE}/masuk`);
      await signIn(p, "fin");
      await p.waitForURL(`${BASE}/verifikasi`);
      await p.getByRole("button", { name: "Pakai kode cadangan" }).click();
      await p.getByLabel("Kode cadangan").fill("aaaaa-aaaaa");
      await p.keyboard.press("Enter");
      await alert(p, "Kode cadangan tidak cocok atau sudah pernah dipakai.");
      await p.getByLabel("Kode cadangan").fill(codes[0].replace("-", " "));
      await p.keyboard.press("Enter");
      await p.waitForURL(`${BASE}/masuk/autentikator-baru`);
      await p.getByRole("button", { name: "Pasang Sekarang" }).click();
      const again = async (password: string, code: string) => {
        await p.getByLabel("Kata sandi", { exact: true }).fill(password);
        await p.getByLabel("Kode cadangan yang belum dipakai").fill(code);
        await p.getByRole("button", { name: "Lanjut" }).click();
      };
      await again(seed.password, codes[0]);
      await alert(p, "sudah pernah dipakai");
      await again("salah sekali kata sandinya", codes[1]);
      await alert(p, "Kata sandi salah.");
      // The server turns the old authenticator off and the answer is lost: the same step again goes on.
      await p.waitForTimeout(10_500); // three calls in ten seconds are the limit of this step
      let lost = 0;
      await p.route("**/two-factor/disable", async (r: P) => (lost++ ? r.continue() : (await r.fetch(), r.abort())));
      await again(seed.password, codes[1]); // the mistyped password did not cost the code
      await alert(p, "Koneksi terputus.");
      await again(seed.password, codes[1]);
      await p.getByLabel("Kunci autentikator").waitFor();
      flow.push(["a lost answer while the old authenticator goes off: the second try goes on", lost === 2]);
      await p.reload(); // cut off halfway: the old authenticator is off, so no second recovery code is asked for
      await p.getByText("Autentikator lama sudah tidak berlaku.").waitFor();
      flow.push(["cut off halfway: only the password is asked for", (await p.getByLabel("Kode cadangan yang belum dipakai").count()) === 0]);
      await p.getByLabel("Kata sandi", { exact: true }).fill(seed.password);
      await p.getByRole("button", { name: "Lanjut" }).click();
      const fresh = (await p.getByLabel("Kunci autentikator").innerText()).trim();
      flow.push(["a new key", fresh !== secret && fresh.length >= 16]);
      flow.push(["on the phone itself: the app and the key first, the QR code behind a word", (await p.getByRole("link", { name: "Buka Aplikasi Autentikator" }).getAttribute("href"))!.startsWith("otpauth://") && !(await p.getByRole("img", { name: "Kode QR autentikator" }).isVisible())]);
      await p.screenshot({ path: `${OUT}/autentikator-390.png`, fullPage: true });
      await p.getByLabel("Masukkan kode 6 digit").fill(totp(fresh));
      await p.getByRole("button", { name: "Aktifkan" }).click();
      await p.getByRole("checkbox", { name: "Kode sudah saya simpan" }).waitFor();
      let asked = false;
      p.once("dialog", (d: P) => { asked = d.type() === "beforeunload"; void d.accept(); });
      await p.reload();
      flow.push(["leaving the codes unsaved is asked first", asked]);
      await p.goto(`${BASE}/aktifkan-2fa`);
      await p.getByText("Autentikator sudah aktif").waitFor();
      flow.push(["the setup page opened again leads to new codes", (await p.getByRole("link", { name: "Buat Kode Cadangan Baru" }).getAttribute("href")) === "/saya/keamanan"]);
      await p.screenshot({ path: `${OUT}/sudah-aktif-390.png`, fullPage: true });
      await p.getByRole("link", { name: "Lanjut" }).click();
      await p.waitForURL(new RegExp(`^${BASE}/(?!masuk|aktifkan-2fa)[^?#]`));
      flow.push(["the new phone is in", at(p)]);
      const q = await open();
      await q.goto(`${BASE}/masuk`);
      await signIn(q, "fin");
      await q.waitForURL(`${BASE}/verifikasi`);
      await q.getByLabel("Kode 6 digit").fill(totp(secret));
      await q.keyboard.press("Enter");
      await alert(q, "Kode tidak cocok.");
      flow.push(["the old authenticator is dead", true]);
      await q.context().clearCookies();
      await q.getByLabel("Kode 6 digit").fill(totp(fresh));
      await q.keyboard.press("Enter");
      await alert(q, "Waktu untuk memasukkan kode sudah habis.");
      flow.push(["a code that came too late leads back to the password", (await q.getByRole("link", { name: "Masuk lagi" }).getAttribute("href")) === "/masuk"]);
      await p.context().close();
      await q.context().close();
    }

    // 6. Two branches, a device without a choice: asked once, then the wanted page; not asked again.
    {
      const p = await open();
      await p.goto(`${BASE}/pasien`);
      await p.waitForURL(`${BASE}/masuk`);
      await signIn(p, "dua");
      await p.waitForURL(`${BASE}/saya/cabang?mulai=1`);
      await p.getByRole("heading", { name: "Anda bertugas di cabang mana?" }).waitFor();
      await p.screenshot({ path: `${OUT}/cabang-1440.png` });
      await p.getByRole("button", { name: text("Cabang Bintaro") }).last().click();
      await p.waitForURL(`${BASE}/pasien`);
      flow.push(["after the choice: the wanted page", at(p)]);
      await p.evaluate(() => fetch("/api/auth/sign-out", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
      await p.goto(`${BASE}/masuk`);
      await signIn(p, "dua");
      await p.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`));
      flow.push(["the device remembers the branch", !at(p).startsWith("/saya/cabang") && at(p)]);
      await p.context().close();
    }

    // 6b. The question passed over, then the session ends over a form: the text the cover promises to keep is there.
    {
      const p = await open();
      await p.goto(`${BASE}/masuk`);
      await signIn(p, "dua");
      await p.waitForURL(`${BASE}/saya/cabang?mulai=1`);
      await p.goto(`${BASE}/pasien/baru`, { waitUntil: "networkidle" });
      await p.getByRole("button", { name: "Isi Data Pasien Baru" }).click();
      const field = p.getByLabel("Nama lengkap", { exact: true });
      await field.fill("Rina Kartika");
      await p.evaluate(() => fetch("/api/auth/sign-out", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
      await p.waitForTimeout(16_000); // the page reports input at most every 15 s
      await p.keyboard.press("Shift");
      const cover = p.getByRole("dialog", { name: "Sesi Anda sudah berakhir" });
      await cover.getByLabel("Email").fill(seed.people.dua.email);
      await cover.getByLabel("Kata sandi", { exact: true }).fill(seed.password);
      await p.keyboard.press("Enter");
      await cover.waitFor({ state: "detached" });
      await p.waitForTimeout(2_000);
      flow.push(["no branch chosen on this device: same page, same text", at(p) === "/pasien/baru" && (await field.inputValue()) === "Rina Kartika"]);
      await p.context().close();
    }

    // 7. Help, with the keyboard alone: every case opens with Enter, and the way back is a link.
    for (const [name, url] of [["bantuan", `${BASE}/masuk/bantuan`], ["konsol-bantuan", `${VENDOR}/vendor/masuk/bantuan`]] as const) {
      const p = await open();
      await p.goto(url);
      const cases = await p.locator("main:visible details").count();
      const opened = new Set<string>();
      for (let i = 0; i < 40 && opened.size < cases; i++) {
        await p.keyboard.press("Tab");
        const id = await p.evaluate(() => (document.activeElement?.tagName === "SUMMARY" ? document.activeElement.parentElement!.id : ""));
        if (!id) continue;
        if (!(await p.locator(`#${id}`).evaluate((d: HTMLDetailsElement) => d.open))) await p.keyboard.press("Enter");
        if (await p.locator(`#${id}`).evaluate((d: HTMLDetailsElement) => d.open)) opened.add(id);
      }
      flow.push([`${name}: all ${cases} cases open by keyboard`, cases >= 3 && opened.size === cases]);
      await p.getByRole("link", { name: "Kembali ke halaman Masuk" }).click();
      await p.getByRole("heading", { name: "Masuk", exact: true }).waitFor();
      await p.context().close();
    }

    // A clinic on hold (E10): its pages open and one line says so.
    {
      const p = await open();
      await p.goto(`${BASE}/masuk`);
      await signIn(p, "suspended");
      await p.waitForURL((u: URL) => u.pathname !== "/" && u.pathname !== "/masuk");
      await p.locator("main:visible h1").first().waitFor();
      await loaded(p);
      await p.screenshot({ path: `${OUT}/klinik-suspended-1440.png` });
      flow.push([`a suspended clinic: ${at(p)}, ${(await p.locator("main:visible h1").first().innerText()).trim()}`, await p.locator("[data-held=suspended]").isVisible()]);
      await p.context().close();
    }
    // A closed clinic opens for nobody (0458): the same page as for an account without a role, at a page of the clinic too, with the way out.
    {
      const p = await open();
      await p.goto(`${BASE}/masuk`);
      await signIn(p, "closed");
      const none = p.locator("main:visible").getByRole("heading", { name: "Akun Anda belum terhubung ke klinik" });
      await none.waitFor();
      await p.screenshot({ path: `${OUT}/klinik-closed-1440.png` });
      await p.goto(`${BASE}/pasien`);
      await none.waitFor();
      flow.push(["a closed clinic: no page opens and its name is not said", !(await p.content()).includes("Klinik Berhenti")]);
      await p.getByText("Keluar", { exact: true }).click();
      await p.waitForURL(new RegExp(`^${BASE}/masuk`));
      flow.push(["a closed clinic: the way out", true]);
      await p.context().close();
    }

    // 8. Layout: five widths, 200 % text, and a phone with little height.
    const p = await open();
    const screens = { masuk: `${BASE}/masuk`, bantuan: `${BASE}/masuk/bantuan`, "konsol-masuk": `${VENDOR}/vendor/masuk`, "konsol-bantuan": `${VENDOR}/vendor/masuk/bantuan` };
    for (const [name, url] of Object.entries(screens)) {
      for (const width of [390, 768, 1180, 1440, 1920]) {
        for (const zoom of [1, 2]) {
          await p.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          await p.goto(url);
          await p.locator("main:visible h1").waitFor();
          await loaded(p);
          // Through the style sheet object: the console's CSP refuses an inline style.
          if (zoom === 2) await p.evaluate(() => { const c = new CSSStyleSheet(); c.replaceSync("html { font-size: 200% !important; }"); document.adoptedStyleSheets = [c]; });
          const key = `${name}@${width}${zoom === 2 ? "@200%" : ""}`;
          layout[key] = { overflowX: await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.offsetWidth), ...(await targets(p)) };
          await p.screenshot({ path: `${OUT}/${name}-${width}${zoom === 2 ? "-200" : ""}.png`, fullPage: true });
        }
      }
    }
    await p.setViewportSize({ width: 390, height: 620 });
    await p.goto(screens.masuk);
    flow.push(["a low phone shows the button without scrolling", await p.getByRole("button", { name: "Masuk", exact: true }).evaluate((b: HTMLElement) => b.getBoundingClientRect().bottom <= innerHeight)]);
    await p.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
    await p.screenshot({ path: `${OUT}/masuk-forced-390.png` });
  } catch (e) {
    flow.push([`stopped: ${String(e).split("\n")[0].slice(0, 300)}`, false]);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
  const bad = flow.filter(([, ok]) => !ok).map(([what]) => what);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the shape is support/layout.ts Targets
  for (const [k, m] of Object.entries(layout) as [string, any][]) if (m.overflowX > 0 || m.under.length || m.touch?.under.length || m.unnamed) bad.push(`${k}: ${JSON.stringify(m).slice(0, 300)}`);
  bad.push(...report.console);
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  console.log(bad.length ? `BAD\n${bad.join("\n")}` : `ok: ${flow.length} steps, ${Object.keys(layout).length} layouts`);
  if (bad.length) process.exitCode = 1;
}
