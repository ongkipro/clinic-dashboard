// The etiket on small stickers (GW-3): what each paper says, and that nothing is lost, cut off or left without the patient when it is divided.
import { describe, expect, it } from "vitest";
import { type LabelBlock, labelBlocks, type LabelHead, labelSize, labelText, stickers } from "../../src/app/(app)/apotek/label-text";

const HEAD: LabelHead = { clinic: "PT Uji Cantik", branch: "Kemang", address: "Jl. Uji 1", timezone: "Asia/Jakarta", pharmacist: "Apt. Uji" };
const USE = "Oleskan tipis di wajah malam hari setelah mencuci muka, hindari area mata dan bibir, tunggu dua puluh menit sebelum pelembap, dan hentikan bila perih lebih dari dua hari.";
const item = (over: Record<string, unknown> = {}) => ({ id: "00000000-0000-7000-8000-00000000abcd", state: "prepared", queued_at: "2026-12-24T03:00:00Z", prepared_at: "2026-12-24T04:00:00Z", handed_at: null,
  patient: { name: "Sari Uji" }, birth_date: "1995-07-09", item: { name: "Tretinoin 0,05%", unit: "tube" }, quantity: 1, external_use: true,
  prescription: { id: "00000000-0000-7000-8000-000012345678", signa: USE }, compounding: null, batches: [], suggestion: [{ batch_no: "T-1", quantity: 1, expiry: "2027-12-31" }], ...over }) as never;
const text = (b: readonly LabelBlock[]) => b.map((x) => x.text).join("\n");
// a line of 30 letters is 3 high: enough to stand for the browser that measures
const height = (b: LabelBlock) => Math.ceil(b.text.length / 30) * 3;

describe("what an etiket says", () => {
  it("50 mm: clinic with branch, patient, item, external use, directions, expiry, number and pharmacist; the address stays off", () => {
    const { head, body } = labelBlocks(labelText(item(), HEAD), "50x30");
    expect(head.map((b) => b.text)).toEqual(["PT Uji Cantik, Kemang", "Sari Uji, lahir 9 Jul 1995"]);
    expect(body.map((b) => b.text)).toEqual(["Tretinoin 0,05%, 1 tube", "OBAT LUAR, TIDAK UNTUK DIMINUM", USE, "Kedaluwarsa 31 Des 2027", "No. 12345678 · 24 Des 2026 · Apoteker: Apt. Uji"]);
    expect(text([...head, ...body])).not.toContain("Jl. Uji 1");
    expect(text(labelBlocks(labelText(item(), HEAD), "76").head)).toContain("Kemang, Jl. Uji 1");
  });
  it("how to keep it: a ready product only when it needs a cool place, a compounded one always", () => {
    const until = (d: never, storage?: "ruang" | "sejuk" | "dingin" | null) => labelText(d, HEAD, storage).until;
    expect(until(item(), "ruang")).toBe("Kedaluwarsa 31 Des 2027");
    expect(until(item(), null)).toBe("Kedaluwarsa 31 Des 2027");
    expect(until(item(), "dingin")).toBe("Kedaluwarsa 31 Des 2027. Kulkas, 2 sampai 8°C");
    expect(until(item({ compounding: { use_by: "2027-01-20", storage: "ruang" } }), "dingin")).toBe("Pakai sebelum 20 Jan 2027. Suhu ruang, di bawah 30°C");
  });
  it("a medicine to swallow carries no external-use line, a product without a prescription no directions", () => {
    expect(labelBlocks(labelText(item({ external_use: false, prescription: null }), HEAD), "50x40").body.map((b) => b.kind)).toEqual(["line", "line", "line"]);
  });
  it("an unknown size of an older device is the roll", () => {
    expect([labelSize("50x30"), labelSize("toString"), labelSize(null)]).toEqual(["50x30", "76", "76"]);
  });
});

describe("divided over stickers", () => {
  const { body } = labelBlocks(labelText(item(), HEAD), "50x30");
  it("fits: one sticker, in reading order", () => {
    expect(stickers(body, height, 60, 3)).toEqual([body]);
  });
  it("too long: the directions stay whole on one sticker, and every line is on exactly one of them", () => {
    const out = stickers(body, height, 21, 3);
    expect(out.length).toBeGreaterThan(1);
    expect(out.flat().filter((b) => b.kind === "use")).toEqual([{ kind: "use", text: USE }]);
    expect(out.flat().map((b) => b.text).sort()).toEqual(body.map((b) => b.text).sort());
    for (const s of out) expect(s.reduce((n, b) => n + height(b), 0)).toBeLessThanOrEqual(18); // 21 less the line "1 dari 2"
  });
  it("directions longer than a whole sticker: divided between words, none lost and in order", () => {
    const out = stickers(body, height, 12, 3);
    expect(out.flat().filter((b) => b.kind === "use").map((b) => b.text).join(" ")).toBe(USE);
    for (const s of out) expect(s.reduce((n, b) => n + height(b), 0)).toBeLessThanOrEqual(9);
  });
  it("directions that must be divided read in the order of the stickers, also when the first one has room left", () => {
    const parts = [{ kind: "line", text: "Krim uji" }, { kind: "use", text: "satu dua tiga empat lima enam tujuh delapan sembilan sepuluh" }] as LabelBlock[];
    const h = (b: LabelBlock) => b.text.split(" ").length; // the item leaves room for two words, the last two of the directions would fit there
    const out = stickers(parts, h, 9, 1);
    expect(out.length).toBeGreaterThan(1);
    expect(out.flat().filter((b) => b.kind === "use").map((b) => b.text).join(" ")).toBe(parts[1].text);
  });
  it("no room at all still ends: a word on each", () => {
    expect(text(stickers([{ kind: "use", text: "satu dua tiga" }], height, 1, 3).flat())).toBe("satu\ndua\ntiga");
  });
});
