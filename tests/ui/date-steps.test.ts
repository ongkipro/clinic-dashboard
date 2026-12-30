// DateSteps calendar picker (wave 39 row 1): button vs plain text, pickHref, MonthPanel limits/selection, coverage of the twelve pages, and mayLeave.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h, Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
// the popover stands open, so its calendar can be read
vi.mock("../../src/components/ui/popover", () => {
  const open = ({ children }: { children?: ReactNode }) => h(Fragment, null, children);
  return { Popover: open, PopoverTrigger: open, PopoverContent: open };
});

import { pickHref } from "../../src/app/(app)/jadwal/daftar/date-pick";
import { DateSteps } from "../../src/app/(app)/jadwal/daftar/view";
import { MonthPanel } from "../../src/components/ui/form-month";
import { mayLeave } from "../../src/components/ui/unsaved";

const ROOT = join(__dirname, "../..");
const PAGES = [
  "src/app/(app)/jadwal/page.tsx",
  "src/app/(app)/jadwal/daftar/page.tsx",
  "src/app/(app)/jadwal/daftar/besok.tsx",
  "src/app/(app)/jadwal-staf/page.tsx",
  "src/app/(app)/saya/kehadiran/page.tsx",
  "src/app/(app)/keluhan/rekap/page.tsx",
  "src/app/(app)/kepatuhan/mutu/page.tsx",
  "src/app/(app)/kepatuhan/rekap/page.tsx",
  "src/app/(app)/laporan/laba-cabang/page.tsx",
  "src/app/(app)/staf/bayaran/page.tsx",
  "src/app/(app)/staf/kehadiran/rekap/page.tsx",
  "src/app/(app)/staf/kehadiran/page.tsx",
] as const;

describe("DateSteps calendar picker", () => {
  it("draws plain text without pick, and a labelled calendar button with pick", () => {
    const plain = renderToStaticMarkup(h(DateSteps, { prev: "/a", next: "/b", children: "Rabu, 30 Des 2026" }));
    expect(plain).toContain(">Rabu, 30 Des 2026</span>");
    expect(plain).not.toContain("<button");

    const picked = renderToStaticMarkup(h(DateSteps, {
      prev: "/a",
      next: "/b",
      pick: { by: "day", today: "2026-12-30", at: "2026-12-30", href: "/jadwal?cabang=1&tanggal=TANGGAL" },
      children: "Rabu, 30 Des 2026",
    }));
    expect(picked).toContain("<button");
    expect(picked).toContain('aria-label="Rabu, 30 Des 2026, pilih tanggal"');
    expect(picked).toContain("Rabu, 30 Des 2026");

    const monthPicked = renderToStaticMarkup(h(DateSteps, {
      pick: { by: "month", at: "2026-12", href: "/staf/bayaran?bulan=TANGGAL" },
      children: "Desember 2026",
    }));
    expect(monthPicked).toContain('aria-label="Desember 2026, pilih bulan"');
  });

  it("rings the branch's own today, not Jakarta's: 00.30 WITA is still the day before in Jakarta", () => {
    vi.useFakeTimers({ now: new Date("2026-06-01T16:30:00Z"), toFake: ["Date"] });
    try {
      const out = renderToStaticMarkup(h(DateSteps, { pick: { by: "day", today: "2026-06-02", at: "2026-06-02", min: "2026-06-02", href: "/jadwal/daftar?dari=TANGGAL" }, children: "Selasa, 2 Jun 2026" }));
      const today = (out.match(/<button\b[^>]*data-date[^>]*>/g) ?? []).filter((b) => b.includes('aria-current="date"'));
      expect(today).toHaveLength(1);
      expect(today[0]).toContain('data-date="2026-06-02"');
      expect(/<button[^>]*>\s*Hari ini/.exec(out)![0]).not.toContain("disabled=");
    } finally {
      vi.useRealTimers();
    }
  });

  it("pickHref keeps other filters and fills TANGGAL-01 for months", () => {
    expect(pickHref("/jadwal?cabang=b1&tampilan=hari&dokter=d1&tanggal=TANGGAL", "2027-03-20")).toBe(
      "/jadwal?cabang=b1&tampilan=hari&dokter=d1&tanggal=2027-03-20",
    );
    expect(pickHref("/jadwal?cabang=b1&tampilan=bulan&tanggal=TANGGAL-01", "2027-03")).toBe(
      "/jadwal?cabang=b1&tampilan=bulan&tanggal=2027-03-01",
    );
  });

  it("MonthPanel disables months after max and marks the shown month aria-pressed=true", () => {
    const out = renderToStaticMarkup(h(MonthPanel, {
      start: "2026-10",
      value: "2026-10",
      min: "2020-01",
      max: "2026-11",
      onPick() {},
    }));
    const buttons = out.match(/<button\b[^>]*>/g) ?? [];
    const oct = buttons.find((b) => b.includes('data-month="2026-10"'));
    const nov = buttons.find((b) => b.includes('data-month="2026-11"'));
    const dec = buttons.find((b) => b.includes('data-month="2026-12"'));
    expect(oct).toContain('aria-pressed="true"');
    expect(oct).not.toContain("disabled=");
    expect(nov).toContain('aria-pressed="false"');
    expect(nov).not.toContain("disabled=");
    expect(dec).toMatch(/\bdisabled(?:=""|\s|>)/);
  });

  it("every <DateSteps> across the twelve pages has pick= except the half-year waste recap", () => {
    let withPick = 0;
    let withoutPick = 0;
    for (const file of PAGES) {
      const src = readFileSync(join(ROOT, file), "utf8");
      const uses = src.match(/<DateSteps\b[\s\S]*?<\/DateSteps>/g) ?? [];
      expect(uses.length, file).toBeGreaterThan(0);
      for (const use of uses) {
        const isHalfYear = file === "src/app/(app)/kepatuhan/rekap/page.tsx" && use.includes("halfName(d.half)");
        if (isHalfYear) {
          expect(use, `${file} half-year should not have pick=`).not.toContain("pick=");
          withoutPick++;
        } else {
          expect(use, `${file} missing pick=`).toContain("pick=");
          withPick++;
        }
      }
    }
    expect(withPick).toBe(12);
    expect(withoutPick).toBe(1);
  });

  it("mayLeave returns true and does not call window.confirm when nothing is unsaved", () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("window", { confirm });
    try {
      expect(mayLeave()).toBe(true);
      expect(confirm).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
