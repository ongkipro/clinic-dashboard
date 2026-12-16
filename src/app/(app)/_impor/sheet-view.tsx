"use client";
// Spreadsheet import view shared by Katalog › Impor dari Spreadsheet and Stok › Impor Stok Awal (GAP-07; the T-128 Impor Data Awal
// model: template → dry run with per-row errors → one confirmed, keyed apply). The file is read in the browser into the text box
// (editable, or paste cells from a spreadsheet); the dry run checks it against the clinic's data without writing; editing it
// asks for a new dry run. Apply sends the same text again with its idempotency key: a known answer rotates the key, an unknown
// outcome keeps it so a resend replays instead of importing twice.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { FileInput } from "../../../components/ui/file-input";
import { Field } from "../../../components/ui/field";
import { FormSelect } from "../../../components/ui/form-select";
import { RefusalAlert } from "../../../components/ui/refusal-alert";
import { FIELD_HINT, FIELD_LABEL, FIELD_TEXTAREA, SECTION_H2, SURFACE_CARD } from "../../../components/ui/form-styles";
import type { RenderedContext } from "../../../modules/org/context/context";
import { ConfirmSubmit } from "../kasir/confirm";
import { SHEET_ISSUE_LABEL, type SheetApplyState, type SheetDryState } from "./sheet-types";

