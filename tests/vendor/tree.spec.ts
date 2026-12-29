// T-129 (PR-87, 19 §3) — vendor console tree, vendor UI subset. No database: the console gate and the vendor pool are replaced, the
// pages and the shell are the real ones.
//  1. scenario PR-87 as PRD §8 states it (read from the PRD): each vendor role sees exactly its pages and no other; the tree is 19 §3
//     (same pages, same order) and every page is mounted;
//  2. a page refuses a role that is not in its row before any reader runs, and a malformed ?tenant= is not found;
//  3. Sesi Dukungan never renders the session's free-text purpose, the operator or a table name;
//  4. the pages without a reader say so and render no control.
// Not here (needs a running server): browser evidence at 390/820/1180/1440 and the CSP nonce (tests/platform/hosts.spec.ts).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Role = "platform_owner" | "onboarding" | "support" | "vendor_finance" | "vendor_auditor";
type Gate = { kind: "signed-out" } | { kind: "enrol-totp" } | { kind: "refused"; reason: string }
  | { kind: "ok"; caller: { token: string; ip: string }; user: { staffId: string; name: string; roles: Role[] } };

const h = vi.hoisted(() => ({
  gate: { kind: "signed-out" } as unknown,
  tenants: { ok: true, data: { rows: [] as unknown[] } } as unknown,
  sessions: { ok: true, rows: [] as unknown[] } as unknown,
  actions: { ok: true, rows: [] as unknown[], people: [] as unknown[] } as unknown,
  profile: {
    ok: true,
    profile: {
      legalName: "PT Vendor Sintetis",
      nib: "1234567890123",
      pseNumber: "PSE-001",
      npwp: "123456789012345",
      metaBusinessId: "123456",
      website: "https://vendor-sintetis.test",
      privacyUrl: "https://vendor-sintetis.test/privasi",
      supportEmail: "dukungan@vendor-sintetis.test",
      supportPhone: "+6281234567890",
      placeholderFields: [],
      storageLocations: [{ kind: "database", provider: "vultr", region: "sgp", country: "SG" }],
      isPkp: false,
      pkpEffectiveFrom: null,
      residencyOpinionOutcome: "positive",
      residencyOpinionDate: "2026-11-01",
      residencyOpinionRef: "DEC-120",
      updatedAt: "2026-11-25T02:00:00Z",
    },
    goLiveBlockers: [] as string[],
    evidence: [] as unknown[],
    ipEnforced: false,
    allowlistCount: 0,
  } as unknown,
  flags: { ok: true, writesOpen: false, catalogue: [] as unknown[], assignments: [] as unknown[] } as unknown,
  templates: { ok: true, rows: [] as unknown[] } as unknown,
  auditExport: { ok: true, count: 0, rows: [] as unknown[] } as unknown,
  queries: [] as { sql: string; args: unknown[] }[],
  tenantCalls: 0,
}));
vi.mock("next/navigation", async (orig) => {
  const actual = await orig<typeof import("next/navigation")>();
  return { ...actual, useRouter: () => ({ refresh: vi.fn() }) };
});
vi.mock("../../src/app/vendor/_lib/server", () => ({
  consoleGate: async () => h.gate,
  vendorOrigin: () => "https://vendor.test.local",
  ipHeader: () => "x-forwarded-for",
  vendorAuth: async () => ({
    checkSession: async () => ({ gate: "ok", token: "tok-route-test" }),
  }),
  call: async () => { h.tenantCalls += 1; return h.tenants; },
  vendorPool: async () => ({
    query: async (sql: string, args: unknown[]) => {
      h.queries.push({ sql, args });
      if (sql.includes("vendor_console_actions_list")) return { rows: [{ r: h.actions }] };
      if (sql.includes("vendor_console_actions_export")) return { rows: [{ r: h.auditExport }] };
      if (sql.includes("vendor_console_profile")) return { rows: [{ r: h.profile }] };
      if (sql.includes("vendor_console_flags")) return { rows: [{ r: h.flags }] };
      if (sql.includes("vendor_console_templates_list")) return { rows: [{ r: h.templates }] };
      return { rows: [{ r: h.sessions }] };
    },
  }),
}));
// The sign-out button needs the app router; the tree does not.
vi.mock("../../src/app/vendor/_lib/sign-out", () => ({ VendorSignOut: () => null }));

import { POST as consolePost } from "../../src/app/vendor/api/console/[action]/route";
import { actionLabel, reasonLabel } from "../../src/app/vendor/audit/labels";
import AuditPage from "../../src/app/vendor/audit/page";
import FlagPage from "../../src/app/vendor/flag/page";
import IntegrasiPage from "../../src/app/vendor/integrasi/page";
import OnboardingPage from "../../src/app/vendor/onboarding/page";
import PengajuanDemoPage from "../../src/app/vendor/pengajuan-demo/page";
import ProfilPage from "../../src/app/vendor/profil/page";
import SesiPage from "../../src/app/vendor/sesi/page";
import TagihanPage from "../../src/app/vendor/tagihan/page";
import TemplatPage from "../../src/app/vendor/templat/page";
import { ConsoleShell, mayOpen, navFor, tenantParam, VENDOR_NAV, VENDOR_ROLE_LABEL, VENDOR_ROLES } from "../../src/app/vendor/_lib/shell";

const ROOT = join(import.meta.dirname, "../..");
const VENDOR = join(ROOT, "src/app/vendor");
const pageFile = (href: string) => join(VENDOR, href.replace(/^\/vendor\/?/, ""), "page.tsx");

