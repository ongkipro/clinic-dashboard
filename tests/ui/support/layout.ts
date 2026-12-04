// HYG-AUDIT-60: the one target-size measure for every browser spec (it replaces ~60 per-spec copies that flagged any
// control under 44 px at every width, hidden ones included, so 96 % of the "layout-bad" baseline was the rule, not the UI).
// The rule it measures (DESIGN.md Spacing; WCAG 2.2 SC 2.5.8 Target Size (Minimum)):
// - floor 44 × 44 px below 768 px (Tailwind md, the compact layout) and on every coarse pointer (globals.css floor);
//   a fine pointer at 768 px and up keeps the DEC-135 desktop precision: 36 px form / 32 px toolbar, so 32 px high and
//   the WCAG 2.5.8 AA 24 px wide; a control sized with --target-clinical (Ruang Tindakan) needs 52 px.
//   A FormSegmented item on a fine pointer at 768 px and up sits inside the 36 px track (HIG segmented control), so it
//   needs the WCAG 2.5.8 AA 24 px; on compact or coarse it needs 44 px itself. Items of a clinical segmented control
//   (track sized with --target-clinical) need 52 px. lazy: the 52 px floor applies only where a control (or its
//   segmented track) declares --target-clinical; a Ruang control that loses the class is judged at 44/32 px.
// - exempt (WCAG 2.5.8 "inline" exception and not-a-target): a link laid out inline whose parent's own text carries a
//   sentence (`sentenceLink`: ≥ 20 characters of direct text, never inside <nav>), so breadcrumbs, link lists and
//   standalone links stay targets; aria-hidden, inert, hidden or a ≤ 2 px box (Radix Select's hidden native <select>,
//   sr-only inputs) unless it is a checkbox/radio with a <label>, which is then measured by that label.
// - every visible control (exempt or not) must have an accessible name; only aria-hidden/inert/hidden/undisplayed
//   controls skip the name check.
// - hit area = the control's box grown by a displayed, absolutely positioned ::before/::after of a positioned box (the
//   Checkbox primitive's after: hit area), and by a bordered parent when the control fills it but for the parent's
//   borders (≤ 2 px: date picker, input group).
// - scope defaults to `main` plus any open dialog/sheet ([role=dialog], a Radix portal outside main).
// Every offender is named (`tag[slot]:name@HxW<floor`), so a flag always points at its element.
// At a tablet width (768–1023 px) the same page is measured once more with touch emulation on (pointer: coarse), so
// each spec proves the 44 px coarse-pointer floor at 820 px without a second context.
// Use: Object.assign(report.layout[key], await targets(page)) right after the spec's own layout evaluate.
// Runner rule: a layout entry is bad when `under` or `touch.under` is non-empty (not `minTarget < 44`).

type Probe = { scope: string };
export type Targets = { minTarget: number | null; floor: number; under: string[]; unnamed: number; unnamedBy: string[]; rawMin: number | null };
type Page = {
  evaluate<T>(f: string): Promise<T>;
  evaluate<T, A>(f: (a: A) => T, a: A): Promise<T>;
  context(): { newCDPSession(p: unknown): Promise<{ send(m: string, p?: object): Promise<unknown>; detach(): Promise<void> }> };
};

// WCAG 2.5.8 inline exception: a link counts as "in a sentence" only when it is laid out inline, is not part of a
// navigation landmark (breadcrumbs, menus), and its parent's own text nodes (siblings' text excluded) carry ≥ 20 chars.
export function sentenceLink(display: string, inNav: boolean, ownText: string): boolean {
  return display === "inline" && !inNav && ownText.replace(/\s+/g, " ").trim().length >= 20;
}

