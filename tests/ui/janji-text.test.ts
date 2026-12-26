// PLAN ranks 17 and 18: the words of the DP result before and after a change, and the address of Janji Terdampak. Pure; no database.
import { describe, expect, it } from "vitest";
import { affectedHref, clinicResult, depositBefore, depositNow, type DepositView, isDate, moment, movedDeposit, noShowAsk, parseCause, resultNow, visitedText } from "../../src/app/(app)/jadwal/janji-text";

const TZ = "Asia/Jakarta";
const ID = "0197f0a0-0000-7000-8000-000000000001";
const held = (o: Partial<NonNullable<DepositView>> = {}): NonNullable<DepositView> =>
  ({ id: ID, amount: 200_000, state: "held", cutoffHours: 24, cutoffAt: new Date("2026-12-23T10:00:00+07:00"), resultNow: "moved_to_balance", noShowNow: "forfeited", visited: null, ...o });

describe("DP words", () => {
  it("before a change: nothing held, to the balance before the limit, forfeited after it", () => {
    expect(depositBefore(null, TZ, "batal")).toBe("Tidak ada DP yang ditahan untuk janji ini.");
    expect(depositBefore(held({ state: "applied", resultNow: null }), TZ, "batal")).toBe("Tidak ada DP yang ditahan untuk janji ini.");
    expect(depositBefore(held(), TZ, "batal")).toContain("DP Rp200.000 masuk saldo pasien. Pembatalan ini masih sebelum batas");
    expect(depositBefore(held({ resultNow: "forfeited" }), TZ, "ubah")).toContain("DP Rp200.000 hangus, menjadi hak klinik.");
    expect([null, held(), held({ resultNow: "forfeited" })].map(resultNow)).toEqual(["none", "moved_to_balance", "forfeited"]);
  });
  it("a reader without the amount gets the result only", () => {
    const t = depositBefore(held({ id: null, amount: null }), TZ, "batal");
    expect(t).toContain("DP masuk saldo pasien");
    expect(t).not.toContain("Rp");
    for (const s of ["held", "applied", "moved_to_balance", "forfeited", "refunded"] as const) expect(depositNow(held({ state: s, amount: null }), TZ)).toMatch(/^DP (?!.*(Rp|null)).+\.$/);
  });
  it("after: every state has its sentence; the moved appointment says where the old DP went", () => {
    for (const s of ["held", "applied", "moved_to_balance", "forfeited", "refunded"] as const) expect(depositNow(held({ state: s }), TZ)).toMatch(/^DP Rp200\.000 .+\.$/);
    expect(depositNow(held(), TZ)).toContain("DP masuk saldo pasien");
    expect(depositNow(held({ resultNow: "forfeited" }), TZ)).toContain("sudah lewat");
    expect(movedDeposit("forfeited")).toContain("hangus");
    expect(movedDeposit(null)).toBeNull();
    expect(moment(new Date("2026-12-23T10:00:00+07:00"), TZ)).toMatch(/23 Des 2026.*10\.00 WIB$/);
  });
});

describe("DP words of 0262", () => {
  it("the clinic's cause waits for the patient's choice, unless there is nothing to choose; never forfeited", () => {
    expect([clinicResult(null, false), clinicResult(held({ state: "applied" }), false), clinicResult(held({ resultNow: "forfeited" }), false), clinicResult(held(), true)]).toEqual(["none", "none", "waiting", "moved_to_balance"]);
    expect(depositNow(held({ resultNow: "waiting" }), TZ)).toContain("Pasien perlu memilih");
    expect(movedDeposit("waiting")).toContain("tidak perlu DP lagi");
  });
  it("treated on another visit that day: said in place of the ordinary result", () => {
    for (const r of ["visited_here", "visited_elsewhere"] as const) for (const t of [depositBefore(held({ resultNow: r }), TZ, "ubah"), depositNow(held({ resultNow: r }), TZ)]) {
      expect(t).toContain(visitedText(r)!);
      expect(t).not.toContain("hak klinik");
    }
    expect(visitedText("forfeited")).toBeNull();
  });
  it("past the limit and still safe: the page does not say it is before the limit; a no-show of an old-system DP says balance", () => {
    expect(depositBefore(held(), TZ, "batal", new Date("2026-12-23T11:00:00+07:00"))).toContain("Batas perubahan sudah lewat, tetapi DP ini tidak hangus");
    expect(depositBefore(held(), TZ, "batal", new Date("2026-12-23T09:00:00+07:00"))).toContain("masih sebelum batas");
    expect([noShowAsk("Sinta", held()), noShowAsk("Sinta", null), noShowAsk("Sinta", held({ noShowNow: "moved_to_balance" }))]).toEqual([null, null, "Tandai Sinta tidak datang? DP Rp200.000 masuk saldo pasien."]);
  });
});

describe("Janji Terdampak address", () => {
  it("only a real calendar date is one (another would stop the page with an error)", () => {
    expect(["2026-12-23", "2028-02-29"].map(isDate)).toEqual([true, true]);
    expect([undefined, "", "2026-99-99", "2026-02-30", "2027-02-29", "2026-1-1", "2026-12-23x"].map(isDate)).toEqual(Array(7).fill(false));
  });
  it("reads only a known word with an id and writes the same back", () => {
    for (const [w, kind] of [["tenaga", "staff"], ["ruang", "room"], ["alat", "device"]] as const) {
      expect(parseCause(`${w}:${ID}`)).toEqual({ kind, id: ID });
      expect(new URL(affectedHref("b", { kind, id: ID }, "2026-12-24"), "http://x").searchParams.get("sebab")).toBe(`${w}:${ID}`);
    }
    for (const v of [undefined, "", "tenaga", "tenaga:1", `toString:${ID}`, `staff:${ID}`]) expect(parseCause(v)).toBeNull();
  });
});