const T1 = "0193a000-0000-7000-8000-000000000001";
const T2 = "0193a000-0000-7000-8000-000000000002";
const signedIn = (...roles: Role[]): Gate => ({ kind: "ok", caller: { token: "t", ip: "203.0.113.7" }, user: { staffId: "s", name: "Staf Vendor", roles } });
type Query = Record<string, string | string[] | undefined>;
type Page = (p: { searchParams: Promise<Query> }) => Promise<React.ReactNode>;
const open = async (page: Page, q: Query = {}) => renderToStaticMarkup(await page({ searchParams: Promise.resolve(q) }));
const main = (html: string) => /<main[^>]*>([\s\S]*)<\/main>/.exec(html)?.[1] ?? "";
const sidebar = (html: string) => [.../<nav[^>]*aria-label="Konsol Pengelola"[^>]*>([\s\S]*?)<\/nav>/.exec(html)![1].matchAll(/href="([^"]+)"/g)].map((m) => m[1]);

// The exact sidebar of each role (19 §3 order) — matches BOTH PRD §8 scenario "PR-87 vendor console tree"
// AND the reconciled 19 §3 Roles column (Onboarding: onboarding + platform_owner per D1; Tagihan Server:
// vendor_finance + platform_owner + vendor_auditor per T-103). Both sources are parsed and asserted below.
const MENU: Record<Role, string[]> = {
  platform_owner: ["Beranda", "Klinik", "Penyiapan Klinik", "Pengajuan Demo", "Tagihan Server", "Gangguan & Pengumuman", "Kesehatan Sistem", "Situs Klinik", "Sesi Dukungan", "Pemulihan Akses", "Tim", "Catatan Aktivitas", "Profil Perusahaan", "Dokumen Klinik"],
  onboarding: ["Beranda", "Klinik", "Penyiapan Klinik", "Pengajuan Demo", "Gangguan & Pengumuman", "Situs Klinik", "Sesi Dukungan", "Pemulihan Akses"],
  support: ["Beranda", "Klinik", "Gangguan & Pengumuman", "Kesehatan Sistem", "Situs Klinik", "Sesi Dukungan", "Pemulihan Akses"],
  vendor_finance: ["Beranda", "Klinik", "Tagihan Server", "Gangguan & Pengumuman"],
  vendor_auditor: ["Beranda", "Klinik", "Tagihan Server", "Gangguan & Pengumuman", "Sesi Dukungan", "Catatan Aktivitas"],
};
// The six pages of this subset and the roles that may open them.
const PAGES: { href: string; title: string; heading?: string; page: Page; roles: Role[]; tenantParam: boolean }[] = [
  { href: "/vendor/sesi", title: "Sesi Dukungan", page: SesiPage, roles: ["onboarding", "support", "platform_owner", "vendor_auditor"], tenantParam: true },
  { href: "/vendor/audit", title: "Catatan Aktivitas", page: AuditPage, roles: ["platform_owner", "vendor_auditor"], tenantParam: true },
  { href: "/vendor/templat", title: "Dokumen Klinik", page: TemplatPage, roles: ["platform_owner"], tenantParam: true },
  { href: "/vendor/profil", title: "Profil Perusahaan", page: ProfilPage, roles: ["platform_owner"], tenantParam: true },
  { href: "/vendor/flag", title: "Fitur Khusus Klinik", heading: "Situs Klinik", page: FlagPage, roles: ["platform_owner"], tenantParam: true },
];
// G-09 / G-10 (HYG-AUDIT-1): Onboarding and Tagihan Server judge the gate and the role the same way. They carry real controls and
// client code, so they join only the gate and role-refusal checks, not the read-only page checks below. HYG-AUDIT-94: Pengajuan
// Demo likewise (its detail page carries the state form).
const GATED: { href: string; title: string; page: Page; roles: Role[] }[] = [
  ...PAGES,
  { href: "/vendor/onboarding", title: "Penyiapan Klinik", page: OnboardingPage as Page, roles: ["onboarding", "platform_owner"] },
  { href: "/vendor/pengajuan-demo", title: "Pengajuan Demo", page: PengajuanDemoPage as Page, roles: ["platform_owner", "onboarding"] },
  { href: "/vendor/tagihan", title: "Tagihan Server", page: TagihanPage as Page, roles: ["vendor_finance", "platform_owner", "vendor_auditor"] },
];

beforeEach(() => {
  h.gate = { kind: "signed-out" };
  h.tenants = { ok: true, data: { rows: [{ id: T1, state: "live", name: "PT Sintetis Satu", branches: 2 }, { id: T2, state: "onboarding", name: null, branches: 1 }] } };
  h.sessions = { ok: true, rows: [] };
  h.queries.length = 0;
  h.tenantCalls = 0;
});