type Action<S> = (prev: S, f: FormData) => Promise<S>;
const rp = (v: number | string) => `Rp${BigInt(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
const dateId = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(iso));
const KIND: Record<string, string> = { service: "Layanan", product: "Produk", material: "Bahan (BHP)" };
const ACTION: Record<string, string> = { create: "Item baru", update: "Versi baru", unchanged: "Tetap" };

export function SheetImportView({ kind, ctx, template, templateName, columns, dryRun, apply, branches, syntheticOnly }: {
  kind: "catalog" | "stock";
  ctx: RenderedContext;
  template: string;
  templateName: string;
  columns: { name: string; text: string }[];
  dryRun: Action<SheetDryState>;
  apply: Action<SheetApplyState>;
  branches?: { id: string; name: string }[]; // stock, purchasing: the branch to receive into
  syntheticOnly: boolean; // non-production: only a file declared synthetic is imported (MIG-2)
}) {
  const [dry, dryAction, dryPending] = useActionState(dryRun, {});
  const [ap, apAction, apPending] = useActionState(apply, {});
  const [sheet, setSheet] = useState("");
  const [branch, setBranch] = useState(branches?.[0]?.id ?? "");
  const [synthetic, setSynthetic] = useState(false);
  const [checkedRun, setCheckedRun] = useState<number | undefined>(undefined);
  // One apply key per intent: a new one after a known answer (ap.n moves without keep) or any edit of the file or branch.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [seen, setSeen] = useState(ap.n ?? 0);
  if ((ap.n ?? 0) !== seen) {
    setSeen(ap.n ?? 0);
    if (!ap.keep) setKey(crypto.randomUUID());
    if (ap.ok) setCheckedRun(-1); // applied: a further import starts from a new dry run, never a second press of this one
  }
  const edited = () => { setCheckedRun(-1); setKey(crypto.randomUUID()); setSynthetic(false); };
  const clean = (dry.catalog || dry.stock) && checkedRun === dry.n;
  const plan = dry.catalog;
  const stock = dry.stock;
  const nothing = plan ? plan.counts.create + plan.counts.update + plan.counts.prices === 0 : false;
  const issues = ap.issues ?? dry.issues;
  const ask = plan
    ? `Terapkan impor: ${plan.counts.create} item baru, ${plan.counts.update} versi baru, ${plan.counts.prices} harga cabang? Versi lama tetap tersimpan.`
    : stock ? `Terima ${stock.rows.length} baris stok awal senilai ${rp(stock.valueIdr)}? Stok awal yang sudah diterima tidak bisa dibatalkan dari layar ini.` : "";

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      <section className={`${SURFACE_CARD} grid min-w-0 gap-4`}>
        <h2 className={SECTION_H2}>1. Siapkan berkas</h2>
        <p className="m-0 text-sm text-muted-foreground">
          Isi templat di spreadsheet, simpan sebagai CSV, lalu pilih berkasnya di sini. Baris judul kolom wajib ada; kolom boleh berurutan apa saja.
        </p>
        <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(template)}`} download={templateName}
          className="inline-flex min-h-[var(--target)] items-center justify-self-start font-semibold text-[var(--tint)]">
          Unduh Templat CSV
        </a>
        <dl className="m-0 grid min-w-0 gap-1 text-sm">
          {columns.map((c) => (
            <div key={c.name} className="grid min-w-0 grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-2 [overflow-wrap:anywhere]">
              <dt className="font-mono text-xs leading-5 text-foreground">{c.name}</dt>
              <dd className="m-0 text-muted-foreground">{c.text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className={`${SURFACE_CARD} grid min-w-0 gap-4`}>
        <h2 className={SECTION_H2}>2. Uji coba</h2>
        <form action={dryAction} onReset={(e) => e.preventDefault()} className="grid min-w-0 max-w-3xl grid-cols-[minmax(0,1fr)] gap-4">
          <ContextFields ctx={ctx} />
          <Field label="Pilih berkas CSV">
            {(c) => (
              <FileInput {...c} accept=".csv,text/csv,.txt"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setSheet(await file.text());
                  edited();
                }} />
            )}
          </Field>
          <label className={`grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5 ${FIELD_LABEL}`}>
            Isi berkas
            <textarea name="sheet" rows={8} required value={sheet}
              onChange={(e) => { setSheet(e.target.value); edited(); }}
              placeholder="Isi berkas muncul di sini; atau tempel sel dari spreadsheet, termasuk baris judul kolom"
              className={`${FIELD_TEXTAREA} font-mono text-xs`} />
          </label>
          {branches && branches.length > 0 && (
            <label className={`grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5 ${FIELD_LABEL}`}>
              Cabang
              <FormSelect name="branch" value={branch} onChange={(e) => { setBranch(e.target.value); edited(); }} wrapperClassName="max-w-sm">
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </FormSelect>
            </label>
          )}
          <Button type="submit" variant={clean ? "secondary" : "default"} className="justify-self-start" disabled={dryPending || apPending}
            onClick={() => setCheckedRun((dry.n ?? 0) + 1)}>
            {dryPending ? "Memeriksa..." : "Jalankan Uji Coba"}
          </Button>
        </form>

        {!clean && <RefusalAlert state={dry} className="m-0 rounded-lg border border-destructive/25 bg-danger-soft px-4 py-3 text-sm font-medium text-destructive" />}
        {issues && issues.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="h-10 border-b border-border bg-muted/45 text-xs font-semibold text-muted-foreground">
                  <th className="px-3 py-2 font-semibold">Baris</th>
                  <th className="px-3 py-2 font-semibold">Keterangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {issues.slice(0, 100).map((i, idx) => (
                  <tr key={`${i.rowNo}-${i.code}-${idx}`}>
                    <td className="px-3 py-2 tabular-nums">{i.rowNo > 0 ? i.rowNo : "Berkas"}</td>
                    <td className="px-3 py-2 text-foreground [overflow-wrap:anywhere]">{SHEET_ISSUE_LABEL[i.code] ?? i.code}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {clean && plan && (
          <div className="grid min-w-0 gap-3">
            <p className="m-0 text-sm font-medium text-foreground">
              {`Uji coba bersih: ${plan.counts.create} item baru, ${plan.counts.update} item mendapat versi baru, ${plan.counts.unchanged} item tetap, ${plan.counts.prices} harga cabang diubah.`}
            </p>
            <ul aria-label="Rencana impor katalog" className="m-0 grid min-w-0 list-none gap-1 p-0 text-sm">
              {plan.rows.filter((r) => r.action !== "unchanged" || r.prices.some((p) => p.action === "set" || p.scheduledFrom)).slice(0, 200).map((r) => (
                <li key={r.code} className="min-w-0 [overflow-wrap:anywhere]">
                  {`Baris ${r.rowNo} · ${r.code} · ${KIND[r.kind]} · ${ACTION[r.action]}: ${r.currentName && r.currentName !== r.name ? `${r.currentName} → ` : ""}${r.name} · ${r.currentPrice !== null && r.currentPrice !== r.normalPrice ? `${rp(r.currentPrice)} → ` : ""}${rp(r.normalPrice)}`}
                  {r.prices.filter((p) => p.action === "set").map((p) => ` · ${p.branchCode}: ${rp(p.currentPrice)} → ${rp(p.price)}`).join("")}
                  {r.prices.filter((p) => p.scheduledFrom).map((p) => ` · ${p.branchCode}: harga terjadwal lain tetap berlaku mulai ${dateId(p.scheduledFrom!)}`).join("")}
                </li>
              ))}
            </ul>
          </div>
        )}
        {clean && stock && (
          <div className="grid min-w-0 gap-3">
            <p className="m-0 text-sm font-medium text-foreground">
              {`Uji coba bersih: ${stock.rows.length} baris stok awal senilai ${rp(stock.valueIdr)}${stock.newItems ? `; ${stock.newItems} item baru ditambahkan ke Master Item` : ""}.`}
            </p>
            <ul aria-label="Rencana stok awal" className="m-0 grid min-w-0 list-none gap-1 p-0 text-sm">
              {stock.rows.slice(0, 200).map((r) => (
                <li key={r.rowNo} className="min-w-0 tabular-nums [overflow-wrap:anywhere]">
                  {`Baris ${r.rowNo} · ${r.code} · ${r.name}${r.newItem ? " (item baru)" : ""} · batch ${r.batchNo} · ED ${r.expiry} · ${r.quantity} ${r.itemUnit} × ${rp(r.unitCost)}`}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {clean && (
        <section className={`${SURFACE_CARD} grid min-w-0 gap-4`}>
          <h2 className={SECTION_H2}>3. Terapkan</h2>
          {nothing ? (
            <p className="m-0 text-sm text-muted-foreground">Tidak ada perubahan: semua item dan harga di berkas sudah sama dengan katalog.</p>
          ) : (
            // onReset stops React's reset after the action (HYG-AUDIT-96, as the dry run form): Impor Stok Awal's refusal keeps
            // this form mounted, and the reset would clear the synthetic declaration on screen while its state stays set.
            <form key={`${ap.n ?? 0}`} action={apAction} onReset={(e) => e.preventDefault()} className="grid min-w-0 gap-4">
              <ContextFields ctx={ctx} />
              <input type="hidden" name="key" value={key} />
              <input type="hidden" name="sheet" value={sheet} />
              {/* Review m6: what this dry run showed; the server refuses the apply when its own plan differs. */}
              <input type="hidden" name="expect" value={JSON.stringify(plan ? plan.counts : stock ? { rows: stock.rows.length, newItems: stock.newItems, valueIdr: stock.valueIdr } : {})} />
              {branches && <input type="hidden" name="branch" value={branch} />}
              {syntheticOnly && (
                <label className="flex min-h-[var(--target)] items-start gap-3 text-sm text-foreground">
                  <input type="checkbox" name="synthetic" className="mt-0.5 size-5" checked={synthetic} onChange={(e) => setSynthetic(e.target.checked)} />
                  <span>Berkas ini data contoh (sintetis). Lingkungan ini hanya menerima data sintetis.</span>
                </label>
              )}
              <p className={FIELD_HINT}>
                {kind === "catalog"
                  ? "Semua baris diterapkan sekaligus, atau tidak sama sekali. Tidak ada item yang dihapus; perubahan membuat versi baru."
                  : "Semua baris diterima sekaligus sebagai stok awal (nilai masuk ke ekuitas saldo awal), atau tidak sama sekali."}
              </p>
              <ConfirmSubmit label={kind === "catalog" ? "Terapkan Impor" : "Terima Stok Awal"} variant="default" pending={apPending} ask={ask} />
            </form>
          )}
        </section>
      )}

      {/* HYG-AUDIT-96: an apply refusal before the database call keeps n, so an identical one is announced again per answer. */}
      <RefusalAlert state={ap} className="m-0 rounded-lg border border-destructive/25 bg-danger-soft px-4 py-3 text-sm font-medium text-destructive" />
      {!ap.error && ap.ok && (
        <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-4 py-3 text-sm font-medium text-success">{ap.ok}</p>
      )}
    </div>
  );
}
