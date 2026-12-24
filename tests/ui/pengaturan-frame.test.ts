// The column of Pengaturan sections (src/app/(app)/pengaturan/frame.tsx): it regroups the menu's pages, so it must hold every one of them
// once, whatever the menu gains, and nothing a role may not open.
import { describe, expect, it } from "vitest";
import { settingsSections } from "../../src/app/(app)/pengaturan/frame";
import { ROLES } from "../../src/auth/policy";
import { listedUnder } from "../../src/components/shell/nav";

describe("settingsSections", () => {
  it.each([...ROLES])("%s: exactly the menu's settings pages, and Data Cabang for its readers", (role) => {
    const items = settingsSections(role);
    const branches = ["owner", "admin_pusat", "manager"].includes(role) ? ["/pengaturan/cabang"] : [];
    expect(items.map((i) => i.href).sort()).toEqual([...listedUnder(role, "pengaturan").map((p) => p.href), ...branches].sort());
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
