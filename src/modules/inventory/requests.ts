// Permintaan Barang (GF-3, 0496): a branch asks another branch or Pembelian for goods. A transfer or a PO answers it; "part" and "done" are read from those documents, so
// a cancelled transfer opens the request again. Quantities only: no price and no patient.
import type pg from "pg";
import { command, type Qty, qty, read } from "./stock";

export type RequestState = "asked" | "part" | "done" | "refused" | "cancelled";
export type RequestLine = { item_id: string; name: string; unit: string; quantity: number; given: number };
export type GoodsRequest = {
  id: string; state: RequestState; branch_id: string; branch: string; to_branch_id: string | null; to_branch: string | null; needed_by: string | null; note: string | null; reason: string | null;
  requested_at: string; closed_at: string | null; by: string | null; /** asked by the reader's own branch */ own: boolean; /** the reader may answer it now */ answers: boolean; lines: RequestLine[];
  links: { transfer_id: string | null; po_id: string | null; number: string | null; state: string; at: string }[];
};
export type Elsewhere = { branches: { id: string; name: string }[]; items: { id: string; name: string; unit: string; here: number }[]; stock: { item_id: string; branch_id: string; free: number; expiry: string }[] };
export const goodsRequests = (db: pg.ClientBase) => read<GoodsRequest[]>(db, `select goods_request_list(null) as r`, []);
/** null: not of this clinic or branch. */
export const goodsRequest = async (db: pg.ClientBase, id: string) => (await read<GoodsRequest[]>(db, `select goods_request_list($1) as r`, [id]))[0] ?? null;
export const goodsElsewhere = (db: pg.ClientBase) => read<Elsewhere>(db, `select goods_elsewhere() as r`, []);
/** What is still missing, per item. */
export const missing = (r: Pick<GoodsRequest, "lines">) => r.lines.flatMap((l) => (l.given < l.quantity ? [{ itemId: l.item_id, name: l.name, unit: l.unit, quantity: Math.round((l.quantity - l.given) * 10_000) / 10_000 }] : []));

export async function askGoods(db: pg.ClientBase, key: string, p: { toBranchId: string | null; neededBy: string | null; note: string | null; lines: { itemId: string; quantity: Qty }[] }) {
  const body = { to_branch_id: p.toBranchId, needed_by: p.neededBy, note: p.note, lines: p.lines.map((l) => ({ item_id: l.itemId, quantity: qty(l.quantity) })) };
  const out = await command<string>(db, "goods_request_create", key, body, `select goods_request_create($1, $2::jsonb) as r`, [key, JSON.stringify(body)]);
  return { requestId: out.result!, replayed: out.replayed };
}
/** In the transaction that sends the transfer or writes the PO. */
export const linkRequest = (db: pg.ClientBase, key: string, requestId: string, doc: { transferId?: string; poId?: string }) =>
  command<string>(db, "goods_request_link", key, { request_id: requestId, transfer_id: doc.transferId ?? null, po_id: doc.poId ?? null }, `select goods_request_link($1, $2, $3) as r`, [requestId, doc.transferId ?? null, doc.poId ?? null]);
export const closeRequest = (db: pg.ClientBase, key: string, requestId: string, outcome: "refused" | "cancelled", reason: string | null) =>
  command<string>(db, "goods_request_close", key, { request_id: requestId, outcome, reason }, `select goods_request_close($1, $2, $3) as r`, [requestId, outcome, reason]);

/** Batches for what is missing, first to expire first, out of one depot: the one that covers most. */
export function fromStore<H extends { depot_id: string; item_id: string; batch_id: string; quantity: number; expiry: string }>(want: { itemId: string; quantity: number }[], holdings: H[]) {
  const per = Map.groupBy(holdings, (h) => h.depot_id);
  const picks = [...per].map(([depot, hs]) => {
    const rows: { batch: string; quantity: number }[] = [];
    let got = 0;
    for (const w of want) {
      let left = w.quantity;
      for (const h of hs.filter((x) => x.item_id === w.itemId).sort((a, b) => a.expiry.localeCompare(b.expiry))) {
        const take = Math.round(Math.min(left, h.quantity) * 10_000) / 10_000;
        if (take <= 0) break;
        rows.push({ batch: h.batch_id, quantity: take });
        left = Math.round((left - take) * 10_000) / 10_000;
        got += take / w.quantity;
      }
    }
    return { depot, rows, got };
  });
  return picks.filter((p) => p.rows.length > 0).sort((a, b) => b.got - a.got)[0] ?? null;
}
