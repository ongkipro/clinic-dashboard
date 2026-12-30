// One library (DEC-384): the vendor console is built from src/components, as the clinic app is, and differs in its accent alone.
// - no page has a style sheet of its own
// - no style attribute reaches the console (SEC-21, vendorCsp in src/proxy.ts), and no layer that writes a style element
// - Beranda, the first page built from the library alone, draws the parts of Ringkasan Owner
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Around, Home } from "../../src/modules/vendor/home/home";

const h = vi.hoisted(() => ({ home: null as unknown, gate: null as unknown, path: "/vendor" }));
vi.mock("next/navigation", async (orig) => ({ ...(await orig<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => h.path }));
vi.mock("../../src/app/vendor/_lib/server", () => ({ consoleGate: async () => h.gate, vendorPool: async () => ({}), gateOf: vi.fn() }));
vi.mock("../../src/modules/vendor/home/home", () => ({ readHome: async () => ({ ok: true, data: h.home }) }));

import BerandaPage, { billTimes, clinicStates } from "../../src/app/vendor/page";
import VendorLoading from "../../src/app/vendor/loading";
import { Attentions, ConsoleShell, ListEmpty, PageHead, PermissionState, VENDOR_ROLES } from "../../src/app/vendor/_lib/shell";

const VENDOR = join("src", "app", "vendor");
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
const read = (f: string) => readFileSync(f, "utf8");
const sources = files(VENDOR);
const SHARED_SHEETS = ["(auth)/auth.module.css", "components/shell/shell.module.css"];

describe("the console has no look of its own", () => {
  it("no style sheet under src/app/vendor, and no page asks for one", () => {
    const sheets = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sheets(join(dir, e.name)) : /\.(?:css|scss|sass|less)$/.test(e.name) ? [join(dir, e.name)] : []));
    expect(sheets(VENDOR)).toEqual([]);
    // The entry screens (sign-in, invitation, recovery) share the sheet of the clinic's sign-in; a page behind the frame takes none.
    const taken = sources.flatMap((f) => [...read(f).matchAll(/from "([^"]+\.css)"/g)].map((m) => m[1].replace(/^(?:\.\.?\/)+/, "")));
    expect([...new Set(taken)].sort()).toEqual(SHARED_SHEETS);
  });
});