describe("scenario PR-87 vendor console tree", () => {
  // The scenario's own words → the role (PR-57, IAM-10 names).
  const ACTOR: Record<string, Role> = {
    "a platform owner": "platform_owner", "an onboarding specialist": "onboarding", "a support operator": "support", "vendor finance": "vendor_finance", "a vendor auditor": "vendor_auditor",
  };
  // The role lists as PRD §8 states them (amended 2026-11-25: one list per vendor role instead of one all-pages list for the platform owner).
  function scenario(): { lists: Record<Role, string[]>; rest: string } {
    const prd = readFileSync(join(ROOT, "tests/contracts/02-prd-contracts.md"), "utf8");
    const blocks = [...prd.matchAll(/^Scenario: PR-87 vendor console tree\n((?:  .+\n)+)/gm)];
    expect(blocks).toHaveLength(1);
    const lines = blocks[0][1].trimEnd().split("\n").map((l) => l.trim());
    expect(lines[0]).toBe("Given one vendor staff member for each vendor role");
    expect(lines[1]).toBe("When the vendor console opens");
    const lists = {} as Record<Role, string[]>;
    for (const l of lines.slice(2, -1)) {
      const m = /^(?:Then|And) (.+?) sees (.+)$/.exec(l);
      expect(m, l).not.toBeNull();
      expect(ACTOR[m![1]], m![1]).toBeDefined();
      expect(lists[ACTOR[m![1]]], `${m![1]} listed twice`).toBeUndefined();
      lists[ACTOR[m![1]]] = m![2].split(/, | and /);
    }
    return { lists, rest: lines.at(-1)! };
  }

  it("each vendor role sees exactly the pages the scenario lists for it, and no other", () => {
    const { lists, rest } = scenario();
    expect(Object.keys(lists).sort()).toEqual([...VENDOR_ROLES].sort());
    // The scenario and this file's table say the same thing …
    expect(lists).toEqual(MENU);
    for (const role of VENDOR_ROLES) {
      // … the navigation gives the role exactly that list, in 19 §3 order …
      expect(navFor([role]).map((p) => p.label), role).toEqual(lists[role]);
      // … and the rendered console shows those links and no link of any other page.
      const html = renderToStaticMarkup(ConsoleShell({ user: { staffId: "s", name: "Staf", roles: [role] }, current: "/vendor/tenant", children: null }));
      expect(sidebar(html), role).toEqual(lists[role].map((l) => VENDOR_NAV.find((p) => p.label === l)!.href));
      for (const p of VENDOR_NAV.filter((x) => x.menu !== false && !lists[role].includes(x.label))) {
        expect(html, `${role} must not see ${p.label}`).not.toContain(`href="${p.href}"`);
        expect(mayOpen([role], p.href), `${role} must not open ${p.label}`).toBe(false);
      }
    }
    expect(rest).toBe("And no role sees a page outside its list, and every sidebar page of the console tree is listed for at least one role");
  });

  it("every page of the console tree is listed for at least one role, and every listed page is a tree page", () => {
    const { lists } = scenario();
    const tree = VENDOR_NAV.filter((p) => p.menu !== false).map((p) => p.label);
    expect(tree).toEqual(["Beranda", "Klinik", "Penyiapan Klinik", "Pengajuan Demo", "Tagihan Server", "Gangguan & Pengumuman", "Kesehatan Sistem", "Situs Klinik", "Sesi Dukungan", "Pemulihan Akses", "Tim", "Catatan Aktivitas", "Profil Perusahaan", "Dokumen Klinik"]);
    const listed = new Set(Object.values(lists).flat());
    expect(tree.filter((l) => !listed.has(l))).toEqual([]);
    expect([...listed].filter((l) => !tree.includes(l))).toEqual([]);
    // Who each page is for, read back from the scenario (the role matrix in one place).
    const who = Object.fromEntries(tree.map((l) => [l, VENDOR_ROLES.filter((r) => lists[r].includes(l))]));
    expect(who).toEqual({
      Beranda: [...VENDOR_ROLES],
      Klinik: [...VENDOR_ROLES],
      "Penyiapan Klinik": ["platform_owner", "onboarding"],
      "Pengajuan Demo": ["platform_owner", "onboarding"],
      "Tagihan Server": ["platform_owner", "vendor_finance", "vendor_auditor"],
      "Gangguan & Pengumuman": [...VENDOR_ROLES],
      "Kesehatan Sistem": ["platform_owner", "support"],
      "Situs Klinik": ["platform_owner", "onboarding", "support"],
      "Sesi Dukungan": ["platform_owner", "onboarding", "support", "vendor_auditor"],
      "Pemulihan Akses": ["platform_owner", "onboarding", "support"],
      Tim: ["platform_owner"],
      "Catatan Aktivitas": ["platform_owner", "vendor_auditor"],
      "Profil Perusahaan": ["platform_owner"],
      "Dokumen Klinik": ["platform_owner"],
    });
  });

  it("the tree is 19 §3: the same pages in the same order, matching the 19 §3 Roles column, each mounted", () => {
    const spec = readFileSync(join(ROOT, "tests/contracts/19-navigation-catalogue.md"), "utf8");
    const section = /^## 3\. [\s\S]*?(?=^## 4\. )/m.exec(spec)![0];
    const parsed = [...section.matchAll(/^\| ([^|]+?) \| [^|]*\| ([^|]+?) \| [^|]*\| [^|]*\|$/gm)]
      .map((m) => ({ page: m[1].trim(), rolesCell: m[2].trim() }))
      .filter((r) => r.page !== "Page" && !/^-+$/.test(r.page));
    expect(parsed).toHaveLength(18);
    expect(VENDOR_NAV.map((p) => p.label)).toEqual(parsed.map((r) => r.page));
    expect(new Set(VENDOR_NAV.map((p) => p.href)).size).toBe(VENDOR_NAV.length);
    expect(VENDOR_NAV.filter((p) => !existsSync(pageFile(p.href))).map((p) => p.href)).toEqual([]);
    // Detail Klinik is reached from a tenant row, the other three are tabs of Situs Klinik (AU-growth-vendor-32): never in the sidebar.
    expect(VENDOR_NAV.filter((p) => p.menu === false).map((p) => p.label)).toEqual(["Detail Klinik", "Sambungan API", "Fitur Khusus Klinik", "Desain Situs Klinik"]);
    // Reconciled 19 §3 Roles column MUST match VENDOR_NAV roles for every row!
    const parseSpecRoles = (cell: string): Role[] => {
      if (/all vendor roles|vendor roles per iam-10/i.test(cell)) return [...VENDOR_ROLES];
      const rules: [RegExp, Role][] = [
        [/platform owner/i, "platform_owner"],
        [/onboarding/i, "onboarding"],
        [/support/i, "support"],
        [/vendor finance/i, "vendor_finance"],
        [/vendor auditor/i, "vendor_auditor"],
      ];
      return rules.filter(([re]) => re.test(cell)).map(([, role]) => role);
    };
    for (const r of parsed) {
      const nav = VENDOR_NAV.find((p) => p.label === r.page)!;
      expect([...nav.roles].sort(), `19 §3 Roles mismatch on ${r.page}: "${r.rolesCell}"`).toEqual(parseSpecRoles(r.rolesCell).sort());
    }
  });
});

