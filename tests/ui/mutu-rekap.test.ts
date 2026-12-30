// The words and figures of Mutu Layanan and Rekap untuk Dinas (0397): results never rounded up to the target, small numbers named as hidden, the CSV file with the same rows
// as the page, the periods of the address.
import { describe, expect, it } from "vitest";
import { few, mark, QUESTIONS, scoreText, targetText } from "../../src/app/(app)/kepatuhan/mutu/labels";
import { halfOf, halfStart, halfStep, monthOf, monthOk, monthStep } from "../../src/app/(app)/kepatuhan/periods";
import { activityLines, activityParts, logbookHref, READERS as RECAP_READERS, wasteLines } from "../../src/app/(app)/kepatuhan/rekap/labels";
import { READERS as LOGBOOK_READERS } from "../../src/app/(app)/logbook/labels";
import type { Activity } from "../../src/modules/safety/recap";

const r = (indicator: "hand_hygiene" | "satisfaction", observed: number, met: number) => ({ indicator, observed, met, period: "2026-12-01", version: 1, respondents: null, recorded_name: "Uji", recorded_as: "manager", recorded_at: "" });

describe("mutu layanan", () => {
  it("shows the result and the target in the way of the clinic, never rounded up", () => {
    expect(scoreText(r("hand_hygiene", 10_000, 8_499))).toBe("84,9%");
    expect(mark(r("hand_hygiene", 10_000, 8_499)).label).toBe("Belum tercapai");
    expect(scoreText(r("hand_hygiene", 200, 170))).toBe("85%");
    expect(mark(r("hand_hygiene", 200, 170)).label).toBe("Tercapai");
    expect(scoreText(r("satisfaction", 90, 290))).toBe("80,55");
    expect([targetText("hand_hygiene"), targetText("identification"), targetText("satisfaction")]).toEqual(["paling sedikit 85%", "100%", "paling sedikit 76,61"]);
    expect(few(r("hand_hygiene", 150, 150))).toBe("Baru 150 dari 200 kesempatan");
    expect(few(r("hand_hygiene", 200, 150))).toBeNull();
    const s = { ...r("satisfaction", 355, 1190), respondents: 40 };
    expect([few(s, 70), few({ ...s, respondents: 59 }, 70)]).toEqual(["Baru 40 dari 59 pasien", null]);
    expect(QUESTIONS).toHaveLength(9);
  });
  it("reads periods from the address and never one that has not begun", () => {
    const today = "2026-12-24";
    expect([monthOf("2026-03", today), monthOf("2027-01", today), monthOf("x", today), monthOf(undefined, today)]).toEqual(["2026-03", "2026-12", "2026-12", "2026-12"]);
    expect([monthStep("2026-01", -1), monthStep("2026-12", 1), monthOk("2027-01", today)]).toEqual(["2025-12", "2027-01", false]);
    expect([halfOf("2026-1", today), halfOf("2027-1", today), halfStep("2026-1", -1), halfStep("2026-2", 1), halfStart("2026-2")]).toEqual(["2026-1", "2026-2", "2025-2", "2027-1", "2026-07-01"]);
  });
});

describe("rekap untuk dinas", () => {
  const a: Activity = {
    role: "manager", today: "2026-12-24", masked: true, visits: 40, arrival: [{ key: "new", n: 10 }, { key: "returning", n: 30 }], sex: [{ key: "female", n: null }, { key: "male", n: null }],
    age: [{ key: "20-44", n: 40 }, { key: "70-150", n: 0 }], treatments: [{ key: "facial", n: 12 }, { key: "none", n: null }], diagnoses: [{ key: "L70.0", n: 9 }, { key: "Z99", n: 5 }], referrals: null, incidents: [{ key: "knc", n: 0 }],
  };
  it("says the same in the file as on the page, and names what is hidden", () => {
    const lines = activityLines(a);
    expect(lines).toHaveLength(1 + activityParts(a).reduce((n, p) => n + p.rows.length, 0));
    for (const l of [["Kunjungan", "Kunjungan baru", "10"], ["Jenis kelamin", "Laki-laki", "Disamarkan"], ["Umur saat datang", "70 tahun ke atas", "0"], ["Tindakan per kategori", "Tanpa kategori", "Disamarkan"],
      ["Sepuluh diagnosis terbanyak", "L70.0 Akne vulgaris", "9"], ["Sepuluh diagnosis terbanyak", "Z99", "5"], ["Rujukan dan insiden", "Kejadian Nyaris Cedera", "0"]]) expect(lines).toContainEqual(l);
    expect(JSON.stringify(lines)).not.toMatch(/undefined|null|—/);
  });
  it("writes waste in kilograms with the difference of the scales", () => {
    expect(wasteLines([{ month: "2026-12-01", category: "sharps", opening: 0, in: 500, out: 320, closing: 200 }])[1]).toEqual(["Desember 2026", "Benda tajam", "0", "0.5", "0.32", "0.02", "0.2"]);
  });
  it("links to the waste logbook only for roles that Logbook admits", () => {
    for (const role of RECAP_READERS) {
      if (LOGBOOK_READERS.has(role)) {
        expect(logbookHref(role, null), role).toBe("/logbook?tab=b3_waste");
        expect(logbookHref(role, "b1"), role).toBe("/logbook?tab=b3_waste&cabang=b1");
      } else {
        expect(logbookHref(role, null), role).toBeNull();
        expect(logbookHref(role, "b1"), role).toBeNull();
      }
    }
    expect(logbookHref("records_officer", "b1")).toBeNull();
  });
});
