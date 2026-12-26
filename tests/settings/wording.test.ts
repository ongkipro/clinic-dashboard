// The words of Pengaturan (src/app/(app)/pengaturan/wording.ts) lie over the registry: they may rename, never change a key, an option
// value or a bound, and no internal code or spec word reaches the screen.
import { describe, expect, it } from "vitest";
import { noteOf, plain, refusal, splitNote } from "../../src/app/(app)/pengaturan/wording";
import { SETTINGS, SETTING_BY_KEY, shown } from "../../src/modules/settings/registry";
import type { Spec, Value } from "../../src/modules/settings/spec";

const LIVE = SETTINGS.filter((s) => !s.hidden).map(shown);
// The rule of a spec without its words.
function rule(s: Spec): unknown {
  switch (s.t) {
    case "int": return [s.t, s.min, s.max];
    case "text": return [s.t, s.min, s.max, s.pattern];
    case "enum": return [s.t, s.of.map((o) => o.v)];
    case "opt": return [s.t, rule(s.of)];
    case "list": return [s.t, s.min, s.max, s.desc, s.unique, rule(s.of)];
    case "obj": return [s.t, s.f.map((f) => [f.k, rule(f.s)]), s.lt, s.le];
    case "oneof": return [s.t, s.of.map((o) => [o.k, o.s && rule(o.s)])];
    default: return s;
  }
}
function words(s: Spec): string[] {
  switch (s.t) {
    case "int": return [s.unit];
    case "bool": return [s.on ?? "", s.off ?? ""];
    case "text": return [s.hint ?? ""];
    case "enum": return s.of.map((o) => o.l);
    case "opt": return [s.off, ...words(s.of)];
    case "list": return words(s.of);
    case "obj": return s.f.flatMap((f) => [f.l, ...words(f.s)]);
    case "oneof": return s.of.flatMap((o) => [o.l, ...(o.s ? words(o.s) : [])]);
    default: return [];
  }
}

describe("Pengaturan wording", () => {
  it("renames only: keys, option values and bounds stay the registry's", () => {
    for (const def of LIVE) {
      const p = plain(def);
      expect({ ...p, label: "", spec: null }, def.key).toEqual({ ...def, label: "", spec: null });
      if (def.kind === "value" && p.kind === "value") expect(rule(p.spec), def.key).toEqual(rule(def.spec));
    }
  });
  it("shows no internal code, spec word or em dash", () => {
    const BAD = /\b(SET|CD|PR|UX|UI|DEC|IAM|BILL|PRIV|RG|PRD)-\d|prefiks|\bvoid\b|\bMDR\b|H[-+](\d|\)|$)|horizon|\bmock\b|\bdefault\b|KlinikMu|platform|eskalasi|opname|\bPO\b|—|;/i;
    for (const def of LIVE) {
      const p = plain(def);
      const text = [p.label, noteOf(def.key) ?? "", ...(p.kind === "value" ? words(p.spec) : [])];
      for (const t of text) expect(BAD.test(t) ? `${def.key}: ${t}` : null).toBeNull();
    }
  });
  it("a long note stands as two sentences under the name and loses nothing: the rest is read in the form", () => {
    for (const def of LIVE) {
      const { short, rest } = splitNote(def.key);
      expect([short, rest].filter(Boolean).join(" "), def.key).toBe(noteOf(def.key) ?? "");
      expect((short ?? "").split(/(?<=\.)\s+/).length, def.key).toBeLessThanOrEqual(2);
    }
    expect(splitNote("SET-51").rest).toMatch(/Buka hanya bila ada dokter yang menjawab setiap hari\.$/);
    expect(splitNote("SET-18")).toEqual({ short: "Tidak ada pesan pukul 21.00 sampai 07.00 waktu cabang.", rest: null });
  });
  it("a refusal names the field as the form shows it, and says nothing when the value fits", () => {
    const def = (k: string) => shown(SETTING_BY_KEY.get(k)!);
    expect(refusal(def("SET-8"), 1500)).toBe("Masa berlaku paket harus 30–1095 hari.");
    expect(refusal(def("SET-16"), { horizon: 91, batas: 2 })).toBe("Paling jauh harus 1–90 hari ke depan.");
    expect(refusal(def("SET-1"), { nama: null, aksen: "#7FD4E8" })).toMatch(/^Warna utama terlalu terang/);
    expect(refusal(def("SET-1"), { nama: null, aksen: "biru" })).toMatch(/contoh #0A6E86\.$/);
    for (const d of LIVE) {
      if (d.kind !== "value") continue;
      // The stored default also holds the held fields (SET-41), which the form never posts.
      const v = d.held && d.spec.t === "obj" ? Object.fromEntries(d.spec.f.map((f) => [f.k, (d.default as Record<string, Value>)[f.k]])) : d.default;
      expect(refusal(d, v), d.key).toBeNull();
    }
  });
});