describe("role-filtered sidebar (NAV-1: absent, never disabled)", () => {
  for (const role of VENDOR_ROLES) {
    it(`${role}: exactly its pages, every link mounted; Keamanan Akun in the account menu`, () => {
      expect(navFor([role]).map((p) => p.label)).toEqual(MENU[role]);
      const html = renderToStaticMarkup(ConsoleShell({ user: { staffId: "s", name: "Staf", roles: [role] }, current: "/vendor/tenant", children: null }));
      const links = sidebar(html);
      expect(links).toEqual(navFor([role]).map((p) => p.href));
      expect(html).toContain('href="/vendor/keamanan"'); // in the account menu
      expect(links.filter((x) => !existsSync(pageFile(x)))).toEqual([]);
      for (const p of VENDOR_NAV) if (!MENU[role].includes(p.label) && p.menu !== false) expect(html, p.label).not.toContain(`>${p.label.replace("&", "&amp;")}<`);
      expect(html.replace(/ class="[^"]*"/g, "")).not.toMatch(/disabled/); // the attribute; the class names of the library speak of it too
    });
  }

  it("Penyiapan Klinik is listed for onboarding and the platform owner only", () => {
    expect(VENDOR_ROLES.filter((r) => navFor([r]).some((p) => p.href === "/vendor/onboarding"))).toEqual(["platform_owner", "onboarding"]);
  });

  it("several roles see the union once; no role, nothing", () => {
    expect(navFor(["vendor_finance", "support"]).map((p) => p.label)).toEqual(["Beranda", "Klinik", "Tagihan Server", "Gangguan & Pengumuman", "Kesehatan Sistem", "Situs Klinik", "Sesi Dukungan", "Pemulihan Akses"]);
    // A platform owner who also holds support sees the whole tree.
    expect(navFor(["platform_owner", "support"]).map((p) => p.label)).toHaveLength(14);
    expect(navFor([])).toEqual([]);
  });

  it("mayOpen is exactly the sidebar: a page is open to the roles that have its link, and nothing outside the tree is open", () => {
    for (const p of PAGES) expect(VENDOR_ROLES.filter((r) => mayOpen([r], p.href)), p.href).toEqual(VENDOR_ROLES.filter((r) => p.roles.includes(r)));
    for (const r of VENDOR_ROLES) for (const p of VENDOR_NAV.filter((x) => x.menu !== false)) expect(mayOpen([r], p.href), `${r} ${p.href}`).toBe(navFor([r]).some((x) => x.href === p.href));
    // 19 §3: finance is not on Sesi Dukungan; the auditor is not on Profil Perusahaan.
    expect(mayOpen(["vendor_finance"], "/vendor/sesi")).toBe(false);
    expect(mayOpen(["vendor_auditor"], "/vendor/profil")).toBe(false);
    for (const x of ["/vendor/keamanan", "/vendor/unknown", "/vendor/sesi/", "/VENDOR/SESI", ""]) expect(mayOpen(["platform_owner"], x), x).toBe(false);
    expect(mayOpen([], "/vendor/tenant")).toBe(false);
  });
});

describe("?tenant= is one well-formed tenant id or absent", () => {
  it("tenantParam", () => {
    expect(tenantParam(undefined)).toEqual({ kind: "none" });
    expect(tenantParam(T1)).toEqual({ kind: "tenant", id: T1 });
    for (const bad of ["", " ", "1", "null", T1.toUpperCase(), `${T1} `, `${T1}'--`, T1.slice(0, 35), [T1], [T1, T2], []]) expect(tenantParam(bad), JSON.stringify(bad)).toEqual({ kind: "invalid" });
  });
});

describe("the six pages (plus Onboarding and Tagihan Server for the gate and role): gate first, role next, then the request", () => {
  for (const p of GATED) {
    it(`${p.href}: no session → sign-in; no TOTP → enrolment; a refused account sees no page`, async () => {
      await expect(open(p.page)).rejects.toMatchObject({ digest: expect.stringContaining("/vendor/masuk") });
      h.gate = { kind: "enrol-totp" };
      await expect(open(p.page)).rejects.toMatchObject({ digest: expect.stringContaining("/vendor/aktifkan-2fa") });
      h.gate = { kind: "refused", reason: "ip_not_allowed" };
      const html = await open(p.page);
      expect(html).toContain("Konsol belum bisa dibuka");
      expect(html).not.toContain('aria-label="Konsol Pengelola"');
      expect(h.tenantCalls + h.queries.length).toBe(0);
    });

    it(`${p.href}: a role outside ${p.roles.join(", ")} gets the permission state and no reader runs`, async () => {
      for (const role of VENDOR_ROLES.filter((r) => !p.roles.includes(r))) {
        h.gate = signedIn(role);
        // Even with a malformed ?tenant=: the role is judged before the request is read.
        const html = main(await open(p.page, { tenant: "x" }));
        expect(html, role).toContain(`Anda tidak memiliki akses ke ${p.title}.`);
        // The state names the roles the page is for and offers the way back to Beranda (visual /vendor/integrasi, /vendor/sesi).
        const text = html.replace(/<[^>]+>/g, "").trim();
        expect(text, role).toMatch(new RegExp(`^${p.title}Anda tidak memiliki akses ke ${p.title}\\.Halaman ini untuk peran .+\\.Buka Beranda$`));
        const named = p.roles.map((r) => VENDOR_ROLE_LABEL[r]);
        if (named.length > 1) expect(text, role).toMatch(new RegExp(` atau (${named.join("|")})\\.Buka Beranda$`));
        // DESIGN.md Illustration: never a drawing on a money or audit page.
        if (["/vendor/tagihan", "/vendor/audit"].includes(p.href)) expect(html, role).not.toContain("data-art");
        for (const r of p.roles) expect(text, `${role}: names ${r}`).toContain(VENDOR_ROLE_LABEL[r]);
      }
      expect(h.tenantCalls + h.queries.length).toBe(0);
    });
  }
});

describe("the six read-only pages: allowed roles, tenant parameter, server-only page", () => {
  for (const p of PAGES) {

    it(`${p.href}: each allowed role opens it; no inline style or form action (read-only pages have no form controls)`, async () => {
      // HYG-AUDIT-2: Sesi Dukungan (G-03 Ajukan / Perpanjang / Akhiri) and Profil Vendor (G-28 / A-19 forms) carry controls now.
      const wiredActions = ["/vendor/audit", "/vendor/templat", "/vendor/sesi", "/vendor/profil", "/vendor/flag"].includes(p.href);
      for (const role of p.roles) {
        h.gate = signedIn(role);
        const html = await open(p.page);
        expect(main(html), role).toContain(`<h1`);
        expect(main(html), role).toContain(p.heading ?? p.title); // Fitur Khusus is a tab of Situs Klinik
        expect(html, role).not.toMatch(/\sstyle=|\saction=/);
        if (!wiredActions) {
          expect(main(html), role).not.toMatch(/<form|<button|<input|<select|<textarea/);
        }
        // The sidebar marks this page as current: every role that may open a page has its link.
        expect(/<a\b[^>]*aria-current="page"[^>]*>/.exec(html)?.[0] ?? "", role).toContain(`href="${p.heading ? "/vendor/domain" : p.href}"`);
      }
    });

    if (p.tenantParam) {
      it(`${p.href}: a malformed or repeated ?tenant= is not found`, async () => {
        h.gate = signedIn(p.roles[0]);
        for (const bad of ["x", "", T1.toUpperCase(), `${T1}0`, [T1, T2]]) {
          await expect(open(p.page, { tenant: bad }), JSON.stringify(bad)).rejects.toMatchObject({ digest: expect.stringContaining("404") });
        }
        expect(h.queries).toEqual([]);
      });
    }

    it(`${p.href}: a server component, no Server Action, no client code`, () => {
      const src = readFileSync(pageFile(p.href), "utf8");
      expect(src).not.toMatch(/["']use (server|client)["']/);
      expect(src).toContain("consoleGate()");
      expect(src).toContain("mayOpen(gate.user.roles, HREF)");
    });
  }
});

describe("Sesi Dukungan (existing reader, safe fields only)", () => {
  const PURPOSE = "SENTINEL-TUJUAN pasien Budi alergi penisilin";
  const rows = [
    { id: "0193b000-0000-7000-8000-00000000000a", tenant_id: T1, operator: "SENTINEL-OPERATOR", purpose: PURPOSE, scope: ["public.patients", "public.branches"], state: "active", requested_at: "2026-11-25T02:00:00Z", ends_at: "2026-11-25T03:30:00Z", extended: true, end_reason: null },
    { id: "0193b000-0000-7000-8000-00000000000b", tenant_id: T2, operator: "SENTINEL-OPERATOR", purpose: PURPOSE, scope: ["public.branches"], state: "pending_approval", requested_at: "2026-11-24T10:00:00Z", ends_at: null, extended: false, end_reason: null },
    { id: "0193b000-0000-7000-8000-00000000000c", tenant_id: T1, operator: "SENTINEL-OPERATOR", purpose: PURPOSE, scope: ["public.branches"], state: "ended", requested_at: "2026-11-20T10:00:00Z", ends_at: "2026-11-20T11:00:00Z", extended: false, end_reason: "SENTINEL-REASON" },
  ];

  it("lists clinic, state, scope size and times; never the purpose, the operator, an end reason or a table name", async () => {
    h.gate = signedIn("support");
    h.sessions = { ok: true, rows };
    const html = main(await open(SesiPage));
    for (const bad of ["SENTINEL", "Budi", "penisilin", "public.", "patients"]) expect(html, bad).not.toContain(bad);
    for (const good of ["PT Sintetis Satu", "Belum ada nama badan usaha", "Aktif", "Menunggu Owner", "Selesai", "2 jenis data", "1 jenis data", "Setelah disetujui", "25 Nov 2026, 09.00 WIB", rows[0].id]) {
      expect(html, good).toContain(good);
    }
    expect(h.queries).toHaveLength(1);
    expect(h.queries[0].sql).toContain("vendor_console_support_list(");
    expect(h.queries[0].args).toEqual(["t", "203.0.113.7", null]);
  });

  it("?tenant= asks the reader for that clinic only; an id that names no clinic is not found", async () => {
    h.gate = signedIn("onboarding");
    h.sessions = { ok: true, rows: [rows[0]] };
    const html = main(await open(SesiPage, { tenant: T1 }));
    expect(h.queries[0].args).toEqual(["t", "203.0.113.7", T1]);
    expect(html).toContain("Klinik: PT Sintetis Satu");
    expect(html).toContain("Semua klinik");
    h.queries.length = 0;
    await expect(open(SesiPage, { tenant: "0193a000-0000-7000-8000-0000000000ff" })).rejects.toMatchObject({ digest: expect.stringContaining("404") });
    expect(h.queries).toEqual([]);
  });

  it("empty, filtered-empty, a role refused by the database, and a failed or malformed read", async () => {
    h.gate = signedIn("support");
    expect(main(await open(SesiPage))).toContain("Belum ada sesi dukungan.");
    expect(main(await open(SesiPage, { tenant: T2 }))).toContain("Tidak ada sesi dukungan untuk klinik ini.");
    h.sessions = { ok: false, code: "ERR_FORBIDDEN", reason: "role_not_held" };
    expect(main(await open(SesiPage))).toContain("Anda tidak memiliki akses ke Sesi Dukungan.");
    h.tenants = { ok: false, code: "ERR_FORBIDDEN", reason: "role_not_held" };
    expect(main(await open(SesiPage))).toContain("Anda tidak memiliki akses ke Sesi Dukungan.");
    h.tenants = { ok: true, data: { rows: [] } };
    for (const bad of [
      { ok: false, code: "ERR_FORBIDDEN", reason: "totp_not_verified" },
      { ok: true, rows: [{ ...rows[0], state: "unknown" }] },
      { ok: true, rows: [{ ...rows[0], requested_at: "not-a-date" }] },
      { ok: true, rows: [{ ...rows[0], requested_at: "2026-02-30T02:00:00Z" }] },
      { ok: true, rows: [{ ...rows[0], ends_at: "not-a-date" }] },
      { ok: true, rows: [{ ...rows[0], ends_at: "2026-02-30T02:00:00Z" }] },
      { ok: true, rows: "x" },
    ]) {
      h.sessions = bad;
      const html = main(await open(SesiPage));
      expect(html, JSON.stringify(bad).slice(0, 40)).toContain("Daftar sesi dukungan belum bisa dimuat.");
      expect(html).toContain("Coba Lagi");
      expect(html).not.toContain("SENTINEL");
    }
  });
});

describe("HYG-AUDIT-2 console write actions (G-28, A-19, G-03, G-04): same Origin, JSON only, shape refused before the database", () => {
  const ACTIONS = ["profile-save", "residency-opinion-set", "evidence-submit", "evidence-decide", "support-open", "support-extend", "support-end",
    "lifecycle-request", "lifecycle-decide", "lifecycle-cancel", "ip-enforcement-set"];
  const req = (action: string, body: unknown, origin = "https://vendor.test.local", ct = "application/json") =>
    consolePost(new Request(`https://vendor.test.local/vendor/api/console/${action}`, {
      method: "POST", headers: { origin, "content-type": ct, "x-forwarded-for": "203.0.113.7" }, body: JSON.stringify(body),
    }), { params: Promise.resolve({ action }) });

  it("another Origin is 403 and a non-JSON body 415, before any database call", async () => {
    for (const a of ACTIONS) {
      expect((await req(a, {}, "https://evil.test")).status, a).toBe(403);
      expect((await req(a, {}, "https://vendor.test.local", "text/plain")).status, a).toBe(415);
    }
    expect(h.queries).toEqual([]);
  });

  it("a list or text is refused, never cut into another one; a day that does not exist is refused", async () => {
    const id = "00000000-0000-4000-8000-000000000001";
    for (const [a, body] of [
      ["staff-invite", { email: "a@vendor.test", name: "Staf", roles: ["support", 1] }], ["staff-invite", { email: "a@vendor.test", name: "Staf", roles: Array(6).fill("support") }],
      ["support-open", { tenantId: id, purpose: "Memeriksa jadwal klinik", scope: ["branches", 9], minutes: 30 }], ["support-open", { tenantId: id, purpose: "Memeriksa jadwal klinik", scope: Array(41).fill("branches"), minutes: 30 }],
      ["profile-save", { fields: { website: `https://${"a".repeat(200)}.test` }, reason: "Alamat baru" }],
      ["evidence-submit", { obligation: "vendor_pse", sha256: "a".repeat(64), validUntil: "2027-02-31" }],
    ] as const) expect((await req(a, body)).status, JSON.stringify(body).slice(0, 80)).toBe(400);
    expect(h.queries).toEqual([]);
  });

  it("a body above 256 KB is read as no body, signed in or not", async () => {
    const pad = "x".repeat(300 * 1024);
    expect((await req("profile-save", { fields: {}, pad })).status).toBe(400);
    expect((await req("staff-invite-lookup", { token: "a".repeat(43), pad })).status).toBe(404);
    expect(h.queries).toEqual([]);
  });

  it("malformed shapes are 400 without a database call; well-formed calls reach the session-token entry point", async () => {
    for (const [a, body] of [
      ["profile-save", { fields: "x" }], ["profile-save", { fields: { tax_evidence_ref: "x" } }], ["profile-save", { fields: {}, storage: "x" }],
      ["evidence-submit", { obligation: "vendor_pse", sha256: "abc" }], ["evidence-submit", { obligation: "vendor_pse", sha256: "a".repeat(64), validUntil: "31-12-2099" }],
      ["lifecycle-decide", { requestId: T1, approve: "ya" }], ["ip-enforcement-set", { on: "ya", reason: "Kantor memakai alamat tetap" }],
    ] as [string, unknown][]) {
      expect((await req(a, body)).status, `${a} ${JSON.stringify(body)}`).toBe(400);
    }
    expect(h.queries).toEqual([]);
    h.sessions = { ok: true };
    for (const [a, fn] of [
      ["profile-save", "vendor_console_profile_save("], ["residency-opinion-set", "vendor_console_residency_opinion_set("],
      ["evidence-decide", "vendor_console_evidence_decide("], ["support-open", "vendor_console_support_open("], ["support-end", "vendor_console_support_end("],
      ["lifecycle-request", "vendor_console_lifecycle_request("], ["lifecycle-cancel", "vendor_console_lifecycle_cancel("],
    ] as [string, string][]) {
      h.queries.length = 0;
      await req(a, { fields: {}, sessionId: T1, requestId: T1, tenantId: T1, scope: ["public.branches"] });
      expect(h.queries[0]?.sql, a).toContain(fn);
      // The caller is named by its session token only; the body never names an actor.
      expect(h.queries[0]?.args.slice(0, 2), a).toEqual(["tok-route-test", "203.0.113.7"]);
    }
  });
});

describe("wired HYG-024 vendor console pages (0140 readers & actions)", () => {
  it("Audit Vendor (with export control), and Templat Global (with save/activate form) render cleanly", async () => {
    h.gate = signedIn("vendor_auditor");
    const audHtml = main(await open(AuditPage));
    expect(audHtml).toContain("Belum ada catatan.");
    expect(audHtml).toContain("Unduh CSV");
    // One pair of dates: the export uses the period the page has applied.
    expect(audHtml.match(/<input type="hidden" name="(dari|sampai)"/g)).toHaveLength(2);
    expect(audHtml).toContain('id="audit-periode"');

    h.gate = signedIn("platform_owner");
    const tplHtml = main(await open(TemplatPage));
    expect(tplHtml).toContain("Belum ada versi tersimpan.");
    expect(tplHtml).toContain("Simpan Versi");
    expect(tplHtml).toContain('id="tpl-kind"');
    expect(tplHtml).toContain('id="tpl-body"');
    expect(tplHtml).toContain("Aktifkan versi ini untuk situs publik");
  });

  it("AU-growth-vendor-31: the old Integrasi address opens Kesehatan Sistem, with a clinic its record; anything else is not carried along", async () => {
    const goes = (q: Record<string, string>) => IntegrasiPage({ searchParams: Promise.resolve(q) } as never);
    await expect(goes({})).rejects.toMatchObject({ digest: expect.stringContaining("/vendor/kesehatan") });
    await expect(goes({ tenant: T1 })).rejects.toMatchObject({ digest: expect.stringContaining(`/vendor/tenant/${T1}`) });
    await expect(goes({ tenant: "//evil.test" })).rejects.toMatchObject({ digest: expect.stringContaining("/vendor/kesehatan") });
  });

  it("Profil Vendor renders vendor identity, storage locations, go-live gate status, and points at Onboarding", async () => {
    h.gate = signedIn("platform_owner");
    const html = main(await open(ProfilPage));
    expect(html).toContain("PT Vendor Sintetis");
    expect(html).not.toContain("<form"); // facts first; a form opens with ?ubah=
    const hrefs = (x: string) => [...x.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replaceAll("&amp;", "&"));
    const tabs = ["/vendor/profil", "/vendor/profil?bagian=kepatuhan", "/vendor/profil?bagian=lokasi", "/vendor/profil?bagian=jaringan"];
    expect(hrefs(html)).toEqual([...tabs, "/vendor/profil?ubah=profil", "/vendor/tagihan/pengaturan", "/vendor/onboarding"]);
    expect(mayOpen(["platform_owner"], "/vendor/onboarding")).toBe(true);
    const place = main(await open(ProfilPage, { bagian: "lokasi" }));
    expect(place).toContain("Lokasi penyimpanan data");
    expect(place).toContain("vultr · sgp (SG)");
    expect(hrefs(place)).toEqual([...tabs, "/vendor/profil?bagian=lokasi&ubah=pendapat", "/vendor/profil?bagian=lokasi&ubah=lokasi", "/vendor/onboarding"]);
    // Each form opens alone, with one submit button.
    for (const [q, button] of [
      [{ ubah: "profil" }, "Simpan Profil"], [{ bagian: "lokasi", ubah: "lokasi" }, "Simpan Lokasi"], [{ bagian: "lokasi", ubah: "pendapat" }, "Catat Pendapat Hukum"],
    ] as [Query, string][]) {
      const form = main(await open(ProfilPage, q));
      expect(form.match(/type="submit"/g), button).toHaveLength(1);
      expect(form, button).toContain(`>${button}</button>`);
    }
    // An unknown tab or form is the first tab's facts.
    expect(main(await open(ProfilPage, { bagian: "x", ubah: "x" }))).toBe(html);
  });

  it("Profil Vendor: the profile line and the evidence line are separate answers; a decider never receives the submitted checksum", async () => {
    h.gate = signedIn("platform_owner");
    const base = h.profile as { evidence: unknown[] };
    const row = (obligation: string, x: object) => ({ obligation, label: obligation, state: "missing", validUntil: null, sha256: null, decidedBy: null, updatedAt: null, current: false, mine: false, gates: [], ...x });
    const sum = { a: "a".repeat(64), b: "b".repeat(64), c: "c".repeat(64) };
    try {
      h.profile = { ...base, evidence: [
        row("ok", { state: "approved", current: true, sha256: sum.a, validUntil: "2099-12-31", decidedBy: "Bima" }),
        row("lapsed", { state: "approved", current: true, sha256: sum.a, validUntil: "2020-01-31" }),
        row("changed", { state: "approved", current: false, sha256: sum.a }),
        row("theirs", { state: "submitted", current: true, sha256: sum.b }),
        row("own", { state: "submitted", current: true, sha256: sum.c, mine: true }),
        row("none", {}),
      ] };
      const tree = await ProfilPage({ searchParams: Promise.resolve({ bagian: "kepatuhan" }) });
      const html = main(renderToStaticMarkup(tree));
      expect(html).toContain("Profil dan lokasi data");
      expect(html).toContain("Lengkap");
      expect(html).toContain("1 dari 6 disetujui"); // not the lapsed one, nor the one approved for another configuration
      expect(html).not.toContain("Terpenuhi");
      const of = (k: string) => new RegExp(`<li[^>]*data-obligation="${k}">([\\s\\S]*?)</li>`).exec(html)![1];
      expect(of("ok")).toContain("Berlaku sampai 31 Desember 2099 · diputuskan oleh Bima");
      expect(of("lapsed")).toContain("Masa berlaku lewat");
      expect(of("changed")).toContain("Perlu diajukan ulang");
      expect(of("theirs")).toContain("Periksa Bukti");
      expect(of("own")).toContain("Menunggu persetujuan Pemilik Platform lain.");
      expect(of("own")).not.toContain("Periksa Bukti");
      expect(of("none").replace(/<svg[\s\S]*?<\/svg>|<[^>]+>/g, "")).toBe("noneBelum adaAjukan Bukti");
      expect(html).not.toContain("<form");
      // Neither the markup nor the props sent to the browser carry the checksum the decider has to match.
      expect(html).not.toContain(sum.b);
      const seen = new Set<unknown>();
      const props = JSON.stringify(tree, (_k, v) => (typeof v !== "object" || v === null ? v : seen.has(v) ? undefined : (seen.add(v), v)));
      expect(props).toContain(sum.c);
      expect(props).not.toContain(sum.b);
      expect(html).toContain(sum.c);
    } finally {
      h.profile = base;
    }
  });

  it("Profil Vendor names what blocks go-live in the words of its own fields, never by code", async () => {
    h.gate = signedIn("platform_owner");
    const base = h.profile as { goLiveBlockers: string[] };
    try {
      h.profile = { ...base, goLiveBlockers: ["placeholder:legal_name", "storage_undeclared:error_tracking", "residency_opinion_required", "vendor_staff_maker_checker"] };
      const html = main(await open(ProfilPage));
      for (const good of ["4 belum lengkap", "Badan usaha masih contoh", "Lokasi pelacakan error belum diisi", "Pendapat hukum lokasi data belum dicatat", "Tim belum punya"]) expect(html, good).toContain(good);
      for (const bad of ["legal_name", "error_tracking", "placeholder", "2FA"]) expect(html, bad).not.toContain(bad);
    } finally {
      h.profile = base;
    }
  });

  it("Audit Vendor labels never show a stored code: a known one has words, an unknown one points to the CSV", () => {
    for (const c of ["awaiting_owner", "approved_by_owner", "vendor_pse", "kebijakan_privasi", "invalid_nib", "not_in_grant_patients", "kind_branches", "state_suspended", "authority_role_not_held", "ended_unheard_of", "never_seen_code", "constructor"]) {
      expect(reasonLabel(c), c).toMatch(/^[A-Z]/);
      expect(reasonLabel(c), c).not.toMatch(/_|never|unheard/);
    }
    expect(reasonLabel("state_suspended")).toBe("Status: Nonaktif");
    expect(reasonLabel("authority_role_not_held")).toBe("Peran tidak memiliki akses");
    expect(reasonLabel("never_seen_code")).toContain("CSV");
    for (const c of ["list", "read", "exported", "ticket_issued", null]) expect(reasonLabel(c)).toBeNull();
    expect(actionLabel("never_seen_action")).toBe("Aksi lain, kodenya ada di CSV");
  });

  it("Fitur Khusus Klinik shows the empty Release 1 catalogue and nothing to switch", async () => {
    h.gate = signedIn("platform_owner");
    const html = main(await open(FlagPage));
    expect(html).toContain("Belum ada fitur khusus.");
    expect(html).not.toContain("Rilis");
    expect(html).toContain('data-state="empty"');
    expect(html).not.toMatch(/<input|role="switch"|checkbox/);
  });

  it("POST /vendor/api/console/audit-export enforces exact Content-Type (415) and DB-safe Gregorian timestamps (400)", async () => {
    const req = (ct: string | null, body: unknown) =>
      consolePost(
        new Request("https://vendor.test.local/vendor/api/console/audit-export", {
          method: "POST",
          headers: {
            origin: "https://vendor.test.local",
            "x-forwarded-for": "203.0.113.7",
            ...(ct !== null ? { "content-type": ct } : {}),
          },
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ action: "audit-export" }) },
      );

    // Malformed, missing, non-JSON, non-HTTP whitespace (NBSP), or repeated charset Content-Type -> 415
    for (const badCt of [
      null,
      "text/plain",
      "application/json;",
      "application/json; charset=utf-8; charset=utf-8",
      "application/json; charset=iso-8859-1",
      "application/json; foo=bar",
      "application/json;\u00A0charset=utf-8",
      "\u00A0application/json",
    ]) {
      const r = await req(badCt, {});
      expect(r.status, String(badCt)).toBe(415);
    }

    // Year 0000, offset > 14:00, impossible calendar date, non-string, reversed range, and sub-millisecond reversal -> 400
    for (const badBody of [
      { from: "0000-01-01T00:00:00Z" },
      { from: "2026-01-01T00:00:00+16:00" },
      { from: "2026-01-01T00:00:00+14:30" },
      { from: "2026-02-30T00:00:00Z" },
      { from: 12345 },
      { from: "2026-11-26T10:00:00+07:00", to: "2026-11-26T09:00:00+07:00" },
      { from: "2026-11-26T00:00:00.000002Z", to: "2026-11-26T00:00:00.000001Z" },
    ]) {
      const r = await req("application/json", badBody);
      expect(r.status, JSON.stringify(badBody)).toBe(400);
    }

    // Valid application/json; charset=utf-8 normalizes timestamps preserving full microsecond precision before SQL
    h.queries.length = 0;
    const ok = await req("application/json; charset=utf-8", {
      from: "2026-11-26T00:00:00.000001+07:00",
      to: "2026-11-26T23:59:59.999999+07:00",
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    const sqlCall = h.queries.find((q) => q.sql.includes("vendor_console_actions_export"));
    expect(sqlCall?.args[3]).toBe("2026-11-25T17:00:00.000001Z");
    expect(sqlCall?.args[4]).toBe("2026-11-26T16:59:59.999999Z");
  });
});
