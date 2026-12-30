// Row B1: Antrean keeps the form cell stable while the desk is typing even when patients start or finish being served.
import { describe, expect, it } from "vitest";
import { boardCells, type BoardHas } from "../../src/app/(app)/antrean/board";
import { rowsOf } from "./support/grid";

const TIERS = ["t2", "t3", "t4", "t5", "t6"] as const;
const spans = (cells: ReturnType<typeof boardCells>) => cells.map((c) => TIERS.map((t) => c.span[t]));
const cellOf = (cells: ReturnType<typeof boardCells>, part: "forms" | "serving" | "empty") => cells.find((c) => c.parts.includes(part));

describe("Antrean board cell arrangement", () => {
  const base: BoardHas = { waiting: true, called: true, serving: false, finished: false, first: false, forms: true };

  it("held false + serving appears: forms stay in 'daftar' and serving stays visible stacked with the other lists", () => {
    const before = boardCells(base, false);
    const after = boardCells({ ...base, serving: true }, false);
    expect(cellOf(before, "forms")?.key).toBe("daftar");
    expect(cellOf(after, "forms")?.key).toBe("daftar");
    expect(cellOf(after, "serving")?.parts).toEqual(["waiting", "called", "serving"]);
    expect(after.some((c) => c.key === "kerja" || c.key === "dilayani")).toBe(false);
  });

  it("held true + serving empties: forms stay in 'kerja' at full width without an empty 'dilayani' cell, and 'empty' shows above forms when all lists empty", () => {
    const withLists = boardCells({ ...base, serving: false }, true);
    expect(cellOf(withLists, "forms")?.key).toBe("kerja");
    expect(withLists.some((c) => c.key === "dilayani")).toBe(false);
    expect(withLists.find((c) => c.key === "kerja")?.span).toEqual({ t2: 12, t3: 12, t4: 12, t5: 12, t6: 12 });
    expect(withLists.find((c) => c.key === "kerja")?.parts).toEqual(["waiting", "called", "forms"]);

    const allEmpty = boardCells({ waiting: false, called: false, serving: false, finished: false, first: false, forms: true }, true);
    expect(cellOf(allEmpty, "forms")?.key).toBe("kerja");
    expect(allEmpty.some((c) => c.key === "dilayani")).toBe(false);
    expect(allEmpty.find((c) => c.key === "kerja")?.parts).toEqual(["empty", "forms"]);
  });

  it("held null: follows the lists as before", () => {
    expect(cellOf(boardCells({ ...base, serving: false }, null), "forms")?.key).toBe("daftar");
    const serving = boardCells({ ...base, serving: true }, null);
    expect(cellOf(serving, "forms")?.key).toBe("kerja");
    expect(cellOf(serving, "serving")?.key).toBe("dilayani");
  });

  it("fillRows produces complete 12-column rows for every combination of lists, first, forms, and held", () => {
    for (const waiting of [false, true])
      for (const called of [false, true])
        for (const serving of [false, true])
          for (const finished of [false, true])
            for (const first of [false, true])
              for (const forms of [false, true])
                for (const held of [null, false, true] as const) {
                  const cells = boardCells({ waiting, called, serving, finished, first, forms }, held);
                  const s = spans(cells);
                  TIERS.forEach((tier, i) => {
                    expect(rowsOf(s, i).every((r) => r === 12), `${tier} ${JSON.stringify({ waiting, called, serving, finished, first, forms, held })}`).toBe(true);
                  });
                }
  });
});
