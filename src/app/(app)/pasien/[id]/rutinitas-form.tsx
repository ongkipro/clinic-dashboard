"use client";
// Ubah Rutinitas and "Masih dipakai?" (CF-7). The list starts from the present version; what was handed over or prescribed is added with one press and keeps
// the words of its label. A BC sees the medicine lines and cannot change them; the database refuses it too.
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_LABEL } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { EVERY, type PatientRoutine, type RoutineLine, type RoutineSource, STILL } from "../../../../modules/clinical/routine/words";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { PaperSheet } from "../../pelimpahan/forms";
import type { PaperState } from "../../pelimpahan/run";
import { routineAction, routineCheckAction } from "./rutinitas-actions";

type Row = { id: string; stock_item_id: string; name: string; medicine: boolean; morning: boolean; evening: boolean; use: string; every: string; from_on: string; stop_days: string; stopped: boolean };
const rowOf = (l: RoutineLine): Row => ({
  id: l.id, stock_item_id: l.stock_item_id ?? "", name: l.name, medicine: l.medicine, morning: l.morning, evening: l.evening, use: l.use, every: l.every,
  from_on: l.from_on ?? "", stop_days: l.stop_days ? String(l.stop_days) : "", stopped: !!l.stopped,
});

export function RoutineForm({ ctx, patient, r, from }: { ctx: RenderedContext; patient: string; r: Pick<PatientRoutine, "version" | "lines" | "sources" | "role">; from?: "exam" }) {
  const label = r.version ? "Ubah Rutinitas" : "Tulis Rutinitas";
  return (
    <PaperSheet ctx={ctx} action={routineAction} label={label} name={`${label} di Rumah`} save="Simpan Rutinitas" hidden={{ patient, seen: String(r.version), ...(from ? { from } : {}) }}
      note="Urutan daftar ini menjadi urutan pemakaian. Setiap simpan menjadi versi baru, versi lama tetap terbaca.">
      {(typed) => (
        <>
          <Editor r={r} />
          <Field label="Catatan perubahan (opsional)">{(c) => <input {...c} name="note" minLength={3} maxLength={300} defaultValue={typed("note")} placeholder="Contoh: Retinol dikurangi karena kulit kering" className={FIELD_INPUT} />}</Field>
        </>
      )}
    </PaperSheet>
  );
}

