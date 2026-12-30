// Row 10 (G7): doctor practice hours proposal and comparison (no database).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { type DoctorShiftRow, hoursDiffer, readHours, readRoster } from "../../src/modules/public-site/doctors/hours";

vi.mock("../../src/app/(app)/situs/dokter/actions", () => ({
  saveDoctorConsentAction: vi.fn(),
  withdrawDoctorConsentAction: vi.fn(),
}));
const { attachPhoto } = await import("../../src/app/(app)/situs/selected-photo");
const { NO_PROPOSAL } = await import("../../src/app/(app)/situs/dokter/labels");
const { DoctorConsentForm } = await import("../../src/app/(app)/situs/dokter/forms");

// 2026-12-28 is a Monday.
const shift = (date: string, starts: string, ends: string, branch = "Cabang Kemang", from = "2026-12-28"): DoctorShiftRow =>
  ({ branch, from, date, starts, ends });

const proposeHours = (rows: DoctorShiftRow[]) => readRoster({ rows, elsewhere: false, branches: [] }).proposal;
const why = (h: Parameters<typeof readRoster>[0]) => { const r = readRoster(h); return r.proposal === null ? r.why : null; };
const add = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

describe("proposeHours (Row 10 / G7)", () => {
  it("empty input returns null", () => {
    expect(proposeHours([])).toBeNull();
  });

  it("one week only: Mon-Fri 09:00-17:00 proposes Senin sampai Jumat", () => {
    const rows = [0, 1, 2, 3, 4].map((d) => shift(add("2026-12-28", d), "09:00", "17:00"));
    expect(proposeHours(rows)).toBe("Senin sampai Jumat 09.00 sampai 17.00");
  });

  it("a single extra Saturday in four weeks does not count; half or more counts; most frequent wins with earliest tie-break", () => {
    const rows: DoctorShiftRow[] = [];
    for (let w = 0; w < 4; w++) {
      for (const d of [0, 1, 2, 3, 4]) {
        rows.push(shift(add("2026-12-28", w * 7 + d), "09:00", "17:00"));
      }
    }
    // Single extra Saturday (1 out of 3 Saturdays before end Friday, or 1 out of 4 if week 4 Sat)
    rows.push(shift(add("2026-12-28", 5), "09:00", "13:00"));
    expect(proposeHours(rows)).toBe("Senin sampai Jumat 09.00 sampai 17.00");

    // Add a second Saturday (2 out of 3 Saturdays -> >= half -> counts!)
    rows.push(shift(add("2026-12-28", 12), "10:00", "14:00"));
    // Tie between 09:00-13:00 (earlier) and 10:00-14:00 -> earliest wins
    expect(proposeHours(rows)).toBe("Senin sampai Jumat 09.00 sampai 17.00; Sabtu 09.00 sampai 13.00");

    // Add a third Saturday with 10:00-14:00 -> 10:00-14:00 is now most frequent (2 vs 1)
    rows.push(shift(add("2026-12-28", 19), "10:00", "14:00"));
    expect(proposeHours(rows)).toBe("Senin sampai Jumat 09.00 sampai 17.00; Sabtu 10.00 sampai 14.00");
  });

  it("split day joins shifts with dan; non-neighbouring days use Intl.ListFormat id", () => {
    const rows = [0, 2, 4].flatMap((d) => [
      shift(add("2026-12-28", d), "09:00", "12:00"),
      shift(add("2026-12-28", d), "14:00", "17:00"),
    ]);
    expect(proposeHours(rows)).toBe("Senin, Rabu, dan Jumat 09.00 sampai 12.00 dan 14.00 sampai 17.00");
  });

  it("two branches prefix each with branch name", () => {
    const rows = [
      ...[0, 1, 2].map((d) => shift(add("2026-12-28", d), "09:00", "15:00", "Cabang Kemang")),
      ...[3, 4].map((d) => shift(add("2026-12-28", d), "10:00", "16:00", "Cabang Senopati")),
    ];
    expect(proposeHours(rows)).toBe("Cabang Kemang: Senin sampai Rabu 09.00 sampai 15.00; Cabang Senopati: Kamis dan Jumat 10.00 sampai 16.00");
  });

  it("returns null when formatted text exceeds 240 characters", () => {
    const rows = [1, 2, 3, 4, 5].map((i) =>
      shift("2026-12-28", "09:00", "17:00", `Cabang Nama Sangat Panjang Sekali Untuk Uji Batas ${i}`),
    );
    expect(proposeHours(rows)).toBeNull();
  });
});

