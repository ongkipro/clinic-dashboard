// Pure copy & role-gated action checks for noneText (wave 39 row 3).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { noneText } from "../../src/app/(app)/jadwal/none-why";
import type { NoneWhy } from "../../src/modules/scheduling/booking/booking";

const BASE = { branch: "b-1", date: "2027-01-07", staff: false };
const ALL: NoneWhy[] = [
  { why: "not_here" },
  { why: "no_place", kind: "room", code: "treatment" },
  { why: "no_place", kind: "device", code: "laser" },
  { why: "nobody_may", item: "item-1" },
  { why: "branch_ends" },
  { why: "no_hours" },
  { why: "closed_day" },
  { why: "closure", note: "Libur nasional" },
  { why: "closure" },
  { why: "too_long", minutes: 65 },
  { why: "closure_part", note: "Listrik padam", minutes: 65 },
  { why: "closure_shift", note: "Listrik padam" },
  { why: "shift_over" },
  { why: "place_out_free", kind: "device", code: "laser" },
  { why: "place_full", kind: "device", code: "laser", out: true },
  { why: "over" },
  { why: "nobody_on" },
  { why: "shift_short" },
  { why: "away" },
  { why: "place_out", kind: "device", code: "laser" },
  { why: "staff_full" },
  { why: "place_full", kind: "room", code: "consultation" },
  { why: "no_match" },
  { why: "only_own" },
];

