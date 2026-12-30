"use client";
// Goods that are not there while they are being sold (GF-1): one question, two answers, "dibayar sekarang, diambil nanti" or "kabari saat ada". It stands inside the form of
// the bill (IssueForm). WaitList: what patients of this branch wait for; what has come in stands first, with the number and the words to send.
import { useActionState, useEffect } from "react";
import { ContextFields } from "../../../components/context-fields";
import { WorkRow } from "../../../components/templates/rows";
import { RowList } from "../../../components/templates/templates";
import { Button } from "../../../components/ui/button";
import { CopyText } from "../../../components/ui/copy-text";
import { FormNotice } from "../../../components/ui/form-notice";
import { Notice } from "../../../components/ui/notice";
import { Key } from "../../../components/ui/form-key";
import { StatusBadge } from "../../../components/ui/status-badge";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { StockWait } from "../../../modules/inventory/free";
import type { RenderedContext } from "../../../modules/org/context/context";
import { closeWaitAction, type KasirFormState, type ShortLine, waitAction } from "./actions";
import { number, shortLine } from "./short-line";


export function ShortStock({ short, patient, onDrop }: { short: ShortLine[]; patient: string | null; onDrop: (items: string[]) => void }) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(waitAction, {});
  useEffect(() => { if (s.ok) onDrop(short.map((x) => x.itemId)); }, [s]); // eslint-disable-line react-hooks/exhaustive-deps -- once per answer
  if (s.ok) return <FormNotice answer={s} />;
  const note = short[0]?.note;
  return (
    <Notice tone="todo" role="alert">
      <div className="grid min-w-0 gap-3 font-normal text-foreground">
        <div className="grid min-w-0 gap-1 text-sm">
          <p className="m-0 font-medium">Stok tidak cukup</p>
          <ul className="m-0 grid min-w-0 list-none gap-0.5 p-0">{short.map((x) => <li key={x.itemId} className="[overflow-wrap:anywhere]">{shortLine(x)}</li>)}</ul>
          <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{!note ? "Pasien bisa membayar sekarang dan mengambilnya nanti." : patient ? "Pasien dikabari begitu barangnya datang, sudah dibayar atau belum." : "Pilih pasiennya dulu supaya bisa dikabari saat barangnya datang."}</p>
        </div>
        <FormNotice answer={s} />
        {short.map((x) => <input key={x.itemId} type="hidden" name="wait" value={`${x.itemId}:${x.asked}`} />)}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SubmitButton name="later" value="1" variant="outline" pendingLabel="Memproses…">Bayar Sekarang, Ambil Nanti</SubmitButton>
          {note && patient && <Button type="submit" formAction={act} variant="outline" aria-disabled={pending}>Kabari Saat Ada</Button>}
        </div>
      </div>
    </Notice>
  );
}

function CloseWait({ ctx, w }: { ctx: RenderedContext; w: StockWait }) {
  const [s, act] = useActionState<KasirFormState, FormData>(closeWaitAction, {});
  const here = w.state === "arrived";
  return (
    <div className="flex min-w-0 flex-wrap items-start justify-end gap-2">
      {here && <CopyText size="sm" label="Salin Pesan" name={`pesan untuk ${w.patient}`} text={`Halo Kak ${w.patient.split(" ")[0]}, ini ${w.clinic}. Barang yang Kakak ${w.paid ? "beli" : "tanyakan"} sudah ada. ${w.paid ? "Silakan diambil saat Kakak sempat." : "Kami simpan untuk Kakak hari ini. Mau diambil kapan?"}`} />}
      <form action={act} key={`w${s.n ?? 0}`} aria-label={`Barang ditunggu ${w.patient}`} className="grid min-w-0 gap-2">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="wait" value={w.id} />
        <FormNotice answer={s} />
        <span className="flex min-w-0 flex-wrap justify-end gap-2">
          {here && <SubmitButton name="outcome" value="told" size="sm" variant="secondary" pendingLabel="Menyimpan…" aria-label={`Sudah Dikabari: ${w.patient}`}>Sudah Dikabari</SubmitButton>}
          <SubmitButton name="outcome" value="dropped" size="sm" variant="ghost" pendingLabel="Menyimpan…" aria-label={`Tidak Jadi: ${w.patient}, ${w.item}`}>Tidak Jadi</SubmitButton>
        </span>
      </form>
    </div>
  );
}
export function WaitList({ ctx, rows }: { ctx: RenderedContext; rows: StockWait[] }) {
  return (
    <RowList label="Barang yang ditunggu pasien">
      {rows.map((w) => <WorkRow key={w.id} person name={w.patient} badge={w.state === "arrived" ? <StatusBadge tone="success">Sudah ada</StatusBadge> : <StatusBadge tone="neutral">Menunggu barang</StatusBadge>}
        detail={[`${w.item}, ${number(w.quantity)} ${w.unit}`, w.paid && "sudah dibayar", w.state === "arrived" && (w.phone ?? "nomor belum tercatat"), w.mrn].filter(Boolean).join(" · ")} next={<CloseWait ctx={ctx} w={w} />} />)}
    </RowList>
  );
}
