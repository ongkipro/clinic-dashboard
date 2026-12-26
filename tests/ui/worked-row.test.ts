// The row that is worked on (APPLE-LAYER.md 3.1): where rows stand after an answer, and the one main step of a visit. Presses in a browser: layer.spec.ts.
import { describe, expect, it } from "vitest";
import { beingSeen, billPage, boardBlocker, mainStep } from "../../src/app/(app)/hari-ini/labels";
import { arrange } from "../../src/components/templates/worked-row";

const all = () => true;
const held = (...ids: string[]) => (id: string) => ids.includes(id);

describe("arrange", () => {
  it("without a held row the server's groups and order stand", () => {
    expect(arrange({ a: ["1", "2"], b: [] }, { a: ["2"], b: ["1"] }, held(), all)).toEqual({ a: ["2"], b: ["1"] });
  });
  it("a held row stays in its group and behind the row it stood behind, and stands nowhere else", () => {
    expect(arrange({ a: ["1", "2", "3"], b: ["9"] }, { a: ["1", "3"], b: ["2", "9"] }, held("2"), all)).toEqual({ a: ["1", "2", "3"], b: ["9"] });
  });
  it("the first row stays first, and a group the server no longer has stays for its held row", () => {
    expect(arrange({ a: ["1", "2"] }, { b: ["1", "2"] }, held("1"), all)).toEqual({ a: ["1"], b: ["2"] });
    expect(arrange({ a: ["1", "2"] }, { a: ["2"], b: ["1"] }, held("1"), all)).toEqual({ a: ["1", "2"], b: [] });
  });
  it("two held rows keep their order, a new row comes in where the server says", () => {
    expect(arrange({ a: ["1", "2", "3"] }, { a: ["3", "4"], b: ["1", "2"] }, held("1", "2"), all)).toEqual({ a: ["1", "2", "3", "4"], b: [] });
  });
  it("a held row that is gone from the server is not drawn", () => {
    expect(arrange({ a: ["1", "2"] }, { a: ["2"] }, held("1"), (id) => id !== "1")).toEqual({ a: ["2"] });
  });
  it("every row stands exactly once", () => {
    const out = arrange({ a: ["1", "2", "3"], b: ["4"] }, { a: ["3"], b: ["1", "4", "2"], c: ["5"] }, held("1", "4"), all);
    expect(Object.values(out).flat().sort()).toEqual(["1", "2", "3", "4", "5"]);
  });
});

describe("mainStep", () => {
  const v = { bill: false, blocked: false, paid: false, list: undefined };
  it("a bill to be paid comes first, whatever else can be done", () => {
    expect(mainStep({ ...v, bill: true, list: "menunggu" })).toBe("tagih");
  });
  it("a waiting number that has not paid is called; a paid visit is closed", () => {
    expect(mainStep({ ...v, list: "menunggu" })).toBe("panggil");
    expect(mainStep({ ...v, paid: true, list: "menunggu" })).toBe("tutup");
  });
  it("a visit that cannot be closed never shows Tutup Kunjungan as its step", () => {
    expect(mainStep({ ...v, blocked: true, paid: true })).toBeNull();
    expect(mainStep({ ...v, blocked: true, paid: true, list: "menunggu" })).toBe("panggil");
  });
  it("a patient who is with the BC or the doctor, or goes there next, has no Tutup Kunjungan as the step", () => {
    const at = (intake: string, doctor: string) => mainStep({ ...v, list: "dilayani", seen: beingSeen({ intake, doctor } as Parameters<typeof beingSeen>[0]) });
    expect([at("in_progress", "not_started"), at("done", "not_started"), at("done", "in_progress")]).toEqual([null, null, null]);
    expect([at("done", "done"), at("not_started", "not_started")]).toEqual(["tutup", "tutup"]);
    expect(mainStep({ ...v, paid: true, seen: true, list: "dilayani" })).toBeNull();
    expect(mainStep({ ...v, list: "dilayani", sale: true })).toBe("jual"); // a chosen package is sold before the visit is closed
    expect(mainStep({ ...v, bill: true, sale: true, list: "dilayani" })).toBe("tagih");
  });
  it("Tagih opens the patient's own bill, and a choice without a bill is not said to wait for the apotek", () => {
    const visit = (payment: string, selection: string, closedAt: Date | null = null) => ({ id: "v1", payment, selection, closedAt }) as Parameters<typeof billPage>[0] & Parameters<typeof boardBlocker>[0];
    expect([visit("in_progress", "done"), visit("not_started", "done"), visit("not_started", "not_started"), visit("done", "done")].map(billPage)).toEqual(["/kasir/kunjungan/v1", "/kasir/kunjungan/v1", null, null]);
    const say = (x: ReturnType<typeof visit>, b: string) => boardBlocker(x, b, "Obat belum diserahkan");
    expect(say(visit("not_started", "done"), "Obat belum diserahkan")).toBe("Belum ditagih di Kasir");
    expect(say(visit("done", "done"), "Obat belum diserahkan")).toBe("Obat belum diserahkan");
    expect(say(visit("not_started", "not_started"), "Obat belum diserahkan")).toBe("Obat belum diserahkan");
    expect(say(visit("not_started", "done"), "Menunggu wali pasien")).toBe("Menunggu wali pasien");
  });
});
