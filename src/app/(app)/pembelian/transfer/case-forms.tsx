"use client";
// The forms of a transfer with a difference (0247): Terima Transfer per batch, the decision about what is missing or damaged, damaged goods
// proven good or destroyed at the receiver, the owner moving a loss, and the written request for medicine. Each keeps what was typed after a refusal.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormColumns, FormSection } from "../../../../components/templates/form-page";
import { Disclosure } from "../../../../components/ui/disclosure";
import { Field } from "../../../../components/ui/field";
import { FileInput } from "../../../../components/ui/file-input";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { Key } from "../../../../components/ui/form-key";
import { formatQtyId, parseQtyId } from "../../../../modules/import/sheet";
import type { RenderedContext } from "../../../../modules/org/context/context";
import {
  type BuyFormState, transferActAction, transferDecideAction, transferDisposeAction, transferLossMoveAction, transferReceiveAction, transferReleaseAction, transferRequestAction,
} from "../actions";
import { ConfirmSubmit } from "../../kasir/confirm";
import { FORM, FormEnd, GRID, ONE, stay } from "../form-parts";
import { FILE_HELP, FILES, RequestFields } from "./request-fields";

const inner = "mt-1 grid min-w-0 gap-4 pb-2";
const quiet = "m-0 max-w-[70ch] text-sm text-muted-foreground [overflow-wrap:anywhere]";
type Opt = { id: string; name: string };
export type ReceiveTransferLine = { id: string; name: string; unit: string; batch_no: string; expiry: string; quantity: number };

