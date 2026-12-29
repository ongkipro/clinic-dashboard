// The two columns of Beranda (vendor/page.tsx): the work at the left, who is on the way and what happened at the right.
export const FIRST = 8; // matters shown at once; the rest open in place
export const ROWS = 5; // rows of a block
export const STATES = 253; // height of the card "Klinik menurut keadaan" with its gap, which always stands beside; from its classes, not yet measured

// Heights as measured at 1440 px, only to compare the columns: the head of a card, a row across the page and in a narrow card, an empty note.
const [HEAD, WIDE, NARROW, NOTE, GAP] = [85, 63, 85, 25, 16];
const card = (rows: number, row: number, most: number) => HEAD + GAP + (rows > 0 ? Math.min(rows, most) * row : NOTE) + (rows > most ? 45 : 0);

/** Which blocks stand under the queue and which beside it. When the left would end well above the right, the block that evens them out best
 * moves under the queue: the lower left of the page stays empty else. The right column always keeps a block. `fixed`: the height of what stands beside
 * in any case. */
export function homeColumns<B extends { id: string; total: number }>(blocks: B[], mine: number, others: number, fixed = 0): { work: B[]; beside: B[] } {
  const isWork = (b: B) => b.id === "gangguan" || b.id === "tagihan";
  const [first, side] = [blocks.filter(isWork), blocks.filter((b) => !isWork(b))];
  const left = card(mine, WIDE, FIRST) + (others > 0 ? card(others, WIDE, others) : 0) + Math.max(0, ...first.map((b) => card(b.total, NARROW, ROWS)));
  const split = (moved?: B) => {
    const beside = side.filter((b) => b !== moved);
    return { work: moved ? [...first, moved] : first, beside, short: beside.reduce((n, b) => n + card(b.total, NARROW, ROWS), fixed) - left - (moved ? card(moved.total, WIDE, ROWS) : 0) };
  };
  const usual = split();
  const best = usual.short > 150 && side.length > 1 ? side.map(split).reduce((a, b) => (Math.abs(b.short) < Math.abs(a.short) ? b : a), usual) : usual;
  return { work: best.work, beside: best.beside };
}
