// What an etiket says and how it is divided over small stickers (GW-3). Pure: the page gives the facts, label-print.tsx measures and draws.
// Nothing is ever cut off: what does not fit on a sticker goes to the next one, and each one repeats the clinic and the patient.
import type { DispensingDetail } from "../../../modules/pharmacy/pharmacy";
import { dayAt } from "../branch-time";
import { amount } from "../ruang/sisa/labels";
import { date, rxNumber, STORE_LABEL } from "./labels";

/** The papers of the label printers clinics use: two cut stickers and a roll of 76 mm, whose length follows the text. */
export const LABEL_SIZES = {
  "50x30": { name: "50 × 30 mm", w: 50, h: 30, pad: 1.5 },
  "50x40": { name: "50 × 40 mm", w: 50, h: 40, pad: 2 },
  "76": { name: "Gulungan 76 mm", w: 76, h: null, pad: 3 },
} as const;
export type LabelSize = keyof typeof LABEL_SIZES;
export const labelSize = (x: unknown): LabelSize => (typeof x === "string" && Object.hasOwn(LABEL_SIZES, x) ? (x as LabelSize) : "76");

/** The head of the printed label: the clinic, the branch with its address and time zone, and the pharmacist who prints it. */
export type LabelHead = { clinic: string; branch: string; address: string | null; timezone: string; pharmacist: string };
export type LabelBlock = { kind: "clinic" | "line" | "name" | "use" | "box"; text: string };
export type LabelText = { id: string; clinic: string; branch: string; address: string | null; pharmacist: string; number: string; day: string; patient: string; born: string | null; item: string; use: string | null; external: boolean; until: string | null; /** months it keeps once opened (GF-7) */ opened: number | null };
export const openedText = (months: number) => `Setelah dibuka, pakai paling lama ${months} bulan`;

type Storage = keyof typeof STORE_LABEL;
/** `storage`: of the stock item. A ready product at room temperature says nothing about it; a compounded one always names how to keep it. */
export function labelText(d: DispensingDetail, head: LabelHead, storage?: Storage | null, opened?: number | null): LabelText {
  const batches = (d.state === "handed" ? d.batches : d.suggestion) ?? [];
  const expiry = d.compounding ? `Pakai sebelum ${date(d.compounding.use_by)}` : batches.length ? `Kedaluwarsa ${[...new Set(batches.map((b) => date(b.expiry)))].join(", ")}` : null;
  const keep = d.compounding ? STORE_LABEL[d.compounding.storage] : storage && storage !== "ruang" ? STORE_LABEL[storage] : null;
  return {
    id: d.id, ...head, number: rxNumber(d.prescription?.id ?? d.id), day: dayAt(d.handed_at ?? d.prepared_at ?? d.queued_at, head.timezone),
    patient: d.patient.name, born: d.birth_date && date(d.birth_date), item: `${d.item.name}, ${amount(Number(d.quantity), d.item.unit)}`,
    use: d.prescription?.signa ?? null, external: d.external_use, until: [expiry, keep].filter(Boolean).join(". ") || null, opened: d.compounding ? null : opened ?? null,
  };
}

/** The lines of one label. `head` stands on each of its stickers. The small papers leave out the address: clinic and branch say where it comes from. */
export function labelBlocks(x: LabelText, size: LabelSize): { head: LabelBlock[]; body: LabelBlock[] } {
  const small = LABEL_SIZES[size].h !== null;
  const line = (text: string): LabelBlock => ({ kind: "line", text });
  const patient: LabelBlock = { kind: "name", text: x.born ? `${x.patient}, lahir ${x.born}` : x.patient };
  const number = `No. ${x.number} · ${x.day}`;
  const by = `Apoteker: ${x.pharmacist}`;
  const what: LabelBlock[] = [
    line(x.item),
    ...(x.external ? [{ kind: "box" as const, text: "OBAT LUAR, TIDAK UNTUK DIMINUM" }] : []),
    ...(x.use ? [{ kind: "use" as const, text: x.use }] : []),
    ...(x.until ? [line(x.until)] : []),
    ...(x.opened ? [line(openedText(x.opened))] : []),
  ];
  return small
    ? { head: [{ kind: "clinic", text: `${x.clinic}, ${x.branch}` }, patient], body: [...what, line(`${number} · ${by}`)] }
    : { head: [{ kind: "clinic", text: x.clinic }, line([x.branch, x.address].filter(Boolean).join(", ")), line(by), line(number), patient], body: what };
}

type Measure = (b: LabelBlock) => number;
/** Whole lines first: each goes to the first sticker with room for it, so the directions are not torn apart to fill one up. Only what is
 *  longer than an empty sticker is divided, between two words, and its next part never stands on a sticker before the one it goes on from. */
function fill(body: readonly LabelBlock[], height: Measure, room: number): LabelBlock[][] {
  const out: { blocks: LabelBlock[]; left: number }[] = [];
  const put = (b: LabelBlock, h: number, from: number) => {
    let i = out.findIndex((s, k) => k >= from && s.left >= h);
    if (i < 0) i = out.push({ blocks: [], left: room }) - 1;
    out[i].blocks.push(b);
    out[i].left -= h;
    return i;
  };
  for (const b of body) {
    let words = b.text.split(/\s+/);
    let from = 0;
    while (words.length) {
      const part = (n: number): LabelBlock => ({ ...b, text: words.slice(0, n).join(" ") });
      let n = words.length;
      if (height(part(n)) > room) {
        let low = 1; // a word always moves on, also one that is longer than the sticker
        for (let high = n - 1; low < high; ) {
          const mid = Math.ceil((low + high) / 2);
          if (height(part(mid)) <= room) low = mid;
          else high = mid - 1;
        }
        n = low;
      }
      from = put(part(n), height(part(n)), from);
      words = words.slice(n);
    }
  }
  return out.map((s) => s.blocks);
}

/** The stickers of one label, each with its own lines. `room`: the height under the head; `count`: the height of the line "1 dari 2". */
export function stickers(body: readonly LabelBlock[], height: Measure, room: number, count: number): LabelBlock[][] {
  const one = fill(body, height, room);
  return one.length <= 1 ? one : fill(body, height, Math.max(room - count, 0));
}