describe("branches apart (outside review a2-2) and why there is no proposal (a2-1)", () => {
  const W = "09.00 sampai 17.00";
  const names = ["Pasar Minggu", "Cabang Kemang", "Tebet"];
  const two = [{ branch: "Pasar Minggu", text: `Senin sampai Jumat ${W}` }, { branch: "Cabang Kemang", text: "Sabtu 09.00 sampai 14.00" }];
  it("a weekday in a branch name is no day", () => {
    expect(hoursDiffer(`Senin sampai Jumat ${W}; Sabtu 09.00 sampai 14.00`, two, names)).toBe(false);
    expect(hoursDiffer(`Pasar Minggu: Senin sampai Jumat ${W}; Cabang Kemang: Sabtu 09.00 sampai 14.00`, two, names)).toBe(false);
    expect(hoursDiffer(`pasar minggu: Senin-Jumat 9.00-17.00; Kemang: Sabtu 09.00-14.00`, two, names)).toBe(false);
    expect(hoursDiffer(`Pasar Minggu: Senin sampai Jumat ${W}; Kemang: Sabtu 09.00 sampai 14.00`, [{ branch: "Pasar Minggu", text: `Senin sampai Minggu ${W}` }, two[1]], names)).toBe(true);
    expect(hoursDiffer(`Senin sampai Jumat ${W} di Pasar Minggu`, [two[0]], names)).toBe(false);
  });
  it("two branches swapped, or one that is gone, is a difference", () => {
    const now = [{ branch: "Cabang Kemang", text: `Kamis dan Jumat ${W}` }, { branch: "Tebet", text: `Senin sampai Rabu ${W}` }];
    expect(hoursDiffer(`Kemang: Senin sampai Rabu ${W}; Tebet: Kamis dan Jumat ${W}`, now, names)).toBe(true);
    expect(hoursDiffer(`Tebet: Senin sampai Rabu ${W}; Kemang: Kamis dan Jumat ${W}`, now, names)).toBe(false);
    expect(hoursDiffer(`Tebet: Senin sampai Rabu ${W}`, [{ branch: "Cabang Kemang", text: `Senin sampai Rabu ${W}` }], names)).toBe(true);
  });
  it("without a branch name it compares with a one-branch roster; days may be headings; an unknown heading is not judged", () => {
    expect(hoursDiffer("Senin sampai Jumat: 09.00-17.00", [two[0]], names)).toBe(false);
    expect(hoursDiffer("Senin sampai Jumat: 09.00-15.00", [two[0]], names)).toBe(true);
    expect(hoursDiffer("Bintaro: Senin 09.00-15.00", [two[0]], names)).toBe(false);
    expect(hoursDiffer("Senin 09.00-12.00 di Kemang, Selasa 09.00-12.00 di Tebet", two, names)).toBe(false);
  });
  it("names the reason when there is no proposal, and keeps the branch name beside a branch without a weekly pattern", () => {
    const h = (rows: DoctorShiftRow[], elsewhere = false) => ({ rows, elsewhere, branches: names });
    expect(why(null)).toBe("unreadable");
    expect(why(h([shift("2026-12-28", "09:00", "17:00")], true))).toBe("elsewhere");
    expect(why(h([]))).toBe("empty");
    expect(why(h([shift("2027-01-23", "09:00", "17:00")]))).toBe("irregular");
    expect(why(h([1, 2, 3, 4, 5].map((i) => shift("2026-12-28", "09:00", "17:00", `Cabang Nama Sangat Panjang Sekali Untuk Uji Batas ${i}`))))).toBe("long");
    expect(proposeHours([shift("2026-12-28", "09:00", "17:00", "Kemang"), shift("2027-01-23", "09:00", "17:00", "Tebet")])).toBe("Kemang: Senin 09.00 sampai 17.00");
    expect(new Set(Object.values(NO_PROPOSAL)).size).toBe(5);
  });
});

describe("a picked photo that is not ready", () => {
  const form = (pick: Blob, name = "x.jpg") => { const f = new FormData(); f.set("keepPhoto", "ya"); f.set("pick", new File([pick], name)); return f; };
  it("never silently keeps the stored one; without a pick it is kept; a ready one is sent", () => {
    const broken = form(new Blob(["x"])); attachPhoto(broken, null);
    expect([broken.has("keepPhoto"), broken.has("pick"), broken.has("photo")]).toEqual([false, false, false]);
    const empty = form(new Blob([])); attachPhoto(empty, null); // an empty file was picked
    expect(empty.has("keepPhoto")).toBe(false);
    const none = form(new Blob([]), ""); attachPhoto(none, null); // what a browser sends when nothing is picked
    expect(none.get("keepPhoto")).toBe("ya");
    const ready = form(new Blob(["x"])); attachPhoto(ready, new Blob(["y"], { type: "image/jpeg" }));
    expect(ready.has("photo")).toBe(true);
  });
});

