// Row B2: the TV speaks each call once, oldest first, never repeating an older call when a newer one leaves.
import { describe, expect, it } from "vitest";
import { type Call, newCalls } from "../../src/app/layar-antrean/[token]/calls";

describe("newCalls", () => {
  const c = (number: string, room: string, at: number): Call => ({ number, room, at });

  it("a newer call leaves -> nothing spoken", () => {
    // Previously saw A-002 at 2000 and A-001 at 1000, so after = 2000; now A-002 enters the room and leaves A-001 on top.
    expect(newCalls([c("A-001", "Ruang Konsul 1", 1000)], 2000)).toEqual([]);
  });

  it("same number with a newer at (Panggil Ulang to the same room) -> spoken once more", () => {
    const again = c("A-001", "Ruang Konsul 1", 3000);
    expect(newCalls([again], 2000)).toEqual([again]);
  });

  it("two new calls within one refresh interval -> both returned, oldest first", () => {
    const first = c("A-002", "Ruang Konsul 1", 2100);
    const second = c("A-003", "Ruang Laser 1", 2400);
    // Feed arrives newest first (ORDER BY called_at DESC).
    expect(newCalls([second, first, c("A-001", "Ruang Konsul 1", 1000)], 2000)).toEqual([first, second]);
  });

  it("nothing newer -> empty", () => {
    expect(newCalls([c("A-001", "Ruang Konsul 1", 2000), c("A-000", "Ruang Konsul 2", 1500)], 2000)).toEqual([]);
    expect(newCalls([], 2000)).toEqual([]);
  });
});
