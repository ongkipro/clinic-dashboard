// HYG-AUDIT-120 browser evidence (IAM-7, SET-35): the 120 s front-desk lock measures real input, in real time.
// (1) FO types one key a second into /pasien/baru for 135 s: the session stays open and Daftarkan registers the patient;
//     the reports are throttled, same-origin POSTs with no body and no query. (2) The same page left untouched locks at
//     120 s and sends no report, also when a script dispatches events or the pointer only moves. (3) FO types, then
//     leaves: no report after the last key, and the session is locked 120 s after it. (4) A key held down by an object in a text field (auto-repeat)
//     counts once: locked 120 s after the press. (5) After the device slept, the first key reports at once. (6) The page covers itself at the limit;
//     the password on the cover gives the same page back with what was typed. (7) Two tabs: no late lock closes a session
//     the other tab has opened; (8) one already on its way covers both. No console error.
// Seed: tests/ui/seeds/pasien-baru.seed.ts — run: pnpm ui:run tests/ui/idle-lock.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pickOption } from "./_select.ts";

// Runs on request: RUN_UI=1 BASE_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/idle-lock.spec.ts out-dir

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const BASE = process.env.BASE_URL!;
  const OUT = process.argv[2];
  const LIMIT = 120_000; // IDLE_LOCK_MS (IAM-7)
  const EVERY = 15_000; // ACTIVITY_REPORT_MS
  const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; people: Record<string, { email: string }> };
  mkdirSync(OUT, { recursive: true });
  const report: Record<string, unknown> = { layout: {}, flow: [], console: [] };
  const flow = report.flow as [string, unknown][];
  const browser = await chromium.launch();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- playwright-core is loaded from a path, without types
  type P = any;
  type Sent = { at: number; method: string; url: string; body: string | null; status: Promise<number | undefined> };

  let signIn = Promise.resolve();
  // FO signed in with /pasien/baru open; `sent` collects its activity reports.
  // `refusals`: the page is used while locked, where the browser logs each refused report (401) as an error.
  async function open(ip: string, refusals = false): Promise<{ p: P; form: P; sent: Sent[]; opened: number }> {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } });
    const p: P = await ctx.newPage();
    p.on("console", (m: { type(): string; text(): string }) => {
      if (m.type() === "error" && !m.text().includes("caret-color") && !(refusals && /401|ERR_FAILED|ERR_INTERNET_DISCONNECTED/.test(m.text()))) (report.console as string[]).push(m.text().slice(0, 200));
    });
    // One after another: every sign-in under way counts as an attempt of the account, and the sixth at once is refused (RATE-2).
    await (signIn = signIn.then(async () => {
      await p.goto(`${BASE}/masuk`);
      await p.getByLabel("Email").fill(seed.people.fo.email);
      await p.getByLabel("Kata sandi").fill(seed.password);
      await p.getByRole("button", { name: "Masuk" }).click();
      await p.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`));
    }));
    const sent: Sent[] = [];
    p.on("request", (r: P) => {
      if (new URL(r.url()).pathname !== "/api/v1/activity" || r.method() !== "POST") return; // DELETE is the lock itself (6)
      sent.push({ at: Date.now(), method: r.method(), url: r.url(), body: r.postData(), status: r.response().then((x: P) => x?.status(), () => undefined) });
    });
    await p.goto(`${BASE}/pasien/baru`, { waitUntil: "networkidle" }); // hydrated: the listeners are on
    const form = p.locator("main:visible form[aria-label='Pasien baru']");
    // Step 2 holds the form. A scripted click: it opens the step but is not input, so no report comes from opening the page.
    await p.getByRole("button", { name: "Isi Data Pasien Baru" }).evaluate((b: HTMLElement) => b.click());
    await form.getByLabel("Nama lengkap", { exact: true }).waitFor();
    return { p, form, sent, opened: Date.now() };
  }
  const locked = async (p: P) => {
    await p.goto(`${BASE}/pasien/baru`);
    return p.waitForURL(/\/terkunci/, { timeout: 10_000 }).then(() => true, () => false);
  };

  // Every required field except Pekerjaan.
  async function fill(form: P, name: string, phone: string, nik: string) {
    for (const [label, value] of [["Nama lengkap", name], ["Tanggal lahir", "1990-01-01"], ["Jenis kelamin", "female"], ["Nomor HP (WhatsApp)", phone],
      ["NIK (16 angka)", nik], ["Agama", "islam"], ["Pendidikan", "s1"], ["Status perkawinan", "kawin"]] as const) {
      const el = form.getByLabel(label, { exact: true });
      const select = await el.evaluate((e: Element) => e.tagName === "SELECT" || e.getAttribute("role") === "combobox");
      if (select) await pickOption(el, value);
      else await el.fill(value);
    }
  }

  // 1. Typing for longer than the limit.
  async function typing() {
    const { p, form, sent, opened } = await open("203.0.113.81");
    await fill(form, "Sinta Dewi", "0812-1111-2222", "3171010101900001");
    await form.getByLabel("Pekerjaan", { exact: true }).click();
    const text = "Karyawan swasta bagian administrasi ";
    let typed = "";
    while (Date.now() - opened < LIMIT + EVERY) {
      const ch = text[typed.length % text.length];
      if (typed.length < 70) typed += ch;
      await p.keyboard.press(typed.length < 70 ? (ch === " " ? "Space" : ch) : "Shift"); // Pekerjaan takes 80 characters; then a key that types nothing
      await p.waitForTimeout(1_000);
    }
    const reports = [...sent];
    const statuses = await Promise.all(reports.map((r) => r.status));
    const gaps = reports.slice(1).map((r, i) => r.at - reports[i].at);
    flow.push([`${reports.length} reports in ${Math.round((Date.now() - opened) / 1000)} s of typing, never closer than ${EVERY / 1000} s`,
      reports.length >= 6 && reports.length <= 11 && gaps.every((g) => g >= EVERY - 250)]);
    flow.push(["every report is a same-origin POST with no body and no query, answered 204",
      reports.length > 0 && reports.every((r) => r.method === "POST" && /^\?staf=[0-9a-f-]{36}$/.test(r.url.replace(`${BASE}/api/v1/activity`, "")) && r.body === null) && statuses.every((s) => s === 204)]);
    await p.screenshot({ path: `${OUT}/typing-before-submit.png`, fullPage: true });
    await form.getByRole("button", { name: "Daftarkan" }).click();
    const done = await Promise.race([
      p.getByText("Pasien terdaftar").waitFor({ timeout: 20_000 }).then(() => "registered", () => "nothing"),
      p.waitForURL(/\/terkunci/, { timeout: 20_000 }).then(() => "locked", () => "nothing"),
    ]);
    flow.push([`typing past the limit, then Daftarkan: ${done}`, done === "registered"]);
    await p.screenshot({ path: `${OUT}/typing-after-submit.png`, fullPage: true });
  }

  // 2. An untouched page.
  async function untouched() {
    const { p, sent, opened } = await open("203.0.113.82");
    while (Date.now() - opened < LIMIT + 1_000) {
      await p.evaluate(() => {
        for (const t of ["keydown", "input", "pointerdown", "wheel"]) document.body.dispatchEvent(new Event(t, { bubbles: true }));
      });
      await p.mouse.move(300 + Math.random() * 200, 300);
      await p.waitForTimeout(5_000);
    }
    flow.push(["an untouched page sends no report (scripted events and pointer movement are not input)", sent.length === 0]);
    flow.push(["an untouched page is locked after 120 s", await locked(p)]);
    await p.screenshot({ path: `${OUT}/untouched-locked.png`, fullPage: true });
  }

  // 3. Typing, then leaving.
  async function abandoned() {
    const { p, form, sent } = await open("203.0.113.83");
    await form.getByLabel("Nama lengkap", { exact: true }).click();
    let last = 0;
    for (let i = 0; i < 20; i++) {
      await p.keyboard.press("a");
      last = Date.now();
      await p.waitForTimeout(1_000);
    }
    const before = sent.length;
    await p.waitForTimeout(last + LIMIT + 500 - Date.now());
    flow.push([`typed for 20 s (${before} reports), then nothing more was sent`, before === 2 && sent.length === before]);
    flow.push(["the abandoned page is locked 120 s after its last key", await locked(p)]);
  }

  // 4. An object left on a key while a text field has focus: the browser repeats keydown and input until the page goes.
  async function heldKey() {
    const { p, form, sent } = await open("203.0.113.84");
    await form.getByLabel("Nama lengkap", { exact: true }).focus();
    const pressed = Date.now();
    while (Date.now() - pressed < LIMIT - 2_000) {
      await p.keyboard.down("a"); // no up: every call after the first is an auto-repeat
      await p.waitForTimeout(500);
    }
    const typed = (await form.getByLabel("Nama lengkap", { exact: true }).inputValue()).length;
    await p.waitForTimeout(pressed + LIMIT + 500 - Date.now());
    flow.push([`a held key repeated (${typed} letters) and was reported once (${sent.length})`, typed > 20 && sent.length === 1]);
    flow.push(["the page with a held key is locked 120 s after the press", await locked(p)]);
  }

  // 5. Device sleep: the wall clock (and the server) moves on, performance.now() may not.
  async function slept() {
    const { p, form, sent } = await open("203.0.113.85");
    await form.getByLabel("Nama lengkap", { exact: true }).focus();
    await p.keyboard.press("a");
    await p.waitForTimeout(500);
    const before = sent.length;
    await p.evaluate(() => { const real = Date.now; Date.now = () => real() + 110_000; });
    await p.keyboard.press("b");
    await p.waitForTimeout(500);
    flow.push([`the first key after a 110 s sleep is reported at once (${before}, then ${sent.length})`, before === 1 && sent.length === 2]);
  }

  // 6. The page covers itself (DECIDED-q-ux UX-10): the names are not readable, and the password on the cover gives the same page back.
  async function covered() {
    const { p, form } = await open("203.0.113.86", true);
    await fill(form, "Rina Kartika", "0813-3333-4444", "3171010101900002");
    await form.getByLabel("Pekerjaan", { exact: true }).fill("Guru");
    const cover = p.locator("[data-screen-lock]");
    const up = await cover.waitFor({ timeout: LIMIT + 5_000 }).then(() => true, () => false);
    flow.push(["an untouched page covers itself, on the same address, without a word of the form", up && new URL(p.url()).pathname === "/pasien/baru" && (await p.title()) === "Layar Terkunci"
      && !(await p.evaluate(() => document.body.innerText)).includes("Rina Kartika")]);
    flow.push(["nothing under the cover can be reached", await p.evaluate(() => [...document.body.children].every((e) => e.hasAttribute("inert") || (e as HTMLElement).dataset.screenLock !== undefined))]);
    await p.screenshot({ path: `${OUT}/covered.png`, fullPage: true });
    await cover.getByLabel("Kata sandi").fill("salah sekali ini");
    await p.keyboard.press("Enter");
    flow.push(["a wrong password stays covered", (await cover.getByRole("alert").innerText()) === "Kata sandi salah."]);
    // The right password while the network is gone: said so, and not sent later by itself, when somebody else may stand at the desk.
    await p.context().setOffline(true);
    await cover.getByLabel("Kata sandi").fill(seed.password);
    await p.keyboard.press("Enter");
    const said = await cover.getByText("Koneksi terputus").waitFor({ timeout: 15_000 }).then(() => true, () => false);
    await p.context().setOffline(false);
    await p.waitForTimeout(4_000);
    flow.push(["a password typed without a network is not sent when it is back: still covered", said && (await cover.count()) === 1]);
    await cover.getByLabel("Kata sandi").fill(seed.password);
    await p.keyboard.press("Enter");
    await cover.waitFor({ state: "detached", timeout: 20_000 });
    const value = (label: string) => form.getByLabel(label, { exact: true }).inputValue();
    flow.push(["unlocked: the same page with everything that was typed", new URL(p.url()).pathname === "/pasien/baru" && (await value("Nama lengkap")) === "Rina Kartika" && (await value("Pekerjaan")) === "Guru"]);
    await form.getByRole("button", { name: "Daftarkan" }).click();
    flow.push(["the form registers the patient", await p.getByText("Pasien terdaftar").waitFor({ timeout: 20_000 }).then(() => true, () => false)]);
  }

  // 7. Two tabs, and the first can not reach the server: unlocked in the second, it must not lock the session with its late lock, and it opens too.
  async function twoTabs() {
    const { p, form } = await open("203.0.113.87", true);
    await form.getByLabel("Nama lengkap", { exact: true }).fill("Melati Kedua");
    let locks = 0;
    let cut = true;
    await p.route("**/api/v1/activity**", (r: P) => {
      if (r.request().method() === "DELETE") locks++;
      return cut ? r.abort() : r.continue();
    });
    const q: P = await p.context().newPage();
    await q.goto(`${BASE}/pasien`, { waitUntil: "networkidle" });
    const cover = (x: P) => x.locator("[data-screen-lock]");
    await cover(q).waitFor({ timeout: LIMIT + 10_000 });
    await cover(p).waitFor({ timeout: 20_000 });
    await cover(q).getByLabel("Kata sandi").fill(seed.password);
    await q.keyboard.press("Enter");
    await cover(q).waitFor({ state: "detached", timeout: 20_000 });
    await q.waitForTimeout(1_500);
    const before = locks;
    cut = false;
    await cover(p).waitFor({ state: "detached", timeout: 20_000 }).catch(() => {});
    await q.waitForTimeout(2_500);
    flow.push([`two tabs: no late lock after the unlock (${locks - before}), both open, the text kept`, locks === before && (await cover(q).count()) === 0 && (await cover(p).count()) === 0
      && (await form.getByLabel("Nama lengkap", { exact: true }).inputValue()) === "Melati Kedua"]);
  }

  // 8. The lock of the first tab is still on its way when the second is unlocked: it closes the session again, so both tabs are covered, never one open.
  async function lateLock() {
    const { p } = await open("203.0.113.88", true);
    let go = () => {};
    const unlocked = new Promise<void>((r) => { go = r; });
    let landed = 0;
    await p.route("**/api/v1/activity**", async (r: P) => {
      if (r.request().method() === "DELETE" && !landed++) await unlocked;
      await r.continue().catch(() => {});
    });
    const q: P = await p.context().newPage();
    await q.route("**/api/v1/activity**", (r: P) => (r.request().method() === "DELETE" ? r.abort() : r.continue())); // or the first tab would hear of its lock and send none
    await q.goto(`${BASE}/pasien`, { waitUntil: "networkidle" });
    const cover = (x: P) => x.locator("[data-screen-lock]");
    await cover(q).waitFor({ timeout: LIMIT + 10_000 });
    await cover(p).waitFor({ timeout: 10_000 });
    await cover(q).getByLabel("Kata sandi").fill(seed.password);
    await q.keyboard.press("Enter");
    await cover(q).waitFor({ state: "detached", timeout: 20_000 });
    await q.waitForTimeout(500);
    go();
    await q.waitForTimeout(4_000);
    const closed = await q.evaluate(async () => (await fetch(`/api/v1/activity?staf=${sessionStorage.getItem("shell.page")!.split(" ")[0]}`)).status);
    flow.push([`a late lock: the session is closed (${closed}) and both tabs are covered`, landed > 0 && closed === 401 && (await cover(p).count()) === 1 && (await cover(q).count()) === 1]);
  }

  try {
    await Promise.all([typing(), untouched(), abandoned(), heldKey(), slept(), covered(), twoTabs(), lateLock()]);
  } catch (e) {
    report.error = String(e instanceof Error ? e.stack : e).slice(0, 1500);
  }
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
  await browser.close();
}
