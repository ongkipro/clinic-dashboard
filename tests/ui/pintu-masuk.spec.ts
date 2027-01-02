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
      await p.waitForFunction(() => document.querySelector("[data-pose]")?.getAttribute("data-pose") === "email");
      await p.screenshot({ path: `${OUT}/verifikasi-390.png` });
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
      flow.push(["the reception answers the code page too", (await q.locator("[data-pose]").getAttribute("data-pose")) === "refused"]);
      await q.screenshot({ path: `${OUT}/verifikasi-salah-1440.png` });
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

    // 8. The reception answers: states, covering hands, reduced motion, folded 390x480, touch label gaps, keyboard skip.
    {
      const moodOf = (page: P) => page.locator("[data-pose]").getAttribute("data-pose");
      const armOverlap = (page: P) =>
        page.evaluate(() => {
          const hit = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
          const eyes = document.querySelector("[data-part='eyes']")!.getBoundingClientRect();
          const armL = document.querySelector("[data-part='armL']")!.getBoundingClientRect();
          const armR = document.querySelector("[data-part='armR']")!.getBoundingClientRect();
          return { left: hit(armL, eyes), right: hit(armR, eyes) };
        });

      const p = await open();
      await p.goto(`${BASE}/masuk`);
      await p.waitForFunction(() => document.querySelector("[data-pose]")?.getAttribute("data-pose") === "email");
      const inEmail = await armOverlap(p);
      flow.push(["the reception answers: autofocus opens in email with hands down", !inEmail.left && !inEmail.right]);

      // Clicking outside the form returns to idle.
      await p.getByRole("heading", { name: "Masuk", exact: true }).click();
      flow.push(["the reception answers: leaving the form sets idle", (await moodOf(p)) === "idle"]);

      // Idle: the eyes follow the pointer. A press on the lamp is play: it lights and takes no focus.
      const gaze = () => p.locator("[data-pose]").evaluate((el: HTMLElement) => Number(el.style.getPropertyValue("--gx")));
      await p.mouse.move(5, 500);
      await p.waitForFunction(() => Number(document.querySelector<HTMLElement>("[data-pose]")!.style.getPropertyValue("--gx")) < 0);
      const left = await gaze();
      await p.mouse.move(1400, 500);
      await p.waitForFunction(() => Number(document.querySelector<HTMLElement>("[data-pose]")!.style.getPropertyValue("--gx")) > 0);
      flow.push(["the reception answers: the gaze follows the pointer", left < 0 && (await gaze()) > 0]);
      const lamp = p.locator("[data-play=lamp] path").first();
      await lamp.click();
      flow.push(["the reception answers: a press lights the lamp and takes no focus", (await p.locator("[data-play=lamp]").getAttribute("data-on")) !== null && (await active(p)) === null]);

      // Password focus brings both hands over the eyes; eye toggle switches shown and password both ways.
      await p.getByLabel("Kata sandi", { exact: true }).focus();
      await p.waitForFunction(() => document.querySelector("[data-pose]")?.getAttribute("data-pose") === "password");
      await p.waitForFunction(() => {
        const hit = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        const eyes = document.querySelector("[data-part='eyes']")!.getBoundingClientRect();
        const armL = document.querySelector("[data-part='armL']")!.getBoundingClientRect();
        const armR = document.querySelector("[data-part='armR']")!.getBoundingClientRect();
        return hit(armL, eyes) && hit(armR, eyes);
      });
      flow.push(["the reception answers: password covers the eyes", true]);

      await p.getByRole("button", { name: "Tampilkan karakter" }).click();
      flow.push(["the reception answers: showing password sets shown", (await moodOf(p)) === "shown"]);
      await p.getByRole("button", { name: "Sembunyikan karakter" }).click();
      flow.push(["the reception answers: hiding password returns to password", (await moodOf(p)) === "password"]);

      // Back to email drops the hands clear of the eyes.
      await p.getByLabel("Email").focus();
      await p.waitForFunction(() => {
        const hit = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        const eyes = document.querySelector("[data-part='eyes']")!.getBoundingClientRect();
        const armL = document.querySelector("[data-part='armL']")!.getBoundingClientRect();
        const armR = document.querySelector("[data-part='armR']")!.getBoundingClientRect();
        return !hit(armL, eyes) && !hit(armR, eyes);
      });
      flow.push(["the reception answers: email keeps hands off the eyes", (await moodOf(p)) === "email"]);

      // Tab never enters the decorative drawing.
      let enteredArt = false;
      for (let i = 0; i < 20; i++) {
        await p.keyboard.press("Tab");
        if (await p.evaluate(() => Boolean(document.activeElement?.closest("[data-pose]")))) enteredArt = true;
      }
      flow.push(["the reception answers: Tab never enters the drawing", !enteredArt]);

      // Sending while request is delayed, then refused twice on wrong password.
      let releaseSend: (() => void) | undefined;
      const sendGate = new Promise<void>((resolve) => { releaseSend = resolve; });
      await p.route("**/api/auth/sign-in/email", async (route: P) => {
        await sendGate;
        await route.continue();
      });
      await p.getByLabel("Email").fill(seed.people.fo2.email);
      await p.getByLabel("Kata sandi", { exact: true }).fill("salah pertama kata sandi");
      await p.getByRole("button", { name: "Masuk", exact: true }).click();
      await p.waitForFunction(() => document.querySelector("[data-pose]")?.getAttribute("data-pose") === "sending");
      flow.push(["the reception answers: sending while sign-in waits", true]);
      releaseSend?.();
      await alert(p, "Email atau kata sandi salah.");
      await p.unroute("**/api/auth/sign-in/email");
      await p.waitForFunction(() => (document.querySelector("[name=password]") as HTMLInputElement).value === "");
      flow.push(["the reception answers: first refusal holds refused with focus on password", (await moodOf(p)) === "refused" && (await active(p)) === "password"]);

      await p.getByLabel("Kata sandi", { exact: true }).fill("salah kedua kata sandi");
      flow.push(["the reception answers: next input clears refused to password", (await moodOf(p)) === "password"]);
      await p.keyboard.press("Enter");
      await alert(p, "Email atau kata sandi salah.");
      await p.waitForFunction(() => (document.querySelector("[name=password]") as HTMLInputElement).value === "");
      flow.push(["the reception answers: second refusal holds refused again", (await moodOf(p)) === "refused" && (await active(p)) === "password"]);
      await p.context().close();

      // Accepted state with navigation held by a route.
      const acc = await open();
      const heldNav: Array<() => void> = [];
      await acc.route("**/*", async (route: P) => {
        const req = route.request();
        const path = new URL(req.url()).pathname;
        if (req.resourceType() === "document" && path !== "/masuk") {
          await new Promise<void>((resolve) => { heldNav.push(resolve); });
          return route.abort().catch(() => {});
        }
        return route.continue();
      });
      await acc.goto(`${BASE}/masuk`);
      await signIn(acc, "fo2");
      await acc.waitForFunction(() => document.querySelector("[data-pose]")?.getAttribute("data-pose") === "accepted");
      flow.push(["the reception answers: accepted set before navigation", true]);
      for (const release of heldNav) release();
      await acc.unroute("**/*");
      await acc.context().close();

      // Reduced motion: poses stand in place immediately with zero running animations.
      const red = await open({ reducedMotion: "reduce" });
      const runningAnimations = () =>
        red.evaluate(() => document.querySelector("[data-pose]")!.getAnimations({ subtree: true }).filter((a) => a.playState === "running").length);
      await red.goto(`${BASE}/masuk`);
      await red.waitForFunction(() => document.querySelector("[data-pose]")?.getAttribute("data-pose") === "email");
      const redEmail = await armOverlap(red);
      const redEmailAnim = await runningAnimations();
      await red.getByLabel("Kata sandi", { exact: true }).focus();
      const redPass = await armOverlap(red);
      const redPassAnim = await runningAnimations();
      await red.getByRole("button", { name: "Tampilkan karakter" }).click();
      const redShownAnim = await runningAnimations();
      flow.push([
        "the reception answers: reduced motion keeps poses with no running animation",
        !redEmail.left && !redEmail.right && redPass.left && redPass.right && (await moodOf(red)) === "shown" && redEmailAnim === 0 && redPassAnim === 0 && redShownAnim === 0,
      ]);
      await red.context().close();

      // 390x480 touch context: folded band shows the head, fields and button fit in view, and label gaps are equal.
      const low = await open({ viewport: { width: 390, height: 480 }, hasTouch: true, isMobile: true });
      await low.goto(`${BASE}/masuk`);
      const fit = await low.evaluate(() => {
        const email = document.querySelector<HTMLInputElement>("[name=email]")!;
        const pass = document.querySelector<HTMLInputElement>("[name=password]")!;
        const btn = document.querySelector<HTMLButtonElement>("button[type=submit]")!;
        const head = document.querySelector("[data-part='head']")!.getBoundingClientRect();
        const side = document.querySelector("main")!.firstElementChild!.getBoundingClientRect();
        const eR = email.getBoundingClientRect();
        const pR = pass.getBoundingClientRect();
        const bR = btn.getBoundingClientRect();
        const eGap = eR.top - email.labels![0]!.getBoundingClientRect().bottom;
        const pGap = pR.top - pass.labels![0]!.getBoundingClientRect().bottom;
        const link = document.querySelector<HTMLElement>("a[href*='bantuan']")!;
        const lR = link.getBoundingClientRect();
        const after = getComputedStyle(link, "::after");
        const px = (v: string) => (v.endsWith("px") ? parseFloat(v) : 0);
        const hitTop = lR.top + px(after.top);
        const hitBottom = lR.bottom - px(after.bottom);
        return {
          inView: eR.top >= 0 && eR.bottom <= innerHeight && pR.top >= 0 && pR.bottom <= innerHeight && bR.top >= 0 && bR.bottom <= innerHeight,
          headVisible: head.width > 0 && head.height > 0 && head.top >= 0 && head.bottom <= side.bottom + 2 && head.left >= 0 && head.right <= innerWidth,
          coarse: matchMedia("(pointer: coarse)").matches,
          equalGaps: Math.abs(eGap - pGap) <= 1,
          linkTargetOk: Math.round(hitBottom - hitTop) >= 44 && hitTop >= eR.bottom - 0.5 && hitBottom <= pR.top + 0.5,
        };
      });
      flow.push(["the reception answers: 390x480 shows fields, button and head in the folded band", fit.inView && fit.headVisible]);
      flow.push(["the reception answers: touch context keeps equal label gaps and 44 px help target without covering fields", fit.coarse && fit.equalGaps && fit.linkTargetOk]);
      await low.context().close();

      const pose = (page: P, word: string) => page.waitForFunction((w: string) => document.querySelector("[data-pose]")?.getAttribute("data-pose") === w, word, { timeout: 3_000 }).then(() => true, () => false);

      // Safari gives a pressed button no focus and takes it from the field. Played here after the page's own handlers have run.
      const saf = await open();
      await saf.goto(`${BASE}/masuk`);
      await pose(saf, "email");
      await saf.evaluate(() => window.addEventListener("mousedown", (e) => {
        if (e.defaultPrevented || !(e.target as Element).closest("button")) return;
        e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur();
      }));
      const eye = saf.locator("[aria-pressed]");
      await saf.getByLabel("Kata sandi", { exact: true }).focus();
      await eye.click();
      flow.push(["the reception answers in Safari: the eye button peeks and the field keeps the focus", (await pose(saf, "shown")) && (await active(saf)) === "password"]);
      await saf.getByRole("heading", { name: "Masuk", exact: true }).click();
      flow.push(["the reception answers in Safari: leaving the form ends the peek", await pose(saf, "idle")]);
      await eye.click();
      await saf.waitForTimeout(300);
      flow.push(["the reception answers in Safari: the eye button without a field in focus opens no keyboard and holds no pose", (await pose(saf, "idle")) && (await active(saf)) === null]);

      // A press on the bell or the plant takes the focus from the field; the movement still plays to its end.
      for (const [part, name] of [["bell", "bell-play"], ["plant", "plant-sway"]]) {
        await saf.getByLabel("Email").focus();
        await pose(saf, "email");
        await saf.evaluate(() => {
          const w = window as unknown as { ended: string[] };
          w.ended = [];
          document.addEventListener("animationend", (e) => w.ended.push(e.animationName));
        });
        await saf.locator(`[data-play=${part}] rect`).first().click(); // the foot of the bell, the rim of the pot: nothing lies over them
        flow.push([`the reception answers: the ${part} plays to its end when the press leaves a field`, (await pose(saf, "idle")) && (await saf.waitForFunction((n: string) => (window as unknown as { ended: string[] }).ended.some((x) => x.includes(n)), name, { timeout: 2_000 }).then(() => true, () => false))]);
      }
      await saf.context().close();

      // A right password that still owes the code: nobody is in yet, so the doors stay closed.
      const owes = await open();
      await owes.route("**/api/auth/sign-in/email", (route: P) => route.fulfill({ status: 200, contentType: "application/json", body: '{"twoFactorRedirect":true}' }));
      const poses: string[] = []; // told by the page itself: a page that is leaving answers no questions
      await owes.exposeFunction("sayPose", (word: string) => void poses.push(word));
      await owes.addInitScript(() => new MutationObserver((all) => {
        for (const m of all) (window as unknown as { sayPose: (w: string) => void }).sayPose((m.target as Element).getAttribute("data-pose") ?? "");
      }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-pose"] }));
      let onTheWay: () => void = () => undefined;
      const leaving = new Promise<void>((resolve) => { onTheWay = resolve; });
      await owes.route("**/verifikasi", () => onTheWay()); // never answered: the page stays while it waits
      await owes.goto(`${BASE}/masuk`);
      await signIn(owes, "fo2");
      await leaving;
      await owes.waitForTimeout(300);
      flow.push(["the reception answers: the doors stay closed while the code is owed", poses.at(-1) === "sending" && !poses.includes("accepted")]);
      await owes.context().close();

      // iOS lays the keyboard over the page: only the visual viewport gets lower.
      const keyboard = (page: P, height: number) => page.evaluate((h: number) => {
        Object.defineProperty(window.visualViewport, "height", { configurable: true, get: () => h });
        window.visualViewport!.dispatchEvent(new Event("resize"));
      }, height);
      for (const [width, height, free] of [[768, 1024, 640], [820, 1180, 690], [390, 844, 480]]) {
        const ios = await open({ viewport: { width, height }, hasTouch: true, isMobile: true });
        await ios.goto(`${BASE}/masuk`);
        await pose(ios, "email");
        await keyboard(ios, free);
        flow.push([`a keyboard over ${width}x${height} leaves the button in view`, await ios.getByRole("button", { name: "Masuk", exact: true }).evaluate((b: HTMLElement, h: number) => b.getBoundingClientRect().bottom <= h, free)]);
        if (width === 390) {
          // Forced colours and print have no drawing: a long clinic name gets the height it needs, also over a keyboard.
          await ios.evaluate(() => { document.querySelector("main p span:last-child")!.innerHTML = "Klinik Kecantikan Anggrek Nusantara Estetika Cabang Utama<small>memakai KlinikMu</small>"; });
          const whole = () => ios.evaluate(() => {
            const side = document.querySelector("main")!.firstElementChild!.getBoundingClientRect();
            const mark = document.querySelector("main p")!.getBoundingClientRect();
            return document.querySelector("[data-low]") !== null && mark.top >= side.top && mark.bottom <= side.bottom;
          });
          await ios.emulateMedia({ forcedColors: "active" });
          const forced = await whole();
          await ios.emulateMedia({ forcedColors: "none", media: "print" });
          flow.push(["forced colours and print show a long clinic name whole over a keyboard", forced && (await whole())]);
        } else await ios.screenshot({ path: `${OUT}/masuk-papan-ketik-${width}.png` });
        await ios.context().close();
      }

      // 200 % text on a phone: the hint in the password field is not cut.
      for (const width of [320, 360, 390]) {
        const big = await open({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true });
        await big.goto(`${BASE}/masuk`);
        flow.push([`200 % text at ${width}: the hint of the password fits its field`, await big.evaluate(() => {
          document.documentElement.style.fontSize = "200%";
          const input = document.querySelector<HTMLInputElement>("[name=password]")!;
          const box = getComputedStyle(input);
          const pen = document.createElement("canvas").getContext("2d")!;
          pen.font = `${getComputedStyle(input, "::placeholder").fontSize} ${box.fontFamily}`;
          return pen.measureText(input.placeholder).width <= input.clientWidth - parseFloat(box.paddingLeft) - parseFloat(box.paddingRight);
        })]);
        await big.context().close();
      }
    }

    // 9. Layout: five widths, 200 % text, and a phone with little height.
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
    const art = () => p.locator("[data-pose] svg").evaluate((el: Element) => getComputedStyle(el).display);
    const forced = await art();
    await p.emulateMedia({ forcedColors: "none", media: "print" });
    flow.push(["art leaves in forced colours and in print", forced === "none" && (await art()) === "none"]);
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
