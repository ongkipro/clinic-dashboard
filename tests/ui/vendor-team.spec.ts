// HYG-003 browser evidence (DEC-036, UX-46) at 390/820/1180/1440 and 200% text. The first
// platform owner exists only through `pnpm vendor:bootstrap` (run by the check script):
// they sign in, enrol TOTP, invite a second platform owner and an onboarding member from
// Tim Vendor; each accepts the link, sets a password and enrols TOTP; onboarding creates a
// tenant and the second platform owner approves the first-owner invitation (closing the
// DEC-033 loop); Nonaktifkan / Aktifkan Kembali; onboarding sees no Tim Vendor menu. No
// console error, no CSP violation. Runs on request:
//   RUN_UI=1 VENDOR_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/vendor-team.spec.ts out-dir
// Seed: tests/ui/seeds/vendor-team.seed.ts — run: pnpm ui:run tests/ui/vendor-team.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { targets } from "./support/layout.ts";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

async function run() {
  const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? `${process.env.PLAYWRIGHT_CORE}/index.mjs` : "playwright-core");
  type Locator = {
    first(): Locator; getByRole(r: string, o?: object): Locator; getByText(t: string | RegExp, o?: object): Locator; waitFor(o?: object): Promise<void>; click(): Promise<void>; fill(v: string): Promise<void>;
    innerText(): Promise<string>; count(): Promise<number>; check(): Promise<void>;
  };
  type Page = {
    goto(u: string): Promise<unknown>; waitForLoadState(s: string): Promise<void>; waitForURL(u: string | RegExp): Promise<void>; url(): string; setViewportSize(s: { width: number; height: number }): Promise<void>;
    getByLabel(t: string | RegExp, o?: object): Locator; getByRole(r: string, o?: object): Locator; locator(s: string): Locator; getByText(t: string | RegExp, o?: object): Locator;
    evaluate<T>(f: () => T): Promise<T>; content(): Promise<string>; waitForTimeout(ms: number): Promise<void>; screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>;
    on(e: string, f: (m: { type(): string; text(): string }) => void): void;
  };
  type Context = { newPage(): Promise<Page>; close(): Promise<void>; addInitScript(s: string): Promise<void> };
  const VENDOR = process.env.VENDOR_URL ?? "http://vendor.localhost:3911";
  const OUT = process.argv[2] ?? "/tmp/hyg3ui";
  const seed = JSON.parse(readFileSync(process.env.SEED ?? `${OUT}/seed.json`, "utf8")) as { po: string; password: string; stamp: string };
  const PW2 = "jembatan merah sore hari 2026"; // synthetic
  mkdirSync(OUT, { recursive: true });
  const report: Record<string, unknown> = { layout: {}, flow: [], console: [], csp: [] };
  const flow = report.flow as [string, unknown][];
  const csp = report.csp as string[];

  function totp(secret: string, at = Date.now()): string {
    const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    const bits = [...secret.toUpperCase()].map((c) => a.indexOf(c).toString(2).padStart(5, "0")).join("");
    const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
    const ctr = Buffer.alloc(8);
    ctr.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
    const m = createHmac("sha1", key).update(ctr).digest();
    const o = m[m.length - 1] & 15;
    return String((((m[o] & 0x7f) << 24) | (m[o + 1] << 16) | (m[o + 2] << 8) | m[o + 3]) % 1e6).padStart(6, "0");
  }
  const watchCsp = `document.addEventListener("securitypolicyviolation", (e) => { (window.__csp ??= []).push(e.violatedDirective + " " + (e.blockedURI || "inline")); });`;
  async function cspOf(page: Page, where: string) {
    const v = await page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
    for (const x of v) csp.push(`${where}: ${x}`);
  }
  async function measure(page: Page, key: string, shot?: string) {
    (report.layout as Record<string, unknown>)[key] = await page.evaluate(() => {
      const vis = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.right > 0; };
      const ctl = [...document.querySelectorAll("a, button, input:not([type=hidden]), select, textarea")].filter(vis);
      const box = (e: Element) => (e as HTMLInputElement).type === "checkbox" ? (e.closest("label") ?? e) : e;
      return {
        overflowX: Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth),
        smallest: ctl.map((e) => [Math.round(box(e).getBoundingClientRect().height), `${e.tagName}:${(e.textContent ?? "").slice(0, 30)}`] as const).sort((x, y) => x[0] - y[0])[0]?.[1],
      };
    });
    Object.assign((report.layout as Record<string, object>)[key], await targets(page, "body"));
    if (shot) await page.screenshot({ path: `${OUT}/${shot}.png`, fullPage: true });
  }
  async function layouts(page: Page, path: string, heading: string, name: string) {
    for (const w of [390, 820, 1180, 1440]) {
      for (const zoom of [1, 2]) {
        await page.setViewportSize({ width: w, height: 900 });
        await page.goto(`${VENDOR}${path}`);
        await page.getByRole("heading", { name: heading }).first().waitFor();
        if (zoom === 2) await page.evaluate(() => document.documentElement.style.setProperty("font-size", "200%", "important"));
        const shoot = (zoom === 1 && (w === 390 || w === 1180 || w === 1440)) || (zoom === 2 && w === 390);
        await measure(page, `${name}-${w}${zoom === 2 ? "@200%" : ""}`, shoot ? `${name}-${w}${zoom === 2 ? "-200" : ""}` : undefined);
        await cspOf(page, `${name}-${w}`);
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  let expected = /status of (401|403|404|409)/;
  const onConsole = (m: { type(): string; text(): string }) => m.type() === "error" && !expected.test(m.text()) && (report.console as string[]).push(m.text().slice(0, 200));

  const browser = await chromium.launch();
  const open: Page[] = [];
  let ipN = 20;
  const newCtx = async () => {
    const c = (await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": `203.0.113.${ipN++}` } })) as Context;
    await c.addInitScript(watchCsp);
    const p = await c.newPage();
    open.push(p);
    p.on("console", onConsole);
    p.on("pageerror", (e) => (report.console as string[]).push(`pageerror: ${String(e).slice(0, 300)}`));
    return { c, p };
  };
  const secrets = new Map<string, string>();
  async function signIn(p: Page, email: string, password: string) {
    await p.goto(`${VENDOR}/vendor/masuk`);
    await p.getByLabel("Email").fill(email);
    await p.getByLabel("Kata sandi").fill(password);
    await p.getByRole("button", { name: "Masuk" }).click();
    // Not enrolled yet: /vendor/tenant redirects to enrolment; enrolled: /vendor/verifikasi.
    await p.waitForURL(/\/vendor\/(aktifkan-2fa|verifikasi)$/);
    if (p.url().endsWith("/aktifkan-2fa")) {
      await p.getByLabel("Kata sandi").fill(password);
      await p.getByRole("button", { name: "Lanjut" }).click();
      const secret = (await p.getByLabel("Kunci autentikator").innerText()).trim();
      secrets.set(email, secret);
      await p.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
      await p.getByRole("button", { name: "Aktifkan" }).click();
      await p.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click(); // step 3 of the enrolment
      await p.getByRole("button", { name: "Selesai" }).click();
    } else {
      await p.getByLabel(/kode/i).first().fill(totp(secrets.get(email)!));
      await p.getByRole("button", { name: "Verifikasi" }).click();
    }
    await p.waitForURL(`${VENDOR}/vendor`);
  }
  async function invite(p: Page, name: string, email: string, role: string): Promise<string> {
    await p.goto(`${VENDOR}/vendor/tim`);
    await p.getByRole("button", { name: "Undang Anggota" }).click();
    await p.getByLabel("Nama lengkap").fill(name);
    await p.getByLabel("Email", { exact: true }).fill(email);
    await p.getByLabel(role, { exact: true }).check();
    await p.getByRole("button", { name: "Buat Undangan" }).click();
    return (await p.getByLabel("Tautan undangan tim").innerText()).trim();
  }
  async function accept(link: string, password: string) {
    const { c, p } = await newCtx();
    await p.goto(link);
    await p.getByRole("heading", { name: "Undangan Tim KlinikMu" }).waitFor();
    await p.getByLabel("Kata sandi baru").fill(password);
    await p.getByLabel("Ulangi kata sandi").fill(password);
    // HYG-AUDIT-69: the token left the address bar (fragment cleared, old path form moved) and is nowhere in the page.
    const token = link.split(/[#/]/).at(-1)!;
    if (p.url() !== `${VENDOR}/vendor/undangan` || (await p.content()).includes(token)) throw new Error(`token still visible: ${p.url()}`);
    await p.getByRole("button", { name: "Terima Undangan" }).click();
    // The page signs in by itself (ordinary sign-in); the gate asks for the authenticator first.
    await p.waitForURL(/\/vendor\/aktifkan-2fa$/);
    await c.close();
  }

  try {
    const po2 = `bima.${seed.stamp}@vendor-sintetis.test`;
    const onbEmail = `sari.${seed.stamp}@vendor-sintetis.test`;
    // 1. The bootstrapped platform owner signs in: TOTP enrolment first.
    const a = await newCtx();
    await signIn(a.p, seed.po, seed.password);
    flow.push(["bootstrapped platform owner signs in and enrols TOTP", secrets.has(seed.po)]);
    await layouts(a.p, "/vendor/tim", "Tim", "tim");
    // 2. Invite the second platform owner and an onboarding member.
    const link2 = await invite(a.p, "Bima Pemilik Platform", po2, "Pemilik Platform");
    flow.push(["invitation link shown once", new RegExp(`^${VENDOR.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/vendor/undangan#[A-Za-z0-9_-]{40,}$`).test(link2)]);
    await a.p.setViewportSize({ width: 390, height: 900 });
    await measure(a.p, "tim-link-390", "tim-link-390");
    await a.p.setViewportSize({ width: 1440, height: 900 });
    const linkOnb = await invite(a.p, "Sari Onboarding", onbEmail, "Penyiapan Klinik");
    await a.p.goto(`${VENDOR}/vendor/tim`);
    flow.push(["open invitations listed without links", (await a.p.locator("main:visible").innerText()).includes("Undangan terbuka") && !(await a.p.locator("main:visible").innerText()).includes("/vendor/undangan")]);
    // 3. Accept: weak password refused with the policy message; then accepted.
    const x = await newCtx();
    await x.p.setViewportSize({ width: 390, height: 900 });
    await x.p.goto(link2);
    await x.p.getByRole("heading", { name: "Undangan Tim KlinikMu" }).waitFor();
    await measure(x.p, "terima-390", "terima-390");
    await x.p.getByLabel("Kata sandi baru").fill("password12345678");
    await x.p.getByLabel("Ulangi kata sandi").fill("password12345678");
    await x.p.getByRole("button", { name: "Terima Undangan" }).click();
    await x.p.getByText(/terlalu umum|terlalu mudah/).waitFor();
    await x.p.waitForTimeout(400); // the pressed button grows back to its full 44 px
    await measure(x.p, "terima-error-390", "terima-error-390");
    await x.c.close();
    expected = /status of (401|403|404|409)/;
    await accept(link2, PW2);
    // HYG-AUDIT-69: an old path-form link (handed out before the fragment form) still works; the browser moves it to the fragment.
    await accept(linkOnb.replace("/vendor/undangan#", "/vendor/undangan/"), PW2);
    flow.push(["old path-form link accepted", true]);
    const y = await newCtx();
    await y.p.goto(link2);
    await y.p.getByText("Undangan ini tidak berlaku lagi").waitFor();
    flow.push(["link works once", true]);
    await y.c.close();
    // 4. Both sign in and enrol TOTP; onboarding sees no Tim Vendor menu and gets the permission state.
    const b = await newCtx();
    await signIn(b.p, po2, PW2);
    const o = await newCtx();
    await signIn(o.p, onbEmail, PW2);
    flow.push(["onboarding sees no Tim Vendor menu", (await o.p.getByRole("link", { name: "Tim", exact: true }).count()) === 0]);
    await o.p.goto(`${VENDOR}/vendor/tim`);
    await o.p.getByText("Anda tidak memiliki akses ke Tim.").waitFor();
    flow.push(["onboarding opening /vendor/tim gets the permission state", true]);
    // 5. DEC-033 loop: onboarding creates a tenant; the second platform owner approves.
    await o.p.goto(`${VENDOR}/vendor/tenant/baru`);
    await o.p.getByLabel("Nama badan usaha").fill("PT Klinik Uji Tim Sintetis");
    await o.p.getByLabel("Kode cabang").fill("PST");
    await o.p.getByLabel("Nama cabang").fill("Cabang Pusat");
    await o.p.getByLabel("Nama lengkap").fill("Ibu Owner Uji");
    await o.p.getByLabel("Email", { exact: true }).fill(`owner.${seed.stamp}@klinik-sintetis.test`);
    await o.p.getByRole("button", { name: "Tambah Klinik" }).click();
    await o.p.waitForURL(/\/vendor\/tenant\/[0-9a-f-]{36}$/);
    const tenantPath = new URL(o.p.url()).pathname;
    await b.p.goto(`${VENDOR}${tenantPath}`);
    await b.p.getByRole("button", { name: "Setujui Undangan" }).click();
    await b.p.getByLabel("Tautan undangan Owner").waitFor();
    flow.push(["second platform owner (invited) approves a first-owner invitation", true]);
    // 6. Nonaktifkan / Aktifkan Kembali (step-up fresh: just signed in).
    await a.p.goto(`${VENDOR}/vendor/tim`);
    await a.p.locator("main:visible").getByText("Sari Onboarding").first().waitFor();
    await layouts(a.p, "/vendor/tim", "Tim", "tim-full");
    await a.p.goto(`${VENDOR}/vendor/tim`);
    // The row actions live in the row's "..." menu (Aksi untuk {nama}); a member without actions (oneself) has none.
    const menus = a.p.getByRole("button", { name: /^Aksi untuk / }) as Locator & { nth(i: number): Locator };
    const own = (await (menus.first() as Locator & { getAttribute(n: string): Promise<string | null> }).getAttribute("aria-label"))!;
    const menu = a.p.getByRole("button", { name: own, exact: true }); // the same member through all three steps
    await menu.click();
    await a.p.getByRole("button", { name: "Nonaktifkan" }).click();
    const stop = a.p.getByRole("dialog", { name: "Nonaktifkan" });
    await stop.waitFor();
    await a.p.waitForTimeout(600); // a press within 450 ms of the layer's opening is no press (components/ui/layer-press.ts)
    await stop.getByRole("button", { name: "Nonaktifkan" }).click(); // G-15 confirm
    await a.p.getByText("Nonaktif", { exact: true }).first().waitFor(); // the reloaded list shows the new state
    await menu.click();
    await a.p.getByRole("button", { name: "Aktifkan Kembali" }).waitFor();
    flow.push(["Nonaktifkan shows Aktifkan Kembali", true]);
    await a.p.getByRole("button", { name: "Aktifkan Kembali" }).click();
    await a.p.locator("main:visible").getByText("Nonaktif", { exact: true }).first().waitFor({ state: "detached" });
    // the row action reloads the page: wait for the reloaded list (a count taken mid-reload raced; W12)
    await a.p.waitForLoadState("load");
    await menus.nth(1).waitFor();
    await menu.click();
    await a.p.getByRole("button", { name: "Nonaktifkan" }).waitFor();
    flow.push(["Aktifkan Kembali restores the member", (await menus.count()) >= 2 && (await a.p.getByRole("button", { name: "Aktifkan Kembali" }).count()) === 0]);
    await menu.click(); // the same button closes its menu
    // 7. HYG-AUDIT-50 Ubah Peran: an unchanged list is refused before asking; Sari gains Dukungan after a confirm naming the new list.
    type Scope = Locator & { getByLabel(t: string, o?: object): Locator };
    const sariRow = a.p.locator('tr:visible:has-text("Sari Onboarding")') as Scope;
    await sariRow.getByRole("button", { name: "Aksi untuk Sari Onboarding" }).click();
    await sariRow.getByRole("button", { name: "Ubah Peran" }).click();
    const editor = a.p.getByRole("dialog", { name: "Ubah Peran" }) as Scope;
    await editor.getByRole("group", { name: "Peran Sari Onboarding" }).waitFor();
    // Escape and Batal close it and give the focus back to the row's "..." button.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the page is typed by hand above; this needs its keyboard and routes
    const pg = a.p as any;
    const back = () => pg.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Aksi untuk Sari Onboarding");
    const reopen = async () => {
      await a.p.waitForTimeout(600); // a second press at the same place within 450 ms is no press (components/ui/layer-press.ts)
      await sariRow.getByRole("button", { name: "Aksi untuk Sari Onboarding" }).click();
      await sariRow.getByRole("button", { name: "Ubah Peran" }).click();
      await editor.waitFor();
    };
    await pg.keyboard.press("Escape");
    await editor.waitFor({ state: "hidden" });
    flow.push(["Ubah Peran: Escape gives the focus back to the row's menu button", await back()]);
    await reopen();
    await editor.getByRole("button", { name: "Batal" }).click();
    await editor.waitFor({ state: "hidden" });
    flow.push(["Ubah Peran: Batal gives the focus back to the row's menu button", await back()]);
    // The code is asked for above this dialog, and what was chosen stays.
    await reopen();
    await pg.route("**/vendor/api/console/staff-roles", (r: { fulfill(o: object): Promise<void> }) => r.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ ok: false, code: "ERR_FORBIDDEN", reason: "totp_not_verified" }) }));
    await editor.getByLabel("Dukungan", { exact: true }).check();
    await editor.getByRole("button", { name: "Simpan Peran" }).click();
    await a.p.waitForTimeout(600);
    await editor.getByRole("group", { name: "Simpan Peran" }).getByRole("button", { name: "Simpan Peran" }).click();
    const code = a.p.locator('dialog[open] [name="code"]');
    await code.waitFor();
    flow.push(["the code prompt stands above the dialog of the row", await pg.evaluate(() => {
      const r = document.querySelector('dialog[open] [name="code"]')!.getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("dialog")?.getAttribute("aria-labelledby") === "kode-lagi";
    })]);
    await pg.keyboard.press("Escape");
    await code.waitFor({ state: "hidden" });
    flow.push(["closed without a code, the dialog of the row keeps what was chosen", await pg.getByRole("dialog", { name: "Ubah Peran" }).getByLabel("Dukungan", { exact: true }).isChecked()]);
    await pg.unroute("**/vendor/api/console/staff-roles");
    await pg.getByRole("dialog", { name: "Ubah Peran" }).getByLabel("Dukungan", { exact: true }).uncheck();
    await editor.getByRole("button", { name: "Simpan Peran" }).click();
    await a.p.getByRole("alert").getByText("Peran belum diubah.").waitFor();
    flow.push(["Ubah Peran refuses an unchanged list without asking", (await a.p.getByRole("group", { name: "Simpan Peran" }).count()) === 0]);
    await editor.getByLabel("Dukungan", { exact: true }).check();
    await a.p.setViewportSize({ width: 390, height: 900 });
    await a.p.waitForTimeout(400); // the pressed button has its full size again (--t-release)
    await measure(a.p, "tim-peran-390", "tim-peran-390");
    await a.p.setViewportSize({ width: 1440, height: 900 });
    await editor.getByRole("button", { name: "Simpan Peran" }).click();
    const ask = editor.getByRole("group", { name: "Simpan Peran" }) as Scope;
    const question = await ask.innerText();
    await ask.getByRole("button", { name: "Simpan Peran" }).click();
    await a.p.waitForURL(/\/vendor\/tim\?ok=peran$/);
    await a.p.getByText("Peran anggota tersimpan.").waitFor();
    const rowAfter = await (a.p.locator('tr:visible:has-text("Sari Onboarding")') as Scope).innerText();
    flow.push(["Ubah Peran confirm names the new roles; the row shows them after", question.includes("Ubah peran Sari Onboarding menjadi Penyiapan Klinik, Dukungan?") && rowAfter.includes("Penyiapan Klinik, Dukungan")]);
    await cspOf(a.p, "after");
    await a.c.close();
    await b.c.close();
    await o.c.close();
  } catch (e) {
    for (const [i, p] of open.entries()) await p.screenshot({ path: `${OUT}/fail-${i}.png` }).catch(() => {});
    report.error = `${flow.length} flows done: ` + String(e).split("\n").slice(0, 4).join(" ");
    process.exitCode = 1; // HYG-010 C-01: a failed flow fails the runner (the report is kept)
  } finally {
    await browser.close();
    writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  }
}