export function ReceiveTransferForm({ ctx, transfer, from, lines, depots, cold }: { ctx: RenderedContext; transfer: string; from: string; lines: ReceiveTransferLine[]; depots: Opt[]; cold: boolean }) {
  const [s, act] = useActionState<BuyFormState, FormData>(transferReceiveAction, {});
  const back = `/pembelian/transfer/${transfer}`;
  const [depot, setDepot] = useState(depots[0]?.id ?? "");
  const [got, setGot] = useState(() => lines.map(() => ({ good: "", damaged: "" })));
  const set = (i: number, x: Partial<{ good: string; damaged: string }>) => setGot((all) => all.map((r, at) => (at === i ? { ...r, ...x } : r)));
  // Empty on purpose: whoever opens the box counts, and does not confirm the number that was sent.
  // null: not a number yet, so nothing is said about the rest
  const rest = lines.map((l, i) => {
    const [good, damaged] = [parseQtyId(got[i].good), parseQtyId(got[i].damaged || "0")];
    return good === null || damaged === null ? null : Math.round((l.quantity - Number(good) - Number(damaged)) * 10_000) / 10_000;
  });
  const short = lines.some((l, i) => { const good = parseQtyId(got[i].good); return good !== null && Number(good) < l.quantity; });
  const err = s.fields ?? {};
  return (
    <form action={act} onReset={stay} aria-label="Terima transfer" className={FORM}>
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="transfer" value={transfer} />
      <FormColumns side={<>
      {short && (
        <FormSection title="Yang kurang atau rusak" stacked description="Manajer cabang pengirim memutuskan selisih ini dalam 3 hari kerja.">
          <Field label="Apa yang terjadi" error={err.reason}>{(c) => <textarea {...c} name="reason" required minLength={3} maxLength={500} rows={2} placeholder="Contoh: kardus penyok, dua botol pecah" className={FIELD_TEXTAREA} />}</Field>
          <Field label="Foto paket" error={err.file} help={FILE_HELP}>{(c) => <FileInput {...c} name="file" accept={FILES} required />}</Field>
        </FormSection>
      )}
      <FormSection title="Pemeriksaan" stacked>
        {depots.length > 1 ? (
          <Field label="Simpan di depot" className="min-[700px]:max-w-80">{(c) => <FormSelect {...c} name="depot" value={depot} onChange={(e) => setDepot(e.target.value)}>{depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</FormSelect>}</Field>
        ) : <input type="hidden" name="depot" value={depot} />}
        {cold && <Field label="Suhu saat datang (°C)" error={err.temperature} className="min-[700px]:max-w-80" help="Ada barang yang disimpan dingin.">{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="temperature" required placeholder="Contoh: 4,5" />}</Field>}
        <label className="flex min-h-[var(--target)] min-w-0 items-start gap-3 text-sm">
          <input type="checkbox" name="checked" className="mt-0.5 size-5 shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">Nama barang, nomor batch, tanggal kedaluwarsa, dan jumlahnya sudah dicocokkan dengan kemasannya.</span>
        </label>
        {err.checked && <p className="m-0 text-sm text-destructive">{err.checked}</p>}
      </FormSection>
      </>}>
      <FormSection title="Barang yang datang" stacked description={`Hitung isi paket dari ${from}, lalu tulis jumlah yang benar-benar datang.`}>
        {lines.map((l, i) => {
          const left = rest[i];
          return (
            <fieldset key={l.id} className="m-0 grid min-w-0 gap-4 border-0 border-t border-border p-0 pt-4 first-of-type:border-t-0 first-of-type:pt-0">
              <legend className="float-left w-full text-sm font-medium [overflow-wrap:anywhere]">{`${l.name}, dikirim ${formatQtyId(l.quantity)} ${l.unit}`}
                <span className="block text-xs font-normal text-muted-foreground">{`Batch ${l.batch_no}, kedaluwarsa ${l.expiry}`}</span></legend>
              <input type="hidden" name={`line:${i}`} value={l.id} />
              <div className={GRID}>
                <Field label="Datang baik" error={err[`good:${i}`]} help={`Dalam ${l.unit}. Hanya ini yang masuk stok.`}>{(c) => <FormInput {...c} lock="none" inputMode="decimal" name={`good:${i}`} required value={got[i].good} onChange={(e) => set(i, { good: e.target.value })} />}</Field>
                <Field label="Datang rusak" optional error={err[`damaged:${i}`]} help="Simpan terpisah. Jangan dipakai atau dibuang dulu.">{(c) => <FormInput {...c} lock="none" inputMode="decimal" name={`damaged:${i}`} value={got[i].damaged} onChange={(e) => set(i, { damaged: e.target.value })} placeholder="0" />}</Field>
              </div>
              {left !== null && left > 0 && <p role="status" className="m-0 text-sm text-warning">{`${formatQtyId(left)} ${l.unit} tidak datang.`}</p>}
              {left !== null && left < 0 && <p role="status" className="m-0 text-sm text-destructive">{`Lebih ${formatQtyId(-left)} ${l.unit} dari yang dikirim. Hitung lagi, atau minta cabang pengirim memperbaikinya.`}</p>}
            </fieldset>
          );
        })}
      </FormSection>
      </FormColumns>
      <FormEnd answer={s} back={back}><SubmitButton>Simpan Penerimaan</SubmitButton></FormEnd>
    </form>
  );
}

/** What the open part of a difference turned out to be. Damaged goods are only a loss here: whether they are good is the receiver's pharmacist's. */
export function DecideForm({ ctx, difference, kind, open, unit, from, to, alone = false }: { ctx: RenderedContext; difference: string; kind: "damaged" | "missing"; open: number; unit: string; from: string; to: string; alone?: boolean }) { // alone: the owner sent or received it and nobody else can decide (N3)
  const [s, act] = useActionState<BuyFormState, FormData>(transferDecideAction, {});
  const err = s.fields ?? {};
  const all = formatQtyId(open);
  return (
    <form action={act} onReset={stay} aria-label="Putuskan selisih" className={inner}>
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="difference" value={difference} />
      <p className={quiet}>{kind === "damaged" ? `${all} ${unit} datang rusak di ${to}. Bila memang rusak, nilainya menjadi kerugian ${from}.` : `${all} ${unit} belum jelas. Tulis yang sudah ditemukan dan yang memang hilang; yang belum jelas biarkan kosong.`} Barang bernilai tinggi, toksin, vial, dan kerugian besar masih menunggu persetujuan orang kedua.</p>
      {alone && <p className={quiet}>Anda ikut mengirim atau menerima transfer ini, dan tidak ada Owner atau Manajer lain yang bisa memutuskan. Keputusan Anda tampil di Aktivitas Mencurigakan.</p>}
      <div className={GRID}>
        {kind === "missing" && <>
          <Field label={`Ditemukan di ${from}`} optional error={err.found_from}>{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="found_from" placeholder="0" />}</Field>
          <Field label={`Ditemukan di ${to}`} optional error={err.found_to}>{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="found_to" placeholder="0" />}</Field>
        </>}
        <Field label={kind === "damaged" ? "Rusak, tidak dapat dipakai" : "Hilang"} optional={kind === "missing"} error={err.lost} help={`Dalam ${unit}. Menjadi kerugian ${from}.`}>{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="lost" required={kind === "damaged"} placeholder={`Paling banyak ${all}`} />}</Field>
      </div>
      <Field label="Alasan" error={err.reason} className={ONE}>{(c) => <textarea {...c} name="reason" required minLength={alone ? 10 : 3} maxLength={500} rows={2} placeholder="Contoh: sudah dicek ke kurir dan gudang" className={FIELD_TEXTAREA} />}</Field>
      <FormNotice answer={s} />
      <SubmitButton className="justify-self-start">Simpan Keputusan</SubmitButton>
    </form>
  );
}
/** The loss still waits for a second person: who asked may take it back and decide again. */
export function WithdrawLoss({ ctx, transfer, approval, what }: { ctx: RenderedContext; transfer: string; approval: string; what: string }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(transferActAction, {});
  return (
    <form action={act} onReset={stay} aria-label="Tarik pengajuan" className="grid min-w-0 justify-items-start gap-2">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="transfer" value={transfer} /><input type="hidden" name="approval" value={approval} />
      <FormNotice answer={s} />
      <ConfirmSubmit label="Tarik Pengajuan" variant="ghost" name="action" value="withdraw" pending={pending} ask={`Tarik pengajuan ini (${what})? Selisihnya terbuka lagi dan dapat diputuskan ulang.`} />
    </form>
  );
}
export function ReleaseDamagedForm({ ctx, difference, open, unit }: { ctx: RenderedContext; difference: string; open: number; unit: string }) {
  const [s, act] = useActionState<BuyFormState, FormData>(transferReleaseAction, {});
  const err = s.fields ?? {};
  return (
    <Disclosure summary="Ternyata masih baik">
      <form action={act} onReset={stay} aria-label="Masukkan barang yang ternyata baik" className={inner}>
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="difference" value={difference} />
        <p className={quiet}>Dipakai setelah Anda memeriksa barangnya. Jumlah ini masuk stok cabang ini.</p>
        <div className={GRID}>
          <Field label="Jumlah yang baik" error={err.qty} help={`Paling banyak ${formatQtyId(open)} ${unit}.`}>{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="qty" required />}</Field>
          <Field label="Catatan suhu atau jawaban pabrik" error={err.file} help={FILE_HELP}>{(c) => <FileInput {...c} name="file" accept={FILES} />}</Field>
        </div>
        <Field label="Alasan" error={err.reason} className={ONE}>{(c) => <input {...c} name="reason" required minLength={3} maxLength={500} placeholder="Contoh: hanya kardus luarnya yang penyok" className={FIELD_INPUT} />}</Field>
        <FormNotice answer={s} />
        <SubmitButton className="justify-self-start">Masukkan ke Stok</SubmitButton>
      </form>
    </Disclosure>
  );
}
export function DisposeDamagedForm({ ctx, decision, amount, witnesses }: { ctx: RenderedContext; decision: string; amount: string; witnesses: Opt[] }) {
  const [s, act] = useActionState<BuyFormState, FormData>(transferDisposeAction, {});
  const [who, setWho] = useState("");
  const err = s.fields ?? {};
  if (witnesses.length === 0) return <p className={quiet}>{`${amount} perlu dimusnahkan, tetapi belum ada staf lain di cabang ini yang bisa menjadi saksi.`}</p>;
  return (
    <Disclosure summary={`Catat pemusnahan ${amount}`}>
      <form action={act} onReset={stay} aria-label="Catat pemusnahan barang rusak" className={inner}>
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="decision" value={decision} />
        <p className={quiet}>Dicatat setelah barangnya dimusnahkan bersama saksi. Stok tidak berubah, karena barang rusak ini belum pernah masuk stok cabang ini.</p>
        <div className={GRID}>
          <Field label="Saksi" error={err.witness}>{(c) => (
            <FormSelect {...c} name="witness" required value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="" disabled>Pilih saksi</option>
              {witnesses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </FormSelect>
          )}</Field>
          <Field label="Pengelola limbah" optional>{(c) => <input {...c} name="handler" maxLength={120} placeholder="Bila diserahkan ke pihak luar" className={FIELD_INPUT} />}</Field>
          <Field label="Nomor berita acara serah terima" optional>{(c) => <input {...c} name="handover" maxLength={60} placeholder="Contoh: BA-2026-014" className={FIELD_INPUT} />}</Field>
        </div>
        <label className="flex min-h-[var(--target)] min-w-0 items-start gap-3 text-sm">
          <input type="checkbox" name="packaging" className="mt-0.5 size-5 shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">Kemasan dan labelnya juga sudah dirusak, sehingga tidak dapat dipakai lagi.</span>
        </label>
        <FormNotice answer={s} />
        <SubmitButton className="justify-self-start">Catat Pemusnahan</SubmitButton>
      </form>
    </Disclosure>
  );
}
export function MoveLossForm({ ctx, decision, bearer, to }: { ctx: RenderedContext; decision: string; bearer: "from" | "to"; to: string }) {
  const [s, act] = useActionState<BuyFormState, FormData>(transferLossMoveAction, {});
  return (
    <Disclosure summary={`Pindahkan beban ke ${to}`}>
      <form action={act} onReset={stay} aria-label={`Pindahkan beban kerugian ke ${to}`} className={inner}>
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="decision" value={decision} /><input type="hidden" name="bearer" value={bearer} />
        <p className={quiet}>{`Dipakai bila kerugiannya terbukti karena kesalahan ${to}. Catatan yang lama tetap tersimpan.`}</p>
        <Field label="Alasan" error={s.fields?.reason} className={ONE}>{(c) => <input {...c} name="reason" required minLength={3} maxLength={500} placeholder="Contoh: paket lengkap saat diterima, lalu salah simpan" className={FIELD_INPUT} />}</Field>
        <FormNotice answer={s} />
        <SubmitButton className="justify-self-start">Pindahkan Beban</SubmitButton>
      </form>
    </Disclosure>
  );
}

export function RequestForm({ ctx, transfer, today, again }: { ctx: RenderedContext; transfer: string; today: string; again: boolean }) {
  const [s, act] = useActionState<BuyFormState, FormData>(transferRequestAction, {});
  return (
    <Disclosure summary={again ? "Perbaiki permintaan tertulis" : "Catat permintaan tertulis"}>
      <form action={act} onReset={stay} aria-label="Catat permintaan tertulis" className={inner}>
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="transfer" value={transfer} />
        <div className={GRID}><RequestFields err={s.fields ?? {}} today={today} /></div>
        <FormNotice answer={s} />
        <SubmitButton className="justify-self-start">Simpan Permintaan</SubmitButton>
      </form>
    </Disclosure>
  );
}
