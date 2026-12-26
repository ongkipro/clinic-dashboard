// mayOpen: whether a link leads to a page the role has in its menu (GAPS N00). It reads the menu, so the cases below name pages, not role lists.
import { globSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { menuFor, NAV, ROLE_LABEL, SAYA, sayaFor } from "../../src/components/shell/nav";
import { mayOpen } from "../../src/lib/may-open";

const ROLES = Object.keys(ROLE_LABEL) as Role[];

describe("mayOpen", () => {
  it.each(ROLES)("answers for %s exactly what its menu holds", (role) => {
    const mine = new Set([...menuFor(role).flatMap((g) => g.pages), ...sayaFor(role)].map((p) => p.href));
    for (const p of [...NAV.flatMap((g) => g.pages), ...SAYA]) expect(mayOpen(role, p.href), p.href).toBe(mine.has(p.href));
  });

  it("follows a record, a query and an anchor to the page they belong to", () => {
    expect(mayOpen("nurse", "/keluhan/0b8e")).toBe(true);
    expect(mayOpen("owner", "/keluhan/0b8e")).toBe(true); // owner question 24 (0257)
    expect(mayOpen("therapist", "/keluhan/0b8e")).toBe(false);
    expect(mayOpen("finance", "/laporan/kamus-kpi#K1")).toBe(true);
    expect(mayOpen("nurse", "/laporan/kamus-kpi#K1")).toBe(false);
    // The nearest page decides, not the one above it.
    expect(mayOpen("therapist", "/keluhan/insiden/0b8e")).toBe(true);
    expect(mayOpen("finance", "/keluhan/insiden/baru")).toBe(true);
    expect(mayOpen("auditor", "/keluhan/insiden/baru")).toBe(false);
    expect(mayOpen("therapist", "/keluhan/0b8e")).toBe(false);
    // A segment that is a page of its own.
    expect(mayOpen("marketing", "/lead?cabang=x")).toBe(true);
    expect(mayOpen("marketing", "/lead?segmen=tindak-lanjut")).toBe(false);
    expect(mayOpen("owner", "/ringkasan/owner/cabang")).toBe(true);
  });

  it("answers for a page without a menu row by the page it belongs to", () => {
    expect(mayOpen("facility_head", "/templat/dokumen?jenis=surat")).toBe(true);
    expect(mayOpen("nurse", "/templat/dokumen")).toBe(false);
    expect(mayOpen("purchasing", "/stok/impor")).toBe(true);
    expect(mayOpen("nurse", "/stok/impor")).toBe(false);
    expect(mayOpen("fo_cashier", "/simulasi")).toBe(true);
    expect(mayOpen("therapist", "/simulasi")).toBe(false);
    // An address that only sends the user on to one of the pages below it.
    expect(mayOpen("manager", "/stok")).toBe(true);
    expect(mayOpen("bc", "/stok")).toBe(false);
    expect(ROLES.every((r) => mayOpen(r, "/saya"))).toBe(true);
  });

  it("knows every page of the staff app: no link is hidden from all roles", () => {
    const pages = globSync("src/app/(app)/**/page.tsx").map((f) => f.replace(/\\/g, "/").replace("src/app/(app)", "").replace("/page.tsx", "")).filter((p) => p && !p.startsWith("/["));
    expect(pages.length).toBeGreaterThan(100);
    expect(pages.filter((p) => !ROLES.some((r) => mayOpen(r, p)))).toEqual([]);
  });

  it("refuses an unknown role, address or site", () => {
    expect(mayOpen("vendor", "/pasien")).toBe(false);
    expect(mayOpen("owner", "/tidak-ada")).toBe(false);
    expect(mayOpen("owner", "https://example.com/pasien")).toBe(false);
    expect(mayOpen("owner", "/pasienku-lain")).toBe(false);
  });
});