describe("readHours and hoursDiffer (Row 10 / G7)", () => {
  const differ = (stored: string, roster: string) => hoursDiffer(stored, [{ branch: "Cabang Kemang", text: roster }], ["Cabang Kemang"]);
  it("parses ranges, lists, colon/dot clocks, and setiap hari", () => {
    expect(readHours("Senin–Jumat, 09.00–17.00")).toEqual(
      new Map([[1, "09.00 17.00"], [2, "09.00 17.00"], [3, "09.00 17.00"], [4, "09.00 17.00"], [5, "09.00 17.00"]]),
    );
    expect(readHours("Senin, Rabu 9.00-12.00; Sabtu 10:00 s/d 13:00")).toEqual(
      new Map([[1, "09.00 12.00"], [3, "09.00 12.00"], [6, "10.00 13.00"]]),
    );
    expect(readHours("setiap hari 09.00 sampai 21.00")).toEqual(
      new Map([0, 1, 2, 3, 4, 5, 6].map((d) => [d, "09.00 21.00"])),
    );
    expect(readHours("Dengan perjanjian")).toBeNull();
    expect(readHours("09.00–17.00")).toBeNull();
    expect(readHours("Senin sampai Jumat")).toBeNull();
  });

  it("never claims a difference it cannot read: hingga is a range, and a day that is excepted or closed is left alone", () => {
    const week = "Senin sampai Jumat 09.00 sampai 17.00";
    expect(differ("Senin hingga Jumat 09.00 hingga 17.00", week)).toBe(false);
    expect(differ("Senin s.d. Jumat 09.00 s.d. 17.00", week)).toBe(false);
    expect(differ("Setiap hari kecuali Minggu 09.00-17.00", "Senin sampai Sabtu 09.00 sampai 17.00")).toBe(false);
    expect(differ("Sabtu dan Minggu libur, Senin sampai Jumat 09.00-17.00", week)).toBe(false);
  });

  it("hoursDiffer treats equivalent hours in different wording as no difference, and null parses as no difference", () => {
    expect(differ("Senin–Jumat, 09.00–17.00", "Senin sampai Jumat 09.00 sampai 17.00")).toBe(false);
    expect(differ("Senin, Rabu 9:00-12:00; Sabtu 10.00 sd 13.00", "Senin dan Rabu 09.00 sampai 12.00; Sabtu 10.00 sampai 13.00")).toBe(false);
    expect(differ("Dengan perjanjian", "Senin sampai Jumat 09.00 sampai 17.00")).toBe(false);
    expect(differ("Senin–Jumat, 09.00–17.00", "Senin sampai Jumat 09.00 sampai 15.00")).toBe(true);
    expect(differ("Senin–Jumat, 09.00–17.00", "Senin sampai Sabtu 09.00 sampai 17.00")).toBe(true);
  });
});

describe("DoctorConsentForm schedule button and stored photo UI (Rows 7 & 10)", () => {
  const ctx = { tenantId: "t1", role: "owner", branchId: null } as never;
  it("shows Isi dari Jadwal Praktik button when proposal exists, hint when absent, and stored photo hints", () => {
    const withProp = renderToStaticMarkup(createElement(DoctorConsentForm, {
      ctx, staffId: "s1", name: "dr. Uji", slug: "dr-uji", own: false,
      current: {
        id: "c1", staffId: "s1", state: "granted", publicSlug: "dr-uji", displayName: "dr. Uji",
        title: null, scheduleSummary: "Senin 09.00–12.00", focusAreas: [], showPhoto: true,
        photoRef: "/api/v1/public/doctor-photo/x/dr-uji?v=abc", showTitleAndSip: false,
        acknowledgementRef: "Form 1", consentSha256: "a".repeat(64), grantedAt: "2026-12-01T00:00:00Z",
        grantedBy: "u1", grantedAs: "owner", withdrawnAt: null, withdrawnBy: null, withdrawnAs: null, withdrawalReason: null,
      },
      proposal: "Senin sampai Jumat 09.00 sampai 17.00",
    }));
    expect(withProp).toContain("Isi dari Jadwal Praktik");
    for (const s of Object.values(NO_PROPOSAL)) expect(withProp).not.toContain(s);
    expect(withProp).toContain('placeholder="Contoh: Senin sampai Jumat 09.00 sampai 17.00"');
    expect(withProp).toContain('name="keepPhoto" value="ya"');
    expect(withProp).toContain("Foto yang sekarang tetap dipakai. Pilih berkas hanya bila ingin menggantinya.");
    expect(withProp).toContain("Ganti foto");

    const noProp = renderToStaticMarkup(createElement(DoctorConsentForm, {
      ctx, staffId: "s1", name: "dr. Uji", slug: "dr-uji", own: false, current: null, proposal: null, noProposal: NO_PROPOSAL.irregular,
    }));
    expect(noProp).not.toContain("Isi dari Jadwal Praktik");
    expect(noProp).toContain(NO_PROPOSAL.irregular);
  });
});
