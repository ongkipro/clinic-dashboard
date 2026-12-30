"use client";
// Minta Produk Lagi (0654): what she had from the clinic before, how many, and where she picks it up. Nothing is paid here and no stock moves; the clinic
// answers on this page first. A medicine is never in the list: the database offers only cosmetics the counter may sell without a prescription.
import { Minus, Plus } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { Button } from "../../../../components/ui/button";
import { Textarea } from "../../../../components/ui/textarea";
import type { AgainBranch } from "../../../../modules/crm/patient-page/page";
import { area, useCommand } from "./forms";
import { rp } from "./labels";
import { button, label, Say } from "./otp-flow";

const fieldLoading = () => <div aria-busy="true" className="min-h-[var(--target)] rounded-[var(--radius-field)] border border-[var(--control-border)] bg-[var(--surface)]" />;
const FormDatePicker = dynamic(() => import("../../../../components/ui/form-date").then((m) => m.FormDatePicker), { loading: fieldLoading });
const FormSelect = dynamic(() => import("../../../../components/ui/form-select").then((m) => m.FormSelect), { loading: fieldLoading });

const MOST = 5;
const round = "size-[var(--target)] shrink-0 p-0";

export function ProductsAgain({ token, branches, today, last }: { token: string; branches: AgainBranch[]; today: string; last: string }) {
  const { busy, said, setSaid, run } = useCommand(token);
  const [at, setAt] = useState(branches[0].id);
  const [many, setMany] = useState<Record<string, number>>({});
  const here = branches.find((b) => b.id === at) ?? branches[0];
  const chosen = here.items.filter((i) => many[i.item_id]);
  const total = chosen.reduce((t, i) => t + i.price * many[i.item_id], 0);
  const set = (id: string, n: number) => { setSaid({}); setMany((m) => ({ ...m, [id]: Math.max(0, Math.min(MOST, n)) })); };
  return (
    <form method="post" className="grid gap-4" onSubmit={(e) => {
      e.preventDefault();
      if (chosen.length === 0) { setSaid({ error: "Pilih dulu produknya." }); return; }
      const f = new FormData(e.currentTarget), of = (k: string) => String(f.get(k) ?? "").trim() || undefined;
      run({ action: "products", branch: here.id, items: chosen.map((i) => ({ item: i.item_id, quantity: many[i.item_id] })), date: of("date"), note: of("note") }, "Permintaan terkirim. Klinik menjawab di halaman ini.");
    }}>
      {branches.length > 1 ? (
        <div className="grid gap-2">
          <label htmlFor="lagi-cabang" className={label}>Diambil di</label>
          <FormSelect id="lagi-cabang" value={here.id} onValueChange={(v) => { setSaid({}); setAt(v); }} options={branches.map((b) => ({ value: b.id, label: b.name }))} />
          {here.address && <p className="m-0 text-[0.94rem] text-[var(--label-2)]">{here.address}</p>}
        </div>
      ) : <p className="m-0">Diambil di <strong>{here.name}</strong>{here.address ? `, ${here.address}` : ""}.</p>}
      <ul className="m-0 grid list-none grid-cols-[minmax(0,1fr)] divide-y divide-[var(--separator)] p-0">
        {/* aria-disabled, not disabled: a button that goes out under the finger would lose the keyboard's place in the list; `set` keeps the limits */}
        {here.items.map((i) => {
          const n = many[i.item_id] ?? 0;
          return (
            <li key={i.item_id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
              <span className="min-w-0 grow basis-40"><span className="block font-semibold">{i.name}</span><span className="block tabular-nums text-[var(--label-2)]">{rp(i.price)}</span></span>
              <span role="group" aria-label={`Jumlah ${i.name}`} className="flex items-center gap-2">
                <Button type="button" variant="outline" className={round} aria-label={`Kurangi ${i.name}`} aria-disabled={n === 0} onClick={() => set(i.item_id, n - 1)}><Minus aria-hidden className="size-4" /></Button>
                <output aria-live="polite" className="min-w-8 text-center text-[1.125rem] font-semibold tabular-nums">{n}</output>
                <Button type="button" variant="outline" className={round} aria-label={`Tambah ${i.name}`} aria-disabled={n === MOST} onClick={() => set(i.item_id, n + 1)}><Plus aria-hidden className="size-4" /></Button>
              </span>
            </li>
          );
        })}
      </ul>
      {chosen.length > 0 && (
        <>
          <p className="m-0">Perkiraan <strong className="tabular-nums">{rp(total)}</strong>, dibayar saat mengambil. Harga mengikuti harga di klinik hari itu.</p>
          <div className="grid gap-2">
            <label htmlFor="lagi-tanggal" className={label}>Rencana mengambil (boleh kosong)</label>
            <FormDatePicker id="lagi-tanggal" name="date" min={today} max={last} />
          </div>
          <div className="grid gap-2">
            <label htmlFor="lagi-pesan" className={label}>Pesan untuk klinik (boleh kosong)</label>
            <Textarea id="lagi-pesan" name="note" minLength={3} maxLength={500} className={area} />
          </div>
        </>
      )}
      <p className="m-0 text-[0.94rem] text-[var(--label-2)]">Obat dan krim racikan tidak ada di daftar ini karena perlu dokter. Kulit sedang bereaksi terhadap produknya? Jangan dipakai dulu, <a href="#h-pesan" className="font-semibold text-tint-ink underline underline-offset-2">tulis ke klinik</a>.</p>
      <Say {...said} />
      <Button type="submit" variant="secondary" className={button} aria-disabled={busy}>{busy ? "Mengirim…" : "Kirim Permintaan"}</Button>
    </form>
  );
}
