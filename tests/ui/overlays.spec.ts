// What opens over a page, in a browser, on /dev/galeri and /dev/templat (no database, no sign-in): how each layer arrives and leaves, where
// the focus goes, what a double press reaches, and what was typed when a tablet is turned. Runs only on request (needs /dev):
//   RUN_UI=1 BASE_URL=http://localhost:3200 PLAYWRIGHT_CORE=... node --experimental-strip-types tests/ui/overlays.spec.ts
// Seed: none: renders /dev/galeri and /dev/templat on `next dev`, no database.
export {}; // a module: top-level await

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

async function run() {
  const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? `${process.env.PLAYWRIGHT_CORE}/index.mjs` : "playwright-core");
  const BASE = process.env.BASE_URL ?? "http://localhost:3912";
  const browser = await chromium.launch();
  let failed = 0;
  const check = (name: string, ok: boolean, detail: unknown = "") => {
    if (!ok) failed++;
    console.log(`${ok ? "OK  " : "BAD "} ${name}`, ok ? "" : JSON.stringify(detail));
  };
  const open = async (options = {}, path = "/dev/galeri") => {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, ...options })).newPage();
    page.setDefaultTimeout(15000);
    await page.goto(BASE + path, { timeout: 60000 });
    await page.waitForFunction(() => [...document.querySelectorAll("summary, button")].some((b) => Object.keys(b).some((k) => k.startsWith("__reactProps"))), null, { timeout: 60000 }); // hydrated
    await page.waitForTimeout(800);
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
    // Every running animation of a layer, by the element's slot, and every click that a control received.
    await page.evaluate(() => {
      const w = window as unknown as { seen: string[]; got: string[] };
      w.seen = [];
      w.got = [];
      addEventListener("animationstart", (e) => {
        const t = e.target as HTMLElement;
        if (/^overlay-|\soverlay-/.test(t.className?.toString() ?? "") || t.hasAttribute("data-vaul-drawer")) w.seen.push(`${t.dataset.slot ?? t.className.match(/overlay-\w+/)?.[0]}:${t.dataset.state ?? ""}:${e.animationName}`);
      }, true);
      document.addEventListener("click", (e) => { const c = (e.target as Element).closest("button, a, summary, [role^=menuitem], [role=option]"); if (c) w.got.push(c.textContent!.trim()); }, true);
    });
    return page;
  };
  type P = Awaited<ReturnType<typeof open>>;
  const seen = (p: P, slot: string, state: string): Promise<string[]> => p.evaluate(([s, st]: string[]) => (window as unknown as { seen: string[] }).seen.filter((x) => x.startsWith(`${s}:${st}:`)).map((x) => x.split(":")[2]), [slot, state]);
  const got = (p: P): Promise<string[]> => p.evaluate(() => (window as unknown as { got: string[] }).got.splice(0));
  const focus = (p: P): Promise<string> => p.evaluate(() => { const a = document.activeElement as HTMLElement; return a === document.body ? "BODY" : a.getAttribute("aria-label") ?? (a.textContent!.trim() || a.getAttribute("name") || a.tagName); });
  const btn = (p: P, name: string) => p.getByRole("button", { name, exact: true });
  const middle = async (l: ReturnType<typeof btn>) => { await l.scrollIntoViewIfNeeded(); const b = (await l.boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] as const; };
  const SETTLE = 700;
  try {
    // Menu
    let page = await open();
    await btn(page, "Tindakan").click();
    await page.waitForTimeout(SETTLE);
    check("menu: grows", (await seen(page, "dropdown-menu-content", "open")).includes("layer-grow"), await seen(page, "dropdown-menu-content", "open"));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(SETTLE);
    check("menu: leaves by keyframes", (await seen(page, "dropdown-menu-content", "closed")).includes("layer-out"), await seen(page, "dropdown-menu-content", "closed"));
    check("menu: focus back on its button", (await focus(page)) === "Tindakan", await focus(page));
    await page.keyboard.press("Enter");
    await page.waitForTimeout(SETTLE);
    check("menu by key: first row focused, with a ring", await page.evaluate(() => document.activeElement!.textContent === "Ubah Jadwal" && getComputedStyle(document.activeElement!).outlineStyle === "solid"), await focus(page));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(SETTLE);

    // A closing layer lets a press elsewhere through
    await btn(page, "Tindakan").click();
    await page.waitForTimeout(SETTLE);
    const row = await middle(page.getByRole("menuitem", { name: "Ubah Jadwal" }) as never);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(30);
    const through = await page.evaluate(([x, y]: number[]) => { const m = document.querySelector('[data-slot="dropdown-menu-content"]'); const e = document.elementFromPoint(x, y + 60)!; return { there: m?.getAttribute("data-state") ?? "gone", hit: e.tagName, menu: !!m?.contains(e) }; }, row);
    check("menu: while it leaves, a press reaches what is under it", through.there === "closed" && !through.menu && through.hit !== "HTML", through);
    await page.waitForTimeout(SETTLE);

    // Double presses
    await got(page);
    for (const name of ["Buka Lembar", "Tambah Depot", "Batalkan Transaksi", "Tarik Persetujuan", "Tindakan"]) {
      const [x, y] = await middle(btn(page, name));
      await page.mouse.dblclick(x, y, { delay: 20 });
      await page.waitForTimeout(SETTLE);
      const clicks = await got(page);
      const layers = await page.evaluate(() => document.querySelectorAll('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"]').length);
      check(`double press on ${name}: one press counts and it stays open`, clicks.length <= 1 && layers === 1, [clicks, layers]);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(SETTLE);
    }
    await btn(page, "Batalkan Transaksi").click();
    await page.waitForTimeout(SETTLE);
    await got(page);
    const [bx, by] = await middle(btn(page, "Batal"));
    await page.mouse.dblclick(bx, by, { delay: 20 });
    await page.waitForTimeout(SETTLE);
    check("double press on Batal reaches nothing behind the question", (await got(page)).length === 1, "");

    // Wide sheet
    await page.evaluate(() => { (window as unknown as { seen: string[] }).seen.length = 0; });
    const opener = await middle(btn(page, "Buka Lembar"));
    await page.mouse.click(...opener);
    await page.waitForSelector('[data-slot="drawer-content"]');
    const boxes = await page.evaluate(async () => {
      const s = document.querySelector<HTMLElement>('[data-slot="drawer-content"]')!, h = s.querySelector<HTMLElement>("[data-slot=drawer-title]")!;
      const out: string[] = [];
      for (let i = 0; i < 40; i++) { const a = s.getBoundingClientRect(), b = h.getBoundingClientRect(); out.push([a.x, a.y, a.width, a.height, b.x, b.y, b.width].map(Math.round).join()); await new Promise(requestAnimationFrame); }
      return [...new Set(out)];
    });
    check("sheet: its content stands in its final box from the first frame", boxes.length === 1, boxes);
    const at = await page.evaluate(() => { const r = document.querySelector('[data-slot="drawer-content"]')!.getBoundingClientRect(); return [innerWidth - r.right, r.top, innerHeight - r.bottom, r.width].map(Math.round); });
    check("sheet: 8 px from the edges, 27.5rem wide", at.join() === "8,8,8,440", at);
    check("sheet: unfolds", (await seen(page, "drawer-content", "open")).includes("layer-unfold"), await seen(page, "drawer-content", "open"));
    check("sheet: focus on its title", (await focus(page)) === "Ubah Jadwal", await focus(page));
    await page.waitForTimeout(SETTLE);
    await btn(page, "Batal").click();
    await page.waitForTimeout(SETTLE);
    check("sheet: folds back by keyframes and goes", (await seen(page, "drawer-content", "closed")).includes("layer-fold") && (await page.locator('[data-slot="drawer-content"]').count()) === 0, await seen(page, "drawer-content", "closed"));
    check("sheet: focus back on its button", (await focus(page)) === "Buka Lembar", await focus(page));
    await btn(page, "Buka Lembar").click();
    await page.waitForTimeout(SETTLE);
    await page.mouse.click(300, 400);
    await page.waitForTimeout(SETTLE);
    check("sheet: a later press beside it closes it", (await page.locator('[data-slot="drawer-content"]').count()) === 0);

    // Questions
    for (const [name, slot] of [["Batalkan Transaksi", "alert-dialog-content"], ["Tarik Persetujuan", "dialog-content"]]) {
      await btn(page, name).click();
      await page.waitForTimeout(SETTLE);
      check(`${name}: only fades`, (await seen(page, slot, "open")).join() === "layer-in", await seen(page, slot, "open"));
      check(`${name}: focus on Batal`, (await focus(page)) === "Batal", await focus(page));
      await page.mouse.click(20, 400);
      await page.waitForTimeout(SETTLE);
      check(`${name}: a press beside it does not close it`, (await page.locator(`[data-slot="${slot}"]`).count()) === 1);
      await page.keyboard.press("Enter");
      await page.waitForTimeout(SETTLE);
      check(`${name}: Batal by key closes it, focus back`, (await page.locator(`[data-slot="${slot}"]`).count()) === 0 && (await focus(page)) === name, await focus(page));
    }

    // Tooltip
    await page.mouse.move(5, 5);
    await btn(page, "Cetak Daftar").hover();
    await page.waitForTimeout(200);
    const early = await page.locator('[data-slot="tooltip-content"]').count();
    await page.waitForTimeout(350);
    const late = await page.locator('[data-slot="tooltip-content"]').count();
    const [ux, uy] = await middle(btn(page, "Unduh Daftar"));
    await page.mouse.move(ux, uy, { steps: 6 }); // as a hand does: Radix keeps the first label while the pointer crosses towards it
    await page.mouse.move(ux + 2, uy);
    await page.waitForTimeout(120);
    check("tooltip: waits, and the next one does not", early === 0 && late === 1 && (await page.locator('[data-slot="tooltip-content"]', { hasText: "Unduh" }).count()) === 1, [early, late]);
    await page.mouse.move(5, 5);

    // Select and calendar: focus comes back, the page is free while the list leaves
    const list = page.locator('button[role="combobox"]').first();
    await list.scrollIntoViewIfNeeded();
    await list.click();
    await page.waitForTimeout(SETTLE);
    await page.locator('[data-slot="select-item"]').nth(1).click();
    await page.waitForTimeout(25);
    check("select: the page answers while the list leaves", (await page.evaluate(() => getComputedStyle(document.body).pointerEvents)) !== "none");
    await page.waitForTimeout(SETTLE);
    check("select: focus back on the field", await list.evaluate((e: Element) => e === document.activeElement), await focus(page));

    // Turning a tablet: iPad mini, 1133 <-> 744, with the sheet open
    page = await open({ viewport: { width: 1133, height: 744 } });
    await btn(page, "Tambah Depot").click();
    await page.waitForTimeout(SETTLE);
    const sheet = page.locator('[data-slot="drawer-content"]');
    const [name, day] = [sheet.locator('input[name="name"]'), sheet.locator('[data-slot="form-date-wrapper"] input:not([type="hidden"])')];
    await name.fill("Gudang Kemang");
    await day.fill("24/12/20");
    for (const [w, h] of [[744, 1133], [1133, 744]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(SETTLE);
      const now = [await name.inputValue(), await day.inputValue(), await day.evaluate((e: Element) => e === document.activeElement)];
      check(`turned to ${w}: text and focus stay`, now.join() === "Gudang Kemang,24/12/20,true", now);
    }

    // Phone: from below, follows the finger, closes half way
    page = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await btn(page, "Tambah Depot").tap();
    await page.waitForTimeout(SETTLE);
    await page.locator('[data-slot="drawer-content"] [data-slot="form-date-wrapper"] button').first().tap();
    const pick = page.locator('[data-slot="date-sheet"]');
    await pick.waitFor();
    await page.waitForTimeout(SETTLE);
    check("phone calendar: climbs from below", (await seen(page, "date-sheet", "open")).includes("layer-climb"), await seen(page, "date-sheet", "open"));
    const drag = async (dy: number, steps: number, wait: number) => {
      const b = (await pick.boundingBox())!;
      await page.mouse.move(195, b.y + 12);
      await page.mouse.down();
      for (let i = 1; i <= steps; i++) { await page.mouse.move(195, b.y + 12 + (dy * i) / steps); await page.waitForTimeout(wait); }
      const moved = (await pick.boundingBox())!.y - b.y;
      await page.mouse.up();
      await page.waitForTimeout(SETTLE);
      return moved;
    };
    const moved = await drag(90, 9, 40);
    check("phone calendar: follows the finger and springs back", Math.abs(moved - 90) < 2 && (await pick.count()) === 1, moved);
    await drag(320, 8, 40);
    check("phone calendar: closes half way down, the sheet under it stays", (await pick.count()) === 0 && (await sheet.count()) >= 0 && (await page.locator('[data-slot="drawer-content"]').count()) === 1, await pick.count());

    // Filter panel
    page = await open({ viewport: { width: 1180, height: 800 } }, "/dev/templat");
    const filter = page.locator("summary", { hasText: "Filter" });
    const isOpen = () => page.locator('details:has(> summary:has-text("Filter"))').evaluate((d: HTMLDetailsElement) => d.open);
    await filter.focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(SETTLE);
    check("filter by key: focus on its first field", await page.evaluate(() => !!document.activeElement!.closest('[role="group"][aria-label="Filter"]') && document.activeElement!.matches("select, input, button")), await focus(page));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(30);
    const leaving = await isOpen();
    await page.waitForTimeout(SETTLE);
    check("filter: Escape closes it after its exit, focus back", leaving && !(await isOpen()) && (await focus(page)).startsWith("Filter"), [leaving, await isOpen(), await focus(page)]);
    await filter.click();
    await page.waitForTimeout(SETTLE);
    await page.mouse.click(1100, 30);
    await page.waitForTimeout(SETTLE);
    check("filter: a press beside it closes it", !(await isOpen()));
    const [fx, fy] = await middle(filter as never);
    await page.mouse.dblclick(fx, fy, { delay: 20 });
    await page.waitForTimeout(SETTLE);
    check("filter: a double press opens it", await isOpen());

    // Reduced motion and forced colours
    page = await open({ reducedMotion: "reduce" });
    for (const name of ["Tindakan", "Buka Lembar", "Batalkan Transaksi"]) {
      await btn(page, name).click();
      await page.waitForTimeout(60);
      const moving = await page.evaluate(() => document.getAnimations().flatMap((a) => (a.effect as KeyframeEffect).getKeyframes().flatMap((k) => Object.keys(k))).filter((k) => /^(scale|translate|transform|clipPath|rotate)$/.test(k)));
      check(`reduced motion: ${name} only fades`, moving.length === 0, [...new Set(moving)]);
      await page.waitForTimeout(SETTLE);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(SETTLE);
    }
    page = await open({ forcedColors: "active" });
    await btn(page, "Buka Lembar").click();
    await page.waitForTimeout(SETTLE);
    check("forced colours: the sheet has an edge", (await page.locator('[data-slot="drawer-content"]').evaluate((e: Element) => { const s = getComputedStyle(e); return s.borderLeftWidth === "1px" && s.borderLeftStyle === "solid"; })));
  } finally {
    await browser.close();
  }
  console.log(failed ? `${failed} BAD` : "all OK");
  process.exitCode = failed ? 1 : 0;
}
