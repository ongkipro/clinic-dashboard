"use client";
// Kas Kecil forms (P13), each a short sheet: Isi Kas Kecil, Setor ke Bank, Uang Laci, Hitung Kas, Batalkan. The branch starts empty unless there is one, or
// the page is filtered to one. The balance is no secret here: every role that counts petty cash reads it on the page.
import { ArrowDownToLine, Coins, Landmark, Undo2, WalletCards } from "lucide-react";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FileInput } from "../../../../components/ui/file-input";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormCombobox, FormSelect } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { MoveKind } from "../../../../modules/accounting/cash/cash";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { countAction, type KasState, moveAction, reverseAction } from "./actions";
import { FILL, OUT, rp } from "./labels";
import { typedAmount } from "../../../../lib/form";

export type Branch = { id: string; name: string; book: number | null; transit: number; pending: boolean; drawers: { id: string; name: string; open: boolean }[] };
type Common = { ctx: RenderedContext; branches: Branch[]; fixed: boolean; branch: string; today: string };
const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 min-[700px]:grid-cols-2";

/** The chosen branch: the only one, the one the page is filtered to, or none yet. */
function useBranch(c: Common, typed: string | undefined) {
  const [id, set] = useState(typed ?? (c.fixed || c.branches.length === 1 ? c.branches[0]?.id ?? "" : c.branch));
  return { id, set, b: c.branches.find((x) => x.id === id) };
}
function BranchField({ c, id, set, error }: { c: Common; id: string; set: (v: string) => void; error?: string }) {
  if (c.fixed) return <input type="hidden" name="branch" value={id} />;
  return (
    <Field label="Cabang" error={error}>{(f) => (
      <FormSelect {...f} name="branch" value={id} onChange={(e) => set(e.target.value)} required>
        <option value="">Pilih cabang</option>
        {c.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </FormSelect>
    )}</Field>
  );
}

function MoveSheet({ c, label, note, icon, prominent, kinds, save, toBank }: { c: Common; label: string; note: string; icon: React.ReactNode; prominent?: boolean; kinds: [MoveKind, string][]; save: string; toBank?: boolean }) {
  const [s, act] = useActionState<KasState, FormData>(moveAction, {});
  const v = s.values ?? {};
  const err = s.fields ?? {};
  const { id, set, b } = useBranch(c, v.branch);
  const [kind, setKind] = useState(v.kind ?? kinds[0][0]);
  const transit = kind === "deposit" || kind === "fill_transit";
  const help = !b ? undefined : transit ? `Menunggu disetor di ${b.name}: ${rp(b.transit)}.` : b.book === null ? undefined : `Saldo kas kecil ${b.name}: ${rp(b.book)}.`;
  return (
    <FormSheet label={label} note={note} icon={icon} prominent={prominent} answer={s}>{(key) => (
      <form action={act} key={`m${s.n ?? 0}`} aria-label={label} className="grid min-w-0 gap-3">
        <ContextFields ctx={c.ctx} />{key}
        <div className={grid2}>
          <BranchField c={c} id={id} set={set} error={err.branch} />
          {kinds.length > 1 ? (
            <Field label={toBank ? "Uang yang disetor" : "Sumber uang"}>{(f) => (
              <FormSelect {...f} name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
                {kinds.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </FormSelect>
            )}</Field>
          ) : <input type="hidden" name="kind" value={kind} />}
          {kind === "drawer" && (
            <Field label="Laci siapa" help={b ? "Masuk ke shift orang ini yang sedang terbuka, atau ke shift berikutnya." : "Pilih cabang dulu."} error={err.drawer_of}>{(f) => (
              <FormCombobox {...f} key={id} name="drawer_of" defaultValue={v.drawer_of ?? ""} required searchPlaceholder="Cari nama staf…">
                <option value="">Pilih pemegang laci</option>
                {(b?.drawers ?? []).map((d) => <option key={d.id} value={d.id}>{d.open ? `${d.name}, laci terbuka` : d.name}</option>)}
              </FormCombobox>
            )}</Field>
          )}
          <Field label="Jumlah (Rp)" help={help} error={err.amount}>{(f) => <FormInput {...f} lock="rupiah" preview="rupiah" name="amount" defaultValue={v.amount ?? ""} placeholder="Contoh: 500.000" required />}</Field>
          <Field label="Tanggal" error={err.date}>{(f) => <FormDatePicker {...f} name="date" defaultValue={v.date ?? c.today} max={c.today} required />}</Field>
          {(toBank || kind === "fill") && (
            <Field label={toBank ? "Nomor bukti setoran" : "Nomor bukti bank"} optional={!toBank} error={err.reference}>{(f) => <input {...f} name="reference" maxLength={80} defaultValue={v.reference ?? ""} required={toBank} placeholder="Contoh: SLIP-20261224" className={FIELD_INPUT} />}</Field>
          )}
          <Field label="Catatan" optional error={err.note}>{(f) => <input {...f} name="note" maxLength={300} defaultValue={v.note ?? ""} placeholder="Contoh: diambil Rina" className={FIELD_INPUT} />}</Field>
        </div>
        {toBank && <Field label="Slip bank (wajib)" help="Foto atau PDF, maksimal 5 MB. Setelah ditolak, pilih lagi berkasnya." error={err.receipt}>{(f) => <FileInput {...f} name="receipt" accept="image/jpeg,image/png,application/pdf" required />}</Field>}
        <FormNotice answer={s} />
        <SheetButtons save={save} />
      </form>
    )}</FormSheet>
  );
}
export const FillSheet = (c: Common) => <MoveSheet c={c} label="Isi Kas Kecil" note="Uang yang benar-benar masuk ke kotak kas kecil cabang." icon={<ArrowDownToLine aria-hidden="true" />} prominent kinds={Object.entries(FILL) as [MoveKind, string][]} save="Simpan Pengisian" />;
export const DepositSheet = (c: Common) => <MoveSheet c={c} label="Setor ke Bank" note="Catat setelah uangnya masuk rekening, dengan slip dari bank." icon={<Landmark aria-hidden="true" />} toBank kinds={Object.entries(OUT) as [MoveKind, string][]} save="Simpan Setoran" />;
export const DrawerSheet = (c: Common) => <MoveSheet c={c} label="Uang untuk Laci" note="Uang kembalian yang dipindahkan dari kas kecil ke laci satu kasir. Menukar pecahan dengan jumlah yang sama tidak perlu dicatat." icon={<Coins aria-hidden="true" />} kinds={[["drawer", "Laci kasir"]]} save="Simpan Pemindahan" />;

export function CountSheet(c: Common) {
  const [s, act] = useActionState<KasState, FormData>(countAction, {});
  const v = s.values ?? {};
  const err = s.fields ?? {};
  const { id, set, b } = useBranch(c, v.branch);
  const [counted, setCounted] = useState(v.counted ?? "");
  const [seen, setSeen] = useState(s);
  if (seen !== s) {
    setSeen(s);
    if (s.ok) setCounted("");
  }
  const start = !!b && b.book === null;
  const diff = b && b.book !== null && counted !== "" ? typedAmount(counted) - b.book : null;
  return (
    <FormSheet label="Hitung Kas Kecil" note="Hitung semua uang di kotak kas kecil. Hitungan pertama sebuah cabang menjadi saldo awalnya." icon={<WalletCards aria-hidden="true" />} answer={s}>{(key) => (
      <form action={act} key={`c${s.n ?? 0}`} aria-label="Hitung kas kecil" className="grid min-w-0 gap-3">
        <ContextFields ctx={c.ctx} />{key}
        {start && <input type="hidden" name="start" value="1" />}
        <div className={grid2}>
          <BranchField c={c} id={id} set={set} error={err.branch} />
          <Field label={start ? "Saldo awal (Rp)" : "Uang yang dihitung (Rp)"} error={err.counted} help={start ? "Belum ada saldo untuk cabang ini. Pencatatan dimulai dari hitungan ini." : undefined}>
            {(f) => <FormInput {...f} lock="rupiah" preview="rupiah" name="counted" value={counted} onChange={(e) => setCounted(e.target.value)} placeholder="Masukkan total uang" required className="tabular-nums" />}
          </Field>
        </div>
        {b?.pending && <p role="status" className="m-0 text-sm font-medium">Hitungan sebelumnya masih menunggu persetujuan.</p>}
        {diff !== null && <p aria-live="polite" className="m-0 text-sm font-semibold tabular-nums">{diff === 0 ? "Cocok dengan saldo." : `Saldo ${rp(b!.book!)}, uang ${diff < 0 ? "kurang" : "lebih"} ${rp(Math.abs(diff))}.`}</p>}
        {diff !== null && diff !== 0 && (
          <Field label="Alasan selisih" help="Diputuskan orang lain: manajer sampai batas selisih kas, di atasnya Owner." error={err.reason}>
            {(f) => <textarea {...f} name="reason" rows={2} maxLength={500} defaultValue={v.reason ?? ""} required placeholder="Tulis alasan selisih" className={`${FIELD_INPUT} py-2`} />}
          </Field>
        )}
        <FormNotice answer={s} />
        <SheetButtons save={start ? "Simpan Saldo Awal" : "Simpan Hitungan"} />
      </form>
    )}</FormSheet>
  );
}

export function ReverseSheet({ ctx, move, what }: { ctx: RenderedContext; move: string; what: string }) {
  const [s, act] = useActionState<KasState, FormData>(reverseAction, {});
  return (
    <FormSheet menu={`Aksi untuk ${what}`} label="Batalkan catatan" button="Batalkan" buttonLabel={`Batalkan ${what}`} icon={<Undo2 aria-hidden="true" />} note={`${what}. Catatan lama tetap ada; catatan balik dibuat hari ini.`} answer={s}>{(key) => (
      <form action={act} key={`r${s.n ?? 0}`} aria-label={`Batalkan ${what}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="move" value={move} />
        <Field label="Alasan" error={s.fields?.note}>{(f) => <textarea {...f} name="note" rows={2} maxLength={300} defaultValue={s.values?.note ?? ""} required placeholder="Contoh: salah jumlah" className={`${FIELD_INPUT} py-2`} />}</Field>
        <FormNotice answer={s} />
        <SheetButtons save="Batalkan Catatan" />
      </form>
    )}</FormSheet>
  );
}