describe("noneText", () => {
  it("returns a plain Indonesian sentence for every known code and null for unknown codes", () => {
    for (const w of ALL) {
      const out = noneText(w, { ...BASE, role: "owner" });
      expect(out, w.why).not.toBeNull();
      expect(out!.text.length, w.why).toBeGreaterThan(10);
    }
    expect(noneText({ why: "something_else" }, { ...BASE, role: "owner" })).toBeNull();
  });

  it("the list above holds exactly the reasons that 0670 can give; a closure without a text still reads as a sentence", () => {
    const sql = readFileSync(new URL("../../drizzle/0670_booking_none_why.sql", import.meta.url), "utf8");
    expect([...new Set(ALL.map((w) => w.why))].sort()).toEqual([...new Set([...sql.matchAll(/'why', '(\w+)'/g)].map((m) => m[1]))].sort());
    for (const why of ["closure", "closure_part", "closure_shift"]) {
      expect(noneText({ why, note: null as unknown as undefined }, { ...BASE, role: "owner" })!.text).not.toMatch(/null|undefined|:/);
    }
  });

  it("gives manager the fix link and FO the ask for setup issues, and never gives fix to unnamed roles", () => {
    expect(noneText({ why: "nobody_on" }, { ...BASE, role: "manager" })).toEqual({
      text: "Belum ada petugas layanan ini yang dijadwalkan pada tanggal itu.",
      fix: { label: "Isi Jadwal Praktik", href: "/jadwal-staf?cabang=b-1&minggu=2027-01-07" },
    });
    expect(noneText({ why: "nobody_on" }, { ...BASE, role: "fo_cashier" })).toEqual({
      text: "Belum ada petugas layanan ini yang dijadwalkan pada tanggal itu.",
      ask: "Minta manajer cabang mengisi Jadwal Praktik.",
    });

    // not_here: owner/admin_pusat only, manager gets ask
    expect(noneText({ why: "not_here" }, { ...BASE, role: "owner" })?.fix).toEqual({
      label: "Atur Layanan Cabang",
      href: "/pengaturan/cabang/b-1#layanan",
    });
    expect(noneText({ why: "not_here" }, { ...BASE, role: "manager" })).toEqual({
      text: "Layanan ini tidak dibuka di cabang ini.",
      ask: "Minta Owner atau Admin Pusat membukanya di Data Cabang.",
    });

    // no_place: room vs device hash
    expect(noneText({ why: "no_place", kind: "room", code: "treatment" }, { ...BASE, role: "manager" })).toEqual({
      text: "Ruang tindakan untuk layanan ini belum ada di cabang ini.",
      fix: { label: "Atur Ruang & Alat", href: "/pengaturan/cabang/b-1#ruang" },
    });
    expect(noneText({ why: "no_place", kind: "device", code: "laser" }, { ...BASE, role: "manager" })).toEqual({
      text: "Alat Laser untuk layanan ini belum ada di cabang ini.",
      fix: { label: "Atur Ruang & Alat", href: "/pengaturan/cabang/b-1#alat" },
    });
    expect(noneText({ why: "no_place", kind: "device", code: "laser" }, { ...BASE, role: "fo_cashier" })?.fix).toBeUndefined();
    expect(noneText({ why: "no_place", kind: "device", code: "laser" }, { ...BASE, role: "fo_cashier" })?.ask).toBe(
      "Minta manajer cabang melengkapinya di Data Cabang.",
    );

    // nobody_may: staff-specific vs any staff
    expect(noneText({ why: "nobody_may", item: "item-1" }, { ...BASE, role: "manager", staff: true })).toEqual({
      text: "Petugas yang dipilih tidak mengerjakan layanan ini di cabang ini. Pilih petugas lain.",
    });
    expect(noneText({ why: "nobody_may", item: "item-1" }, { ...BASE, role: "manager", staff: false })).toEqual({
      text: "Belum ada petugas di cabang ini yang boleh mengerjakan layanan ini.",
      fix: { label: "Atur Petugas Layanan", href: "/layanan/item-1/ubah#staf" },
    });

    // place_out: FO and central_cs also get Janji Terdampak, doctor does not
    expect(noneText({ why: "place_out", kind: "device", code: "laser" }, { ...BASE, role: "fo_cashier" })?.fix).toEqual({
      label: "Buka Janji Terdampak",
      href: "/jadwal/terdampak?cabang=b-1",
    });
    expect(noneText({ why: "place_out", kind: "device", code: "laser" }, { ...BASE, role: "doctor" })?.fix).toBeUndefined();

    // unnamed roles (e.g. doctor, bc, nurse) never receive a fix link for any code
    for (const role of ["doctor", "nurse", "therapist", "bc", "finance"]) {
      for (const w of ALL) {
        expect(noneText(w, { ...BASE, role })?.fix, `${role} ${w.why}`).toBeUndefined();
      }
    }
  });

  it("a closure of part of the day, an ended shift and an outage are named as they are", () => {
    const say = (w: NoneWhy, staff = false) => noneText(w, { ...BASE, role: "fo_cashier", staff })?.text;
    expect(say({ why: "closure_part", note: "Listrik padam", minutes: 65 })).toBe("Ada penutupan cabang pada tanggal itu: Listrik padam. Karena itu tidak ada jam buka yang cukup untuk layanan ini (65 menit).");
    expect(say({ why: "closure_shift", note: "Listrik padam" }, true)).toBe("Ada penutupan cabang pada tanggal itu: Listrik padam. Karena itu jam praktik petugas yang dipilih tidak cukup untuk layanan ini.");
    expect(say({ why: "shift_over" })).toBe("Jam praktik petugas layanan ini hari ini sudah lewat, atau sisanya tidak cukup untuk layanan ini.");
    expect(say({ why: "place_out_free", kind: "device", code: "laser" })).toBe("Alat Laser tidak bisa dipakai pada jam petugasnya kosong.");
    expect(say({ why: "place_full", kind: "device", code: "laser", out: true })).toBe("Alat Laser sudah penuh atau tidak bisa dipakai pada jam petugasnya kosong.");
  });

  it("uses staff-specific wording when a staff member was selected", () => {
    expect(noneText({ why: "nobody_on" }, { ...BASE, role: "fo_cashier", staff: true })?.text).toBe(
      "Petugas yang dipilih tidak dijadwalkan praktik pada tanggal itu.",
    );
    expect(noneText({ why: "away" }, { ...BASE, role: "fo_cashier", staff: true })?.text).toBe(
      "Petugas yang dipilih berhalangan atau istirahat pada jam yang tersisa.",
    );
    expect(noneText({ why: "staff_full" }, { ...BASE, role: "fo_cashier", staff: true })?.text).toBe(
      "Petugas yang dipilih sudah penuh pada tanggal itu.",
    );
    expect(noneText({ why: "closure", note: "Libur nasional" }, { ...BASE, role: "fo_cashier" })?.text).toBe(
      "Cabang tutup pada tanggal itu: Libur nasional.",
    );
    expect(noneText({ why: "too_long", minutes: 65 }, { ...BASE, role: "fo_cashier" })?.text).toBe(
      "Jam buka pada tanggal itu tidak cukup panjang untuk layanan ini (65 menit).",
    );
  });
});
