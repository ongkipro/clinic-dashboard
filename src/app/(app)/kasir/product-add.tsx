"use client";
// Tambah Produk (MW-12): one more sunscreen on the bill of the visit. The search asks the server without leaving the bill, so what was typed stays.
import { Plus, Search } from "lucide-react";
import { useId, useState, useTransition } from "react";
import { Button } from "../../../components/ui/button";
import { FormInput } from "../../../components/ui/form-input";
import { FIELD_HINT, FIELD_LABEL } from "../../../components/ui/form-styles";
import type { CounterItem } from "../../../modules/cashier/kasir/kasir";
import { ProductPicture } from "../../../components/photo";
import { StockMark } from "../../../components/stock-mark";
import { rp } from "./labels";
import { findProductAction, type ProductHits } from "./product-add-action";

export function ProductAdd({ branch, onAdd }: { branch: string | null; /** what stands on the bill already answers with a sentence instead */ onAdd: (o: CounterItem) => string | null }) {
  const [q, setQ] = useState("");
  const [r, setR] = useState<ProductHits>({});
  const [said, setSaid] = useState("");
  const [pending, start] = useTransition();
  const id = useId();
  const take = (o: CounterItem) => { const no = onAdd(o); setSaid(no ?? `${o.name} ditambahkan.`); if (!no) { setQ(""); setR({}); } };
  const find = () => start(async () => {
    setSaid("");
    const a = await findProductAction(branch, q);
    setR(a);
    // a scanned barcode is one product: it goes onto the bill at once
    if (a.hits?.length === 1 && a.hits[0].barcode && a.hits[0].barcode === a.q?.toUpperCase()) take(a.hits[0]);
  });
  return (
    <div role="group" aria-labelledby={`${id}-l`} className="grid min-w-0 gap-2 border-t border-border pt-4">
      <label id={`${id}-l`} htmlFor={id} className={FIELD_LABEL}>Tambah produk</label>
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        <FormInput id={id} type="search" value={q} maxLength={80} placeholder="Nama, kode, atau barcode" onChange={(e) => setQ(e.target.value)} aria-describedby={`${id}-h`}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); find(); } }} className="min-w-0 flex-[1_1_9rem] min-[700px]:max-w-80" />
        <Button type="button" variant="outline" aria-disabled={pending} onClick={find}><Search aria-hidden="true" /> Cari</Button>
      </div>
      <p id={`${id}-h`} role="status" className={FIELD_HINT}>{r.error ?? (said || (r.hits?.length === 0 ? `Tidak ada produk untuk "${r.q}". Obat dengan resep ditagih dari resepnya.` : "Produk yang ikut dibeli pasien masuk tagihan yang sama."))}</p>
      {r.hits && r.hits.length > 0 && (
        <ul aria-label="Produk yang cocok" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
          {r.hits.map((o) => (
            <li key={o.item_id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
              <span className="flex min-w-0 flex-[1_1_12rem] items-center gap-3">
              <ProductPicture file={o.photo} />
              <span className="grid min-w-0 gap-0.5">
                <span className="text-sm font-medium [overflow-wrap:anywhere]">{o.name}</span>
                <span className={`${FIELD_HINT} tabular-nums`}>{o.price == null ? "Harga belum ada" : rp(o.price)}{o.ended ? " · izin edar berakhir, tanyakan apoteker dulu" : ""}</span>
                <StockMark stock={o.stock} />
              </span>
              </span>
              <Button type="button" variant="outline" size="sm" disabled={o.price == null} aria-label={`Tambah ${o.name}`} onClick={() => take(o)}><Plus aria-hidden="true" /> Tambah</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