describe("nothing the console's CSP refuses", () => {
  const STYLE = /\bstyle=[{"]/;
  it("no style attribute in a source of the console", () => {
    expect(sources.filter((f) => STYLE.test(read(f)))).toEqual([]);
  });
  it("nor in a shared part the console reaches", () => {
    const at = (from: string, spec: string) => ["", ".tsx", ".ts", "/index.ts", "/index.tsx"].map((x) => normalize(join(dirname(from), spec)) + x).find((p) => /\.tsx?$/.test(p) && existsSync(p));
    const seen = new Set<string>();
    const todo = [...sources];
    for (let f = todo.pop(); f; f = todo.pop()) {
      if (seen.has(f)) continue;
      seen.add(f);
      for (const m of read(f).matchAll(/(?:from|import)\s+"(\.[^"]+)"/g)) { const to = at(f, m[1]); if (to) todo.push(to); }
    }
    const shared = [...seen].filter((f) => f.startsWith(join("src", "components")));
    expect(shared.length).toBeGreaterThan(40);
    // worked-row.tsx sets one only after a press, in the browser, where the CSP lets React write it.
    expect(shared.filter((f) => STYLE.test(read(f)) && !f.endsWith("worked-row.tsx"))).toEqual([]);
  });
  // The checkbox and the switch of Radix write a hidden field with a style attribute on the server. Radix locks the scroll of the page with a style element, and a chart writes its colours in one. pop-layer.tsx, a native <dialog>, <details> and
  // native-select.tsx and a
  // native checkbox do the same work here.
  it("no page takes a part that writes a style element or a hidden field with a style", () => {
    const refused = /from "[^"]*components\/ui\/(?:dialog|alert-dialog|drawer|select|form-select|form-sheet|checkbox|switch|dropdown-menu|command|chart)"/;
    expect(sources.filter((f) => refused.test(read(f)))).toEqual([]);
  });
});

const day = (days: number, n: number) => ({ tenant_id: `t${n}`, name: `Klinik Sintetis ${n}`, number: `INV-${n}`, due: "2026-12-29", days });
const HOME = {
  at: "2026-12-29T03:00:00Z", queue: [], clinics: { live: 6, preparing: 2, suspended: 1, exit: 0 }, preparing: [], trouble: [], sessions: [], actions: [],
  bills: [day(-3, 1), day(-1, 2), day(0, 3), day(7, 4), day(8, 5), day(14, 6)],
} as unknown as Home;
const AROUND: Around = { todo: { transfer: 2 }, sessions: [], clinics: [{ id: "c1", name: "Klinik Sintetis", state: "live", codes: ["PST"] }] };

describe("the frame and the parts of the console", () => {
  const shell = (current = "/vendor/tenant", leaf?: string) => renderToStaticMarkup(ConsoleShell({
    user: { staffId: "s", name: "Staf Sintetis", roles: ["platform_owner"], around: AROUND, sessions: [{ id: "x1", tenantId: "c1", tenantName: "Klinik Sintetis", endsAt: "2026-12-29T05:00:00Z" }] }, current, leaf, children: "ISI",
  }));
  it("no style attribute in the frame, the loading state, a refusal and an empty list", () => {
    for (const html of [shell(), shell("/vendor/tenant", "Klinik Sintetis"), renderToStaticMarkup(VendorLoading()), renderToStaticMarkup(PermissionState({ title: "Tim", href: "/vendor/tim" })), renderToStaticMarkup(ListEmpty({ title: "Belum ada data." }))]) {
      expect(html).not.toMatch(/ style=/);
    }
  });
  it("the entry screens never wait behind the frame of somebody who is signed in", () => {
    const at = (path: string) => { h.path = path; try { return renderToStaticMarkup(VendorLoading()); } finally { h.path = "/vendor"; } };
    for (const e of readdirSync(VENDOR).filter((d) => existsSync(join(VENDOR, d, "page.tsx")))) {
      const entry = read(join(VENDOR, e, "page.tsx")).includes("entry-frame");
      expect(at(`/vendor/${e}`).includes("sidebar"), e).toBe(!entry);
    }
    expect(at("/vendor/masuk/bantuan")).not.toContain("sidebar");
    expect(at("/vendor/pemulihan/ajukan")).toContain("sidebar");
  });
  it("a matter wears the plate of its page; a sentence that leads nowhere keeps the box of the strip on a phone", () => {
    const strip = (items: Parameters<typeof Attentions>[0]["items"]) => renderToStaticMarkup(Attentions({ items }));
    expect(strip([{ text: "Dua pengajuan.", href: "/vendor/tagihan?x=1#menunggu" }])).toMatch(/data-slot="tile"[\s\S]*Dua pengajuan\./);
    expect(strip([{ text: "Dua pengajuan.", href: "#menunggu" }])).not.toContain('data-slot="tile"');
    expect(strip([{ text: "Dua pengajuan.", href: "#menunggu" }])).toContain("max-[699px]:border-0");
    expect(strip([{ text: "Sedang ditutup." }])).not.toContain("max-[699px]:border-0");
  });
  it("has the drawer, both account menus and the search as layers the browser opens itself", () => {
    const html = shell();
    for (const id of ["menu-konsol", "akun-konsol", "akun-konsol-atas"]) {
      expect(html, id).toMatch(new RegExp(`id="${id}" popover="auto"`));
      expect(html.toLowerCase(), id).toContain(`popovertarget="${id}"`);
    }
    expect(html).toMatch(/<dialog id="cari-konsol"/);
    expect(html.match(/href="#konten"/g)).toHaveLength(1);
    expect(html.match(/id="konten"/g)).toHaveLength(1);
  });
  it("the running support session stands above the page, with its end and its button", () => {
    const html = shell();
    expect(html).toMatch(/role="status"[^>]*data-tone="warning"[^>]*data-support-session="x1"/);
    expect(html).toContain("Sesi dukungan: Klinik Sintetis, berakhir ");
  });
  it("a record has one way back, to its list", () => {
    expect(shell("/vendor/tenant", "Klinik Sintetis")).toMatch(/<main[^>]*>[\s\S]*href="\/vendor\/tenant"[\s\S]*ISI/);
    expect(renderToStaticMarkup(PageHead({ href: "/vendor/tenant", lead: "Penjelasan." }))).toMatch(/<h1[^>]*>[\s\S]*Klinik[\s\S]*Penjelasan\./);
  });
});

describe("Beranda from the library alone", () => {
  it("draws no style attribute, for every role", async () => {
    h.home = HOME;
    for (const role of VENDOR_ROLES) {
      h.gate = { kind: "ok", caller: {}, user: { staffId: "s", name: "Staf Sintetis", roles: [role], around: AROUND } };
      const html = renderToStaticMarkup(await BerandaPage());
      expect(html, role).not.toMatch(/ style=/);
      expect(html, role).toContain('aria-label="Klinik menurut keadaan"');
    }
  });
  it("counts only what its reader gave: every bill once, every clinic once", () => {
    expect(clinicStates(HOME.clinics).map((x) => x.value)).toEqual(["6", "2", "1", "0"]);
    expect(billTimes(HOME.bills!).map((x) => x.amount)).toEqual([2, 2, 2]);
    expect(billTimes([])!.map((x) => x.amount)).toEqual([0, 0, 0]);
  });
  it("cards in the lower grid fit their own height instead of stretching beside a taller card", async () => {
    h.home = HOME;
    h.gate = { kind: "ok", caller: {}, user: { staffId: "s", name: "Staf Sintetis", roles: ["platform_owner"], around: AROUND } };
    const html = renderToStaticMarkup(await BerandaPage());
    for (const id of ["gangguan", "tagihan"]) {
      const cls = new RegExp(`<section id="${id}"[^>]*class="([^"]*)"`).exec(html)?.[1] ?? "";
      expect(cls, id).toContain("h-auto");
      expect(cls, id).not.toContain("h-full");
    }
  });
});