// Runs in the page: self-contained but for `sentence` (injected as `sentenceLink`'s source, see `targets`).
function probe({ scope }: Probe, sentence: typeof sentenceLink): Targets {
  const coarse = matchMedia("(pointer: coarse)").matches;
  const compact = innerWidth < 768;
  const floor = coarse || compact ? 44 : 32;
  const wFloor = coarse || compact ? 44 : 24;
  const sel = "a[href], button, input:not([type=hidden]), textarea, select, summary, [role=button], [role=tab], [role=combobox], [role=checkbox], [role=radio], [role=switch]";
  const all = [...document.querySelectorAll<HTMLElement>(scope.split(",").map((s) => `${s.trim()} :is(${sel})`).join(", "))];
  const seen = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  // The old per-spec number (smallest visible box, hidden native selects included), kept for the before/after count.
  const old = all.filter(seen).map((e) => Math.round((["checkbox", "radio"].includes((e as HTMLInputElement).type) && e.closest("label") ? e.closest("label")! : e).getBoundingClientRect().height));
  const name = (e: HTMLElement) => {
    const input = e as HTMLInputElement;
    const by = e.getAttribute("aria-labelledby");
    const ref = by ? by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ") : "";
    const img = e.querySelector("img[alt], svg[aria-label]");
    return (e.getAttribute("aria-label") || ref || [...(input.labels ?? [])].map((l) => l.textContent).join(" ") || e.textContent || e.title ||
      (["submit", "button", "reset"].includes(input.type) ? input.value : "") || img?.getAttribute("alt") || img?.getAttribute("aria-label") || "").trim();
  };
  const under: string[] = [];
  const unnamedBy: string[] = [];
  const sizes: number[] = [];
  for (const e of all) {
    if (e.closest("[aria-hidden=true], [inert], [hidden]")) continue;
    if (e.closest("details:not([open])") && !e.closest("summary")) continue; // closed <details> body: Chrome still gives it a box
    const cs = getComputedStyle(e);
    if (cs.visibility === "hidden" || cs.display === "none") continue;
    if (!name(e)) unnamedBy.push(`${e.tagName.toLowerCase()}${e.dataset.slot ? `[${e.dataset.slot}]` : ""}${e.id ? `#${e.id}` : ""}`);
    const input = e as HTMLInputElement;
    const tick = ["checkbox", "radio"].includes(input.type);
    const label = tick ? (input.labels?.[0] ?? null) : null;
    const r0 = e.getBoundingClientRect();
    if (!label && (r0.width <= 2 || r0.height <= 2)) continue; // visually hidden native input (Radix Select, sr-only)
    if (r0.right <= 0) continue; // off-screen until focused (skip link)
    const own = [...(e.parentElement?.childNodes ?? [])].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join("");
    if (e.tagName === "A" && sentence(cs.display, !!e.closest("nav"), own)) continue;
    const track = e.closest<HTMLElement>("[data-slot=form-segmented]");
    const box: HTMLElement = label && seen(label) ? label : e;
    const r = box.getBoundingClientRect();
    let [top, left, bottom, right] = [r.top, r.left, r.bottom, r.right];
    for (const p of ["::before", "::after"]) {
      const ps = getComputedStyle(box, p);
      if (ps.content === "none" || ps.display === "none" || ps.position !== "absolute" || getComputedStyle(box).position === "static") continue;
      const px = (v: string) => (v.endsWith("px") ? parseFloat(v) : 0);
      top = Math.min(top, r.top + px(ps.top));
      bottom = Math.max(bottom, r.bottom - px(ps.bottom));
      left = Math.min(left, r.left + px(ps.left));
      right = Math.max(right, r.right - px(ps.right));
    }
    const pe = box.parentElement;
    const parent = pe?.getBoundingClientRect();
    const bordered = pe ? parseFloat(getComputedStyle(pe).borderTopWidth) > 0 || parseFloat(getComputedStyle(pe).borderBottomWidth) > 0 : false;
    if (parent && bordered && parent.height - (bottom - top) <= 2 && parent.height >= bottom - top) [top, bottom] = [parent.top, parent.bottom];
    const h = Math.round(bottom - top);
    const w = Math.round(right - left);
    const clinical = /--target-clinical/.test(e.className.toString()) || /--target-clinical/.test(track?.className.toString() ?? "");
    const need = clinical ? 52 : track && !compact && !coarse ? 24 : floor;
    sizes.push(h);
    if (h < need || w < wFloor) {
      const text = name(e).replace(/\s+/g, " ").slice(0, 30);
      under.push(`${e.tagName.toLowerCase()}${e.dataset.slot ? `[${e.dataset.slot}]` : ""}${tick ? `[${input.type}]` : ""}:${text}@${h}x${w}<${need}`);
    }
  }
  return { minTarget: sizes.length ? Math.min(...sizes) : null, floor, under: under.slice(0, 8), unnamed: unnamedBy.length, unnamedBy: unnamedBy.slice(0, 5), rawMin: old.length ? Math.min(...old) : null };
}

// `page` is a Playwright Page (the specs type it by hand, so it is taken structurally).
export async function targets(p: object, scope = "main, [role=dialog]"): Promise<Targets & { touch?: Pick<Targets, "minTarget" | "floor" | "under"> }> {
  const page = p as Page;
  // A string expression, so `sentenceLink` (unit-tested in tests/ui/layout-rule.test.ts) runs in the page unchanged.
  const run = () => page.evaluate<Targets>(`(${probe})(${JSON.stringify({ scope })}, ${sentenceLink})`);
  const fine = await run();
  const tablet = await page.evaluate(() => innerWidth >= 768 && innerWidth < 1024 && !matchMedia("(pointer: coarse)").matches, null);
  if (!tablet) return fine;
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
    const t = await run();
    return { ...fine, touch: { minTarget: t.minTarget, floor: t.floor, under: t.under } };
  } finally {
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false }).catch(() => {});
    await cdp.detach().catch(() => {});
  }
}

// The runner's and the specs' rule for a layout entry (see the header).
export const targetBad = (v: { under?: string[]; touch?: { under: string[] } }) => (v.under?.length ?? 0) > 0 || (v.touch?.under.length ?? 0) > 0;
