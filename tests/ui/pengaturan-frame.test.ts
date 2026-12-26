// The column of Pengaturan sections (src/app/(app)/pengaturan/frame.tsx): it regroups the menu's pages, so it must hold every one of them
// once, whatever the menu gains, and nothing a role may not open.
import { describe, expect, it } from "vitest";
import { settingsSections } from "../../src/app/(app)/pengaturan/frame";
import { ROLES } from "../../src/auth/policy";
import { digestSending } from "../../src/lib/sending";
import { listedUnder } from "../../src/components/shell/nav";

describe("settingsSections", () => {
  it.each([...ROLES])("%s: the menu's settings pages, one entry for the branches, and Laporan only once a summary can be sent", (role) => {
    const items = settingsSections(role);
    const branches = ["owner", "admin_pusat", "manager"].includes(role) ? ["/pengaturan/cabang"] : [];
    // Situs Klinik and Privasi stand in the menu itself; Dokumen is its one page, without a page between.
    expect(items.map((i) => i.href).sort()).toEqual([...listedUnder(role, "pengaturan").map((p) => p.href.replace("/pengaturan/dokumen", "/templat/dokumen"))
      .filter((h) => !/cabang\/(jam|ruang)$|pengaturan\/(situs|privasi)$/.test(h) && (h !== "/pengaturan/laporan" || digestSending())), ...branches].sort());
    expect(items.filter((i) => i.group === "Lainnya")).toEqual([]);
    // Each subject is one run, so its small label shows once.
    const runs = items.map((i) => i.group).filter((g, i, all) => g !== all[i - 1]);
    expect(new Set(runs).size).toBe(runs.length);
  });
  it("marks the open section only", () => {
    expect(settingsSections("owner", "set-uang").filter((i) => i.active).map((i) => i.label)).toEqual(["Uang & Kasir"]);
    expect(settingsSections("owner").some((i) => i.active)).toBe(false);
  });
});
