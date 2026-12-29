// The frame of the console and its Beranda (wave 32, DEC-384) at 390, 820, 1180, 1440 and 390 px with 200 % text, as a platform owner:
//   1. pictures of Beranda, the drawer, the folded sidebar, the account menus, the bell and the search; no sideways scroll, targets of full size;
//   2. the drawer and the menus open and close by their button, by Escape and by a press outside, and give the focus back to their button; the search
//      opens by Ctrl K, from the header, from the sidebar and from inside the drawer;
//   3. Beranda beside the Owner's summary of the clinic app, taken in the same run (pair-<width>-konsol.png, pair-<width>-klinik.png);
//   4. system colours keep the bars; every page of the menu opens at 390 and 1440;
//   5. the CSP refuses nothing. Each refusal is written with its page, directive and source. Two are known and open (the date sheet of a phone and
//      the folded tabs: the scroll lock of a modal Radix layer writes a <style>): they are opened on purpose and reported by name, not failed.
// Runs on request: RUN_UI=1 BASE_URL=... VENDOR_URL=... SEED=seed.json PLAYWRIGHT_CORE=... node tests/ui/vendor-frame.spec.ts out-dir
// Seed: tests/ui/seeds/vendor-tagihan.seed.ts — run: pnpm ui:run tests/ui/vendor-frame.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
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
  const BASE = process.env.BASE_URL!, VENDOR = process.env.VENDOR_URL!, OUT = process.argv[2];
  const seed = JSON.parse(readFileSync(process.env.SEED!, "utf8")) as { password: string; vendor: { po: string }; people: { own: { email: string } } };
  mkdirSync(OUT, { recursive: true });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- playwright-core is resolved at run time (no types in the repository)
  type P = any;
  type Refused = { state: string; page: string; directive: string; blocked: string; source: string; on: string };
  const flow: [string, unknown][] = [], layout: Record<string, object> = {}, noise: string[] = [], csp: Refused[] = [];
  const open: Record<string, Refused[]> = {}; // the two known questions, and the control
  const frames: Record<string, unknown> = {};
  let state = "start";
  let known: string | null = null;
  let error: string | undefined;
  const check = (what: string, ok: boolean, detail: unknown = "") => { flow.push([what, ok || { ok: false, detail }]); console.log(ok ? "ok  " : "FAIL", what, ok ? "" : JSON.stringify(detail)); };
  const note = (what: string, seen: string) => { flow.push([what, seen]); console.log("note", what, "->", seen); };
  const refused = (r: Refused, style: boolean) => {
    if (known && style) open[known].push(r);
    else csp.push(r);
    console.log("CSP ", known ?? "NOT KNOWN", JSON.stringify(r));
  };

  const browser = await chromium.launch();
  const newPage = async (ip: string, vendor: boolean): Promise<P> => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": ip } });
    if (vendor) {
      // Outside the page at once, so a refusal of a page that is left is not lost.
      await c.exposeBinding("cspRefused", (_: unknown, r: Omit<Refused, "state">) => refused({ state, ...r }, r.directive === "style-src-elem" && r.blocked === "inline"));
      await c.addInitScript(`document.addEventListener("securitypolicyviolation", (e) => window.cspRefused({ page: location.pathname + location.search, directive: e.effectiveDirective, blocked: e.blockedURI || "inline",
        source: (e.sourceFile || "document") + ":" + e.lineNumber + ":" + e.columnNumber, on: e.target instanceof Element ? e.target.outerHTML.slice(0, 200) : "" }));`);
    }
    const p = await c.newPage();
    p.setDefaultTimeout(20_000);
    p.on("console", (m: { type(): string; text(): string; location(): { url: string; lineNumber: number } }) => {
      if (m.type() !== "error" || /caret-color|status of (401|404)/.test(m.text())) return;
      if (vendor && /Content Security Policy/.test(m.text())) {
        refused({ state, page: new URL(p.url()).pathname, directive: "console", blocked: m.text().slice(0, 220), source: `${m.location().url}:${m.location().lineNumber}`, on: "" }, /style-src/.test(m.text()));
      } else noise.push(`${state}: ${m.text().slice(0, 200)}`);
    });
    p.on("pageerror", (e: Error) => noise.push(`${state}: pageerror ${e.message.slice(0, 200)}`));
    return p;
  };
  const enrol = async (p: P) => {
    await p.getByLabel("Kata sandi").fill(seed.password);
    await p.getByRole("button", { name: "Lanjut" }).click();
    const secret = (await p.getByLabel("Kunci autentikator").textContent()).trim();
    await p.getByLabel("Masukkan kode 6 digit").fill(totp(secret));
    await p.getByRole("button", { name: "Aktifkan" }).click();
    await p.getByRole("checkbox", { name: "Kode sudah saya simpan" }).click(); // step 3 of the enrolment
    await p.getByRole("button", { name: "Selesai" }).click();
  };
  const signIn = async (p: P, url: string, email: string) => {
    await p.goto(url);
    await p.getByLabel("Email").fill(email);
    await p.getByLabel("Kata sandi").fill(seed.password);
    await p.getByRole("button", { name: "Masuk" }).click();
  };

  const settle = (p: P) => p.waitForTimeout(600); // a second press at the same place within 450 ms is no press (components/ui/layer-press.ts)
  // By script, not a style tag: the console's CSP refuses inline styles.
  const zoom = async (p: P, z: number) => { if (z === 2) { await p.evaluate(() => document.documentElement.style.setProperty("font-size", "200%", "important")); await p.waitForTimeout(250); } };
  const sideways = (p: P): Promise<number> => p.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.offsetWidth));
  const measure = async (p: P, key: string, scope: string) => { layout[key] = { overflowX: await sideways(p), ...(await targets(p, scope)) }; };
  const focused = (l: P): Promise<boolean> => l.evaluate((e: Element) => e === document.activeElement);
  const focusAt = (p: P): Promise<string> => p.evaluate(() => { const a = document.activeElement; return a ? `${a.tagName.toLowerCase()}${a.id ? `#${a.id}` : ""} ${(a.getAttribute("aria-label") ?? "").slice(0, 40)}`.trim() : "nothing"; });
  const gone = (l: P): Promise<boolean> => l.waitFor({ state: "hidden", timeout: 5_000 }).then(() => true, () => false);

  const HEADER = '[data-slot="shell-header"]', SIDE = '[data-slot="sidebar-container"]';
  const beranda = async (p: P, w: number, z: number) => {
    await p.setViewportSize({ width: w, height: w < 700 ? 844 : 900 });
    await p.goto(`${VENDOR}/vendor`);
    await p.getByRole("heading", { name: "Beranda", level: 1 }).waitFor(); await loaded(p);
    await hydrated(p, `${HEADER} button`);
    await zoom(p, z);
  };
  // A place of the page that is neither the layer nor something to press.
  const outside = (p: P, box: string): Promise<{ x: number; y: number }> => p.evaluate((sel: string) => {
    const b = [...document.querySelectorAll(sel)].find((e) => e.checkVisibility())!.getBoundingClientRect();
    for (let y = innerHeight - 12; y > 70; y -= 14) for (let x = innerWidth - 8; x > 4; x -= 14) {
      if (x > b.left - 8 && x < b.right + 8 && y > b.top - 8 && y < b.bottom + 8) continue;
      const on = document.elementFromPoint(x, y);
      if (on && !on.closest("a, button, summary, label, input, select, textarea")) return { x, y };
    }
    throw new Error(`no free place outside ${sel}`);
  }, box);

  /** One layer through its whole life. `box`: its selector; `close`: the button in it that closes it (else its own button, pressed again). */
  async function life(p: P, name: string, opener: P, box: string, again: () => Promise<void>, close?: P) {
    const layer = p.locator(box).first();
    const start = async () => { await settle(p); await opener.click(); await layer.waitFor(); await settle(p); };
    const closed = async (how: string) => {
      const ok = await gone(layer);
      check(`${name}: closes by ${how}`, ok);
      if (!ok) await again();
      return ok;
    };
    check(`${name}: closed at first`, !(await layer.isVisible()));
    await start();
    await p.screenshot({ path: `${OUT}/${name}.png` });
    await measure(p, name, box);
    const seen = await layer.evaluate((e: Element) => { const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right - innerWidth, bottom: r.bottom - innerHeight }; });
    check(`${name}: stands whole in the window`, seen.left >= -1 && seen.top >= -1 && seen.right <= 1 && seen.bottom <= 1, seen);
    await (close ?? opener).click();
    if (await closed("its button")) check(`${name}: its button has the focus again`, await focused(opener), await focusAt(p));
    await start();
    await p.keyboard.press("Tab");
    check(`${name}: Tab goes into it`, await layer.evaluate((e: Element) => e.contains(document.activeElement)), await focusAt(p));
    await p.keyboard.press("Escape");
    if (await closed("Escape")) check(`${name}: after Escape its button has the focus again`, await focused(opener), await focusAt(p));
    await start();
    const spot = await outside(p, box);
    await p.mouse.click(spot.x, spot.y);
    // The browser itself gives no focus back after a press outside a popover or <details>: the press chose another place. Written down, not judged.
    if (await closed("a press outside")) note(`${name}: focus after a press outside`, (await focused(opener)) ? "its button" : await focusAt(p));
  }

  const FIND = "dialog#cari-konsol[open]";
  /** The search from one button: the field has the focus; Escape, its own button and a press outside close it, and the focus goes back. */
  async function searchFrom(p: P, name: string, opener: P) {
    const box = p.locator(FIND);
    for (const [how, act] of [
      ["Escape", () => p.keyboard.press("Escape")],
      ["its button", () => box.getByRole("button", { name: "Tutup pencarian" }).click()],
      ["a press outside", () => p.mouse.click(4, 4)],
    ] as const) {
      await settle(p);
      await opener.click();
      await box.waitFor();
      check(`${name}: opens with the focus in its field`, await focused(box.getByRole("combobox")), await focusAt(p));
      await settle(p);
      await act();
      check(`${name}: closes by ${how}, the focus goes back`, (await gone(box)) && (await focused(opener)), await focusAt(p));
    }
  }

  const vendor = await newPage("203.0.113.10", true), clinic = await newPage("203.0.113.31", false);
  try {
    state = "sign-in";
    await signIn(vendor, `${VENDOR}/vendor/masuk`, seed.vendor.po);
    await vendor.waitForURL(/\/vendor\/aktifkan-2fa$/);
    await enrol(vendor);
    await vendor.waitForURL(`${VENDOR}/vendor`);
    await signIn(clinic, `${BASE}/masuk`, seed.people.own.email);
    await clinic.waitForURL(`${BASE}/aktifkan-2fa`);
    await enrol(clinic);
    await clinic.waitForURL(new RegExp(`^${BASE}/(?!masuk|aktifkan-2fa)[^?#]`)); // the landing page, past "/" (HYG-AUDIT-70)

    const p = vendor;
    // The proof below is worth something only while the policy is the strict one and the listener hears it.
    state = "control";
    const policy = String((await p.goto(`${VENDOR}/vendor`)).headers()["content-security-policy"] ?? "");
    check("the console's CSP is the strict one", /style-src 'self' 'nonce-[^']+'/.test(policy) && !policy.includes("unsafe-"), policy);
    await p.getByRole("heading", { name: "Beranda", level: 1 }).waitFor(); await loaded(p);
    known = "control";
    open[known] = [];
    await p.evaluate(() => { const s = document.createElement("style"); s.textContent = ".uji { color: red }"; document.head.append(s); s.remove(); });
    await p.waitForTimeout(300);
    check("control: a <style> without the nonce is refused, and heard by the listener", open.control.some((r) => r.directive === "style-src-elem"), open.control);
    known = null;

    // Every page of the menu, and those that stand behind a tab or in the account menu. First, while the code of the sign-in is fresh: some pages ask for a new one after 10 minutes.
    await beranda(p, 1440, 1);
    const menu: string[] = await p.locator(`${SIDE} nav a[href]`).evaluateAll((x: Element[]) => x.map((e) => e.getAttribute("href")!));
    check("the menu of a platform owner has its 14 pages", new Set(menu).size >= 14, menu);
    for (const w of [1440, 390]) for (const href of [...menu, "/vendor/sambungan-api", "/vendor/desain-situs", "/vendor/flag", "/vendor/keamanan"]) {
      state = `page ${href} ${w}`;
      await p.setViewportSize({ width: w, height: w < 700 ? 844 : 900 });
      await p.goto(`${VENDOR}${href}`);
      const title = p.locator("main:visible h1").first();
      await title.waitFor(); await loaded(p);
      const words: string = await p.locator("main:visible").first().innerText();
      const row = await p.locator(`${SIDE} a[aria-current="page"]`).count();
      check(`${href} ${w}: opens`, new URL(p.url()).pathname === href && !/tidak memiliki akses|Konsol belum bisa dibuka|Halaman tidak ditemukan|belum bisa dimuat/.test(words) && (href === "/vendor/keamanan" || row === 1), { url: p.url(), h1: await title.innerText(), row });
      layout[`page${href.replaceAll("/", "-")}-${w}`] = { overflowX: await sideways(p) };
    }

    for (const [w, z] of [[390, 1], [820, 1], [1180, 1], [1440, 1], [390, 2]] as const) {
      const at = `${w}${z === 2 ? "-200" : ""}`;
      const again = () => beranda(p, w, z);
      state = `beranda ${at}`;
      await again();
      await p.screenshot({ path: `${OUT}/beranda-${at}.png`, fullPage: true });
      await measure(p, `beranda-${at}`, "body");
      const header = p.locator(HEADER), side = p.locator(SIDE);
      const width = async () => Math.round((await side.boundingBox())?.width ?? 0);

      // Beside the clinic's summary for the Owner: the same width, the same run.
      state = `pair ${at}`;
      await clinic.setViewportSize({ width: w, height: w < 700 ? 844 : 900 });
      await clinic.goto(`${BASE}/ringkasan/owner`);
      await clinic.getByRole("heading", { level: 1 }).waitFor(); await loaded(clinic);
      await zoom(clinic, z);
      await clinic.waitForTimeout(1_000); // its chart is drawn by a script
      await p.screenshot({ path: `${OUT}/pair-${at}-konsol.png` });
      await clinic.screenshot({ path: `${OUT}/pair-${at}-klinik.png` });
      const frame = (q: P): Promise<{ header: number; side: number; title: number; size: string }> => q.evaluate(([h, s]: string[]) => {
        const r = (e?: Element | null) => e?.getBoundingClientRect();
        const h1 = [...document.querySelectorAll("main h1")].find((e) => e.checkVisibility());
        return { header: Math.round(r(document.querySelector(h))?.height ?? 0), side: Math.round(r(document.querySelector(s))?.width ?? 0), title: Math.round(r(h1)?.left ?? 0), size: h1 ? getComputedStyle(h1).fontSize : "" };
      }, [HEADER, SIDE]);
      const [ours, theirs] = [await frame(p), await frame(clinic)];
      frames[at] = { konsol: ours, klinik: theirs };
      check(`pair ${at}: header, sidebar and title have the size they have in the clinic app`, ours.header > 0 && ours.header === theirs.header && ours.side === theirs.side && ours.size === theirs.size, frames[at]);

      // The drawer, below 1180 px.
      if (w < 1180) {
        state = `drawer ${at}`;
        const drawer = p.getByRole("dialog", { name: "Menu", exact: true });
        const opener = header.getByRole("button", { name: "Buka navigasi" });
        await life(p, `laci-${at}`, opener, "#menu-konsol", again, drawer.getByRole("button", { name: "Tutup menu" }));
        await settle(p);
        await opener.click();
        await drawer.waitFor();
        check(`drawer ${at}: it lists the menu and marks the open page`, (await drawer.getByRole("link").count()) >= 14 && (await drawer.locator('a[aria-current="page"]').count()) === 1);
        // The account menu over the drawer: Escape closes the menu alone.
        await settle(p);
        const foot = drawer.getByRole("button", { name: /buka menu akun/ });
        await foot.click();
        await p.locator("#akun-konsol").waitFor();
        await settle(p);
        await p.screenshot({ path: `${OUT}/laci-akun-${at}.png` });
        check(`drawer ${at}: the account menu opens over it`, await drawer.isVisible());
        await p.keyboard.press("Escape");
        check(`drawer ${at}: Escape closes the account menu alone, the focus goes back`, (await gone(p.locator("#akun-konsol"))) && (await drawer.isVisible()) && (await focused(foot)), await focusAt(p));
        // The search from inside the drawer.
        await settle(p);
        await drawer.locator("[data-shell-search]").click();
        await p.locator(FIND).waitFor();
        check(`search ${at}, from the drawer: opens with the focus in its field, the drawer goes`, (await focused(p.locator(FIND).getByRole("combobox"))) && (await gone(drawer)), await focusAt(p));
        await settle(p);
        await p.keyboard.press("Escape");
        check(`search ${at}, from the drawer: closes by Escape`, await gone(p.locator(FIND)));
        check(`search ${at}, from the drawer: the focus goes back to the button that opened the drawer (its own went with the drawer)`, await focused(opener), await focusAt(p));
      }

      // The sidebar: always the rail from 700 to 1180 px, folded by its button above that, and still folded after a reload.
      state = `rail ${at}`;
      if (w === 820) check("rail 820: the sidebar is the icon rail", (await width()) === 48, await width());
      if (w < 700) check(`rail ${at}: a phone has no sidebar`, !(await side.isVisible()));
      if (w >= 1180) {
        const wide = await width();
        await searchFrom(p, `search ${at}, from the sidebar`, side.locator("[data-shell-search]"));
        await settle(p);
        await header.getByRole("button", { name: "Ciutkan menu samping" }).click();
        await header.getByRole("button", { name: "Bentangkan menu samping" }).waitFor();
        await p.waitForTimeout(400);
        check(`rail ${at}: folded to the icons, each with its name`, wide >= 256 && (await width()) === 48 && (await side.getByRole("link", { name: "Catatan Aktivitas" }).count()) === 1, { wide, now: await width() });
        await again();
        check(`rail ${at}: still folded after a reload`, (await width()) === 48, await width());
        await p.screenshot({ path: `${OUT}/rel-${at}.png`, fullPage: true });
        await measure(p, `rel-${at}`, "body");
      }

      state = `search ${at}`;
      await searchFrom(p, `search ${at}, from the header`, header.locator("[data-shell-search]"));
      await settle(p);
      await p.keyboard.press("Control+k");
      await p.locator(FIND).waitFor();
      check(`search ${at}: opens by Ctrl K with the focus in its field`, await focused(p.locator(FIND).getByRole("combobox")), await focusAt(p));
      await settle(p);
      await p.screenshot({ path: `${OUT}/cari-${at}.png` });
      await measure(p, `cari-${at}`, FIND);
      await p.keyboard.type("audit"); // another word for the page
      const hits = p.locator(FIND).getByRole("option");
      await hits.filter({ hasText: "Catatan Aktivitas" }).waitFor();
      if (w === 1440) {
        await p.keyboard.press("Enter");
        await p.waitForURL(`${VENDOR}/vendor/audit`);
        check("search 1440: Enter opens the page that was found", !(await p.locator(FIND).isVisible()));
        await again();
      } else {
        await p.keyboard.press("Escape");
        check(`search ${at}: closes by Escape`, await gone(p.locator(FIND)));
      }

      if (w >= 1180) { // the sidebar as it was, for the account menu at its foot
        await settle(p);
        await header.getByRole("button", { name: "Bentangkan menu samping" }).click();
        await header.getByRole("button", { name: "Ciutkan menu samping" }).waitFor();
        await p.waitForTimeout(400);
      }
      state = `account ${at}`;
      if (w < 700) await life(p, `akun-${at}`, header.getByRole("button", { name: /^Akun / }), "#akun-konsol-atas", again);
      else await life(p, `akun-${at}`, side.getByRole("button", { name: /buka menu akun/ }), "#akun-konsol", again);
      state = `bell ${at}`;
      await life(p, `lonceng-${at}`, header.locator("summary"), `${HEADER} details > div`, again);
    }

    // System colours drop fills: the bars and the panel have an edge, and the filled part another colour than the ground.
    state = "forced colours";
    await p.emulateMedia({ forcedColors: "active" });
    for (const w of [390, 1440]) {
      await beranda(p, w, 1);
      const bars = await p.evaluate(() => {
        const probe = document.createElement("i");
        document.body.append(probe);
        const system = (name: string) => { probe.style.color = name; return getComputedStyle(probe).color; };
        const ground = system("Canvas"), ink = system("CanvasText");
        const seen = [...document.querySelectorAll("main .figure-bar")].filter((e) => e.checkVisibility()).map((e) => {
          const c = getComputedStyle(e), fill = e.querySelector("rect");
          return { edge: c.borderTopStyle === "solid" && parseFloat(c.borderTopWidth) >= 1 && c.borderTopColor !== ground, height: e.getBoundingClientRect().height, fill: fill ? getComputedStyle(fill).fill : null, width: fill?.getBoundingClientRect().width ?? 0 };
        });
        probe.remove();
        return { ground, ink, seen };
      });
      const filled = bars.seen.filter((b: { fill: string | null }) => b.fill !== null);
      check(`forced colours ${w}: every bar has an edge, and its filled part is drawn`, matchForced(bars.ground, bars.seen, filled), bars);
      await p.screenshot({ path: `${OUT}/warna-sistem-${w}.png`, fullPage: true });
    }
    await p.emulateMedia({ forcedColors: "none" });

    // The two open questions (plan of wave 32, section 3). What is refused is written by name; anything but an inline <style> fails as everywhere.
    const probe = async (name: string, act: () => Promise<void>) => {
      state = name;
      known = name;
      open[name] = [];
      await act();
      await p.waitForTimeout(500);
      await p.screenshot({ path: `${OUT}/terbuka-${name.replace(/\W+/g, "-")}.png` });
      await p.keyboard.press("Escape");
      await p.waitForTimeout(500);
      known = null;
      note(`KNOWN OPEN, not failed: ${name}`, open[name].length === 0 ? "nothing refused" : open[name].map((r) => `${r.page} ${r.directive} ${r.blocked} ${r.source}`).join(" | "));
    };
    await p.setViewportSize({ width: 390, height: 844 });
    state = "date sheet";
    await p.goto(`${VENDOR}/vendor/audit`);
    await p.locator("main:visible h1").first().waitFor(); await loaded(p);
    await hydrated(p, "#audit-periode");
    await p.locator('main:visible form[aria-label="Saring catatan"] summary').click(); // the period stands behind "Filter"
    await settle(p);
    await probe("date sheet 390", async () => {
      await p.locator("#audit-periode").click();
      await p.locator('[data-slot="date-range-sheet"]').waitFor();
    });
    state = "folded tabs";
    let folded = "";
    // A phone folds a track only when the chosen name is too long for it (ui/tab-row.tsx), so the longest names first, then with large text.
    for (const z of [1, 2]) for (const path of ["/vendor/audit?lihat=semua", "/vendor/sambungan-api", "/vendor/profil?bagian=jaringan", "/vendor/audit"]) {
      if (folded) break;
      await p.goto(`${VENDOR}${path}`);
      await p.locator("main:visible h1").first().waitFor(); await loaded(p);
      await hydrated(p, `${HEADER} button`);
      await zoom(p, z);
      const tab = p.locator('main:visible [data-slot="tab-fold"] button:visible').first();
      if ((await tab.count()) === 0) continue;
      folded = `${path}${z === 2 ? " at 200 % text" : ""}`;
      await probe("folded tabs 390", async () => {
        await tab.click();
        await p.locator('[data-slot="dropdown-menu-content"]').waitFor();
      });
    }
    check("the folded tabs were found and opened at 390", folded !== "");
    note("the folded tabs opened on", folded);
  } catch (e) {
    error = `${state}: ${String(e).split("\n").slice(0, 3).join(" ")}`;
    process.exitCode = 1;
    await vendor.screenshot({ path: `${OUT}/stopped-konsol.png` }).catch(() => {});
    await clinic.screenshot({ path: `${OUT}/stopped-klinik.png` }).catch(() => {});
  } finally {
    await browser.close();
    check("no CSP violation outside the two known questions", csp.length === 0, csp.slice(0, 20));
    writeFileSync(`${OUT}/report.json`, JSON.stringify({ layout, flow, console: noise, csp, open, frames, error }, null, 2));
  }
}

/** The bars in system colours: some are there, each has an edge and a height, and each filled part a width and a colour that is not the ground. */
function matchForced(ground: string, seen: { edge: boolean; height: number }[], filled: { fill: string | null; width: number }[]): boolean {
  return seen.length > 0 && seen.every((b) => b.edge && b.height > 2) && filled.length > 0 && filled.every((b) => b.fill !== ground && b.width > 0);
}
