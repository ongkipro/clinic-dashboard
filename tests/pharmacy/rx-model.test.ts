// P17: the words on a copy of a prescription (iter, det, nedet, diserahkan sebagian) and of the next round. Pure.
import { expect, it } from "vitest";
import { handedText, roundText } from "../../src/app/(app)/apotek/rx-model";

const text = (quantity: number, handed_quantity: number, repeats = 0) => handedText({ quantity, handed: handed_quantity >= quantity, handed_quantity, repeats }, (n) => `${n} tablet`);
it("says det, nedet, a part, and how many of the allowed rounds went out", () => {
  expect([text(10, 0), text(10, 10), text(10, 4)]).toEqual(["nedet (belum diserahkan)", "det (sudah diserahkan)", "diserahkan sebagian: 4 tablet dari 10 tablet"]);
  expect([text(10, 0, 2), text(10, 10, 2), text(10, 24, 2), text(10, 30, 2)]).toEqual(["nedet (belum diserahkan)", "det 1 (sudah diserahkan 1 dari 3 kali)", "det 2, lalu diserahkan sebagian: 4 tablet dari 10 tablet", "det 3 (sudah diserahkan 3 dari 3 kali)"]);
  // a page that still reads the older answer
  expect(handedText({ quantity: 10, handed: true, repeats: 0 }, String)).toBe("det (sudah diserahkan)");
  expect(roundText({ kind: "repeat", round: 1, repeats: 2, handed: 30 })).toBe("Ulang ke-1 dari 2");
  expect(roundText({ kind: "repeat", round: 3, repeats: 2, handed: 90 })).toBe("Semua sudah diambil"); // was "Ulang ke-3 dari 2"
});
it("counts the rounds of a quantity with decimals exactly (outside review 039)", () => {
  expect(text(0.1, 0.3, 2)).toBe("det 3 (sudah diserahkan 3 dari 3 kali)");
  expect(text(0.15, 0.45, 2)).toBe("det 3 (sudah diserahkan 3 dari 3 kali)");
  expect(text(0.3, 0.4, 1)).toBe("det 1, lalu diserahkan sebagian: 0.1 tablet dari 0.3 tablet");
});