function Editor({ r }: { r: Pick<PatientRoutine, "lines" | "sources" | "role"> }) {
  const id = useId();
  const doctor = r.role === "doctor";
  const [rows, setRows] = useState<Row[]>(() => r.lines.map(rowOf));
  const set = (row: string, change: Partial<Row>) => setRows((all) => all.map((x) => (x.id === row ? { ...x, ...change } : x)));
  const blank = { id: "", stock_item_id: "", name: "", medicine: false, morning: true, evening: true, use: "", every: "daily", from_on: "", stop_days: "", stopped: false };
  const add = (x: Partial<Row>) => setRows((all) => [...all, { ...blank, ...x, id: crypto.randomUUID() }]);
  const move = (i: number, by: number) => setRows((all) => { const next = [...all]; [next[i], next[i + by]] = [next[i + by], next[i]]; return next; });
  const open = r.sources.filter((s: RoutineSource) => !rows.some((x) => x.stock_item_id === s.stock_item_id));
  return (
    <div className="@container grid min-w-0 gap-3">
      <input type="hidden" name="lines" value={JSON.stringify(rows.map((x) => ({ ...x, stopped: undefined })))} />
      {rows.length === 0 ? <p className="m-0 text-sm text-muted-foreground">{`Belum ada produk.${open.length ? "" : " Obat dari resep bisa ditambahkan di sini setelah resepnya ditandatangani, produk klinik setelah diserahkan."}`}</p> : (
        <ol aria-label="Produk rutinitas" className="m-0 grid min-w-0 list-none gap-3 p-0">
          {rows.map((x, i) => {
            const f = (k: string) => `${id}-${x.id}-${k}`;
            const locked = x.medicine && !doctor;
            return (
              <li key={x.id} className="grid min-w-0 gap-3 rounded-lg border border-border p-3">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">{`${i + 1}. ${x.name || "Produk milik pasien"}`} <span className="font-normal text-muted-foreground">{x.medicine ? "Obat" : x.stock_item_id ? "Produk klinik" : "Punya sendiri"}</span></span>
                  <span className="flex min-w-0 flex-wrap gap-1">
                    <Button type="button" variant="ghost" disabled={i === 0} aria-label={`Naikkan produk ${i + 1}`} onClick={() => move(i, -1)}>Naik</Button>
                    <Button type="button" variant="ghost" disabled={i === rows.length - 1} aria-label={`Turunkan produk ${i + 1}`} onClick={() => move(i, 1)}>Turun</Button>
                    {!locked && <Button type="button" variant="ghost" aria-label={`Hapus produk ${i + 1}`} onClick={() => setRows(rows.filter((y) => y.id !== x.id))}>Hapus</Button>}
                  </span>
                </div>
                {x.stopped && <p className="m-0 text-sm text-warning">Produk ini tidak boleh dipakai lagi. Hapus baris ini dan tulis penggantinya.</p>}
                {locked ? <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{`${x.use}. ${EVERY[x.every]}. Hanya dokter yang mengubah obat.`}</p> : (
                  <>
                    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 @min-[36rem]:grid-cols-2">
                      {!x.stock_item_id && <div className="grid min-w-0 content-start gap-1"><label htmlFor={f("n")} className={FIELD_LABEL}>Nama produk</label>
                        <input id={f("n")} required minLength={2} maxLength={120} value={x.name} onChange={(e) => set(x.id, { name: e.target.value })} placeholder="Contoh: Pelembap milik pasien" className={FIELD_INPUT} /></div>}
                      <div className="grid min-w-0 content-start gap-1"><label htmlFor={f("u")} className={FIELD_LABEL}>Cara pakai</label>
                        <input id={f("u")} required minLength={2} maxLength={200} value={x.use} onChange={(e) => set(x.id, { use: e.target.value })} placeholder="Contoh: Tipis di seluruh wajah" className={FIELD_INPUT} /></div>
                      <div className="grid min-w-0 content-start gap-1"><span id={f("w")} className={FIELD_LABEL}>Waktu</span>
                        <FormSegmented aria-labelledby={f("w")} value={x.morning && x.evening ? "both" : x.morning ? "morning" : "evening"} onValueChange={(v) => set(x.id, { morning: v !== "evening", evening: v !== "morning" })}
                          options={[{ value: "morning", label: "Pagi" }, { value: "evening", label: "Malam" }, { value: "both", label: "Keduanya" }]} /></div>
                      <div className="grid min-w-0 content-start gap-1"><label htmlFor={f("e")} className={FIELD_LABEL}>Seberapa sering</label>
                        <FormSelect id={f("e")} value={x.every} onValueChange={(every) => set(x.id, { every })}>{Object.entries(EVERY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</FormSelect></div>
                      <div className="grid min-w-0 content-start gap-1"><label htmlFor={f("d")} className={FIELD_LABEL}>Mulai tanggal (opsional)</label>
                        <FormDatePicker id={f("d")} value={x.from_on} onValueChange={(from_on) => set(x.id, { from_on })} /></div>
                      <div className="grid min-w-0 content-start gap-1"><label htmlFor={f("s")} className={FIELD_LABEL}>Berhenti sebelum tindakan, hari (opsional)</label>
                        <FormInput id={f("s")} lock="digits" maxLength={2} value={x.stop_days} onChange={(e) => set(x.id, { stop_days: e.target.value })} placeholder="Contoh: 5" /></div>
                    </div>
                    {doctor && !x.stock_item_id && <Button type="button" variant={x.medicine ? "outline" : "ghost"} aria-pressed={x.medicine} className="justify-self-start" onClick={() => set(x.id, { medicine: !x.medicine })}>{x.medicine ? "Ditandai obat" : "Tandai sebagai obat"}</Button>}
                  </>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {open.length > 0 && (
        <div role="group" aria-label="Dari resep dan yang sudah diserahkan" className="grid min-w-0 gap-1 rounded-lg border border-border bg-muted/40 p-3">
          <p className="m-0 text-sm font-semibold">Dari resep dan yang sudah diserahkan</p>
          <ul className="m-0 grid min-w-0 list-none p-0">
            {open.map((s) => (
              <li key={s.stock_item_id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-1 text-sm">
                <span className="min-w-0 grow basis-[12rem] [overflow-wrap:anywhere]">{s.name}{s.use && <span className="block text-muted-foreground">{s.use}</span>}</span>
                {s.medicine && !doctor ? <span className="text-muted-foreground">Ditambahkan dokter</span>
                  : <Button type="button" variant="outline" aria-label={`Tambahkan ${s.name}`} onClick={() => add({ stock_item_id: s.stock_item_id, name: s.name, medicine: s.medicine, use: s.use ?? "" })}>Tambahkan</Button>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Button type="button" variant="outline" className="justify-self-start" onClick={() => add({})}>Tambah Produk Milik Pasien</Button>
    </div>
  );
}

/** At the intake: one answer per product that may still be used. */
export function RoutineCheckForm({ ctx, visit, r }: { ctx: RenderedContext; visit: string; r: Pick<PatientRoutine, "version" | "lines"> }) {
  const [s, act] = useActionState<PaperState, FormData>(routineCheckAction, {});
  const id = useId();
  return (
    <form action={act} key={s.ok ? s.n : 0} aria-label="Masih dipakai?" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="version" value={r.version} />
      <ul aria-label="Produk di rumah" className="m-0 grid min-w-0 list-none gap-3 p-0">
        {r.lines.map((l) => (
          <li key={l.id} className="grid min-w-0 items-center gap-1 @min-[36rem]:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
            <span id={`${id}-${l.id}`} className="min-w-0 text-sm [overflow-wrap:anywhere]">{l.name}<span className="block text-muted-foreground">{l.use}</span></span>
            <FormSegmented name={`still_${l.id}`} allowEmpty aria-labelledby={`${id}-${l.id}`} options={Object.entries(STILL).map(([value, label]) => ({ value, label }))} />
          </li>
        ))}
      </ul>
      <FormNotice answer={s} />
      <SubmitButton variant="outline" className="justify-self-start">Simpan Jawaban</SubmitButton>
    </form>
  );
}
