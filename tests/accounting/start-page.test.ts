// Pure parts of Mulai Buku Resmi (0261) and Produk Belum Ditagih (0256): what a reader is told, and what the database would accept.
import { describe, expect, it } from "vitest";
import { statusText } from "../../src/app/(app)/keuangan/buku-besar/labels";
import { BLOCK, correctionLines, field, natural, steps } from "../../src/app/(app)/keuangan/buku-besar/mulai/labels";
import { CAUSE, CAUSE_EFFECT, causesOf } from "../../src/app/(app)/keuangan/buku-besar/penyerahan/labels";
import { HANDOVER_CAUSES } from "../../src/modules/accounting/postings/schema";
import { type LedgerStart, START_BLOCKS } from "../../src/modules/accounting/start/start";

const START = "2026-12-01";
const s = (o: Partial<LedgerStart>) => ({ block: null, map_signed: true, opening_signed: true, starts_on: START, waiting: 0, differences: [], draft: { id: "d", starts_on: START, source_note: "Rekening koran", prepared_at: "", by: null }, ...o });
const done = (o: Partial<LedgerStart>) => steps(s(o)).filter((x) => x.done).map((x) => x.id);

describe("Mulai Buku Resmi", () => {
  it("every reason of the database has a sentence", () => {
    for (const b of START_BLOCKS) expect(BLOCK[b], b).toMatch(/\.$/);
    expect(Object.keys(BLOCK).sort()).toEqual([...START_BLOCKS].sort());
  });
  it("the steps follow the facts; the start itself is never shown as done", () => {
    expect(done({})).toEqual(["peta", "data", "saldo", "akuntan"]);
    expect(done({ block: "map_unsigned", map_signed: false, opening_signed: false, draft: null })).toEqual(["data"]);
    expect(done({ block: "postings_waiting", waiting: 2 })).toEqual(["peta", "saldo", "akuntan"]);
    expect(done({ block: "lists_differ", differences: [{ account: "inventory", label: "Persediaan", journal: 2, detail: 1 }] })).toEqual(["peta", "saldo", "akuntan"]);
    // changed figures: prepared and approved are both open again, whatever the old approval says
    expect(done({ block: "opening_changed" })).toEqual(["peta", "data"]);
    expect(done({ block: "no_opening", draft: { ...s({}).draft!, starts_on: "2026-11-01" } })).toEqual(["peta", "data"]);
  });
  it("a debt is shown as an amount, not as a minus; a field names its account and branch", () => {
    expect([natural({ class: "asset", amount: 5 }), natural({ class: "liability", amount: -5 }), natural({ class: "equity", amount: -5 })]).toEqual([5, 5, 5]);
    expect([field("bank", null), field("cash_shift", "b1")]).toEqual(["saldo:bank:-", "saldo:cash_shift:b1"]);
  });
  it("Bertambah raises what is typed: an asset on the debit side, a debt on the credit side, always against the opening equity", () => {
    const lines = (cls: string, more: boolean) => correctionLines(cls, more, "x", null, 5).map((l) => [l.account, "debit" in l ? 5 : -5]);
    expect(lines("asset", true)).toEqual([["x", 5], ["opening_balance_equity", -5]]);
    expect(lines("asset", false)).toEqual([["x", -5], ["opening_balance_equity", 5]]);
    expect(lines("liability", true)).toEqual([["x", -5], ["opening_balance_equity", 5]]);
    expect(lines("equity", false)).toEqual([["x", 5], ["opening_balance_equity", -5]]);
  });
  it("the status of the books: preview, official from a day, and a new map that is not signed", () => {
    const st = { state: "preview" as const, map_version: "v", map_signed: true, activated: false, locked_periods: [] };
    expect(statusText(st)).toMatchObject({ title: "Pratinjau, bukan buku resmi", detail: expect.stringContaining("Owner belum memulai buku resmi") });
    expect(statusText({ ...st, state: "active", activated: true, starts_on: START })).toMatchObject({ title: "Buku resmi", detail: "Berjalan sejak 1 Des 2026." });
    expect(statusText({ ...st, map_signed: false, activated: true, starts_on: START }).detail).toContain("yang baru belum disetujui");
  });
});

describe("Produk Belum Ditagih", () => {
  it("every reason has a name and says what it does to the books", () => {
    for (const c of HANDOVER_CAUSES) expect([CAUSE[c], CAUSE_EFFECT[c]].every(Boolean), c).toBe(true);
  });
  it("offers only what the database accepts", () => {
    const line = { id: "l", label: "x" } as never;
    expect(causesOf({ lines: [line], visit_open: true, fractional: false })).toEqual(["billed_unlinked", "free_or_lost"]);
    expect(causesOf({ lines: [], visit_open: true, fractional: true })).toEqual(["partial_unit", "free_or_lost"]);
    expect(causesOf({ lines: [], visit_open: false, fractional: false })).toEqual(["never_billed", "free_or_lost"]);
  });
});
