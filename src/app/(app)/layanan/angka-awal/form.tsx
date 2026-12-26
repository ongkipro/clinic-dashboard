"use client";
// The form of Angka Awal Klinis. Everything is filled in from the proposal; what this clinic confirmed before stands with its own numbers and starts unticked. What is
// sent is what is ticked, as one value, so a refusal keeps every number the doctor typed.
import Link from "next/link";
import { useState } from "react";
import { cn } from "cn";
import { ContextFields } from "../../../../components/context-fields";
import { FormColumns, FormFoot, FormGuide, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_HINT, FIELD_INPUT, FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { Key } from "../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ADVICE, ADVICE_BASIS, ADVICE_HEAD, ISOTRETINOIN } from "../../../../modules/treatment/advice";
import { type AdoptInput, type ClinicalValues, HOLD_AFTER_DAYS, KIT_PROPOSAL, lineDays, momentsOf, PAIR_LINES, PAIRS_SOURCE, pairsFrom, PROPOSAL, type RescueInput, type RescueKind, type Sort, sortsOf, type ValueService } from "../../../../modules/treatment/starting-values";
import { useTyped } from "../../keluhan/typed";
import type { PaperState } from "../../pelimpahan/run";
import { adoptAction } from "./actions";

const box = "mt-0.5 size-5 shrink-0 accent-primary";
const tick = "flex min-h-[var(--target)] min-w-0 cursor-pointer items-start gap-2.5 text-sm";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const wide = "col-span-full";
const date = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(iso));
const plus = (iso: string, days: number) => new Date(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

type Row = { on: boolean; sort: Sort | ""; days: string; telepon: string; kontrol: string };
const list = (n: readonly number[]) => n.join(", ");
const proposed = (sort: Sort): Pick<Row, "days" | "telepon" | "kontrol"> => ({ days: PROPOSAL[sort].minDays?.toString() ?? "", telepon: list(PROPOSAL[sort].telepon), kontrol: list(PROPOSAL[sort].kontrol) });
function first(s: ValueService): Row {
  const sorts = sortsOf(s.category, s.devices);
  const sort = s.sort && sorts.includes(s.sort) ? s.sort : sorts.length === 1 ? sorts[0] : ""; // a device added since makes a confirmed facial an RF or HIFU
  if (s.rule) {
    const of = (by: "telepon" | "kontrol") => list(s.rule!.moments.filter((m) => m.by === by).map((m) => m.day));
    return { on: false, sort, days: s.rule.min_days?.toString() ?? "", telepon: of("telepon"), kontrol: of("kontrol") };
  }
  return sort ? { on: true, sort, ...proposed(sort) } : { on: false, sort: "", days: "", telepon: "", kontrol: "" };
}
/** "1, 3" as days; null when something else was typed. */
const days = (text: string): number[] | null => {
  const parts = text.split(/[,;\s]+/).filter(Boolean);
  return parts.every((x) => /^\d{1,3}$/.test(x) && Number(x) >= 1 && Number(x) <= 365) ? parts.map(Number) : null;
};
const oneDay = (text: string, hi: number) => text.trim() === "" || (/^\d{1,3}$/.test(text.trim()) && Number(text) >= 1 && Number(text) <= hi);
const same = (a: Pick<Row, "days" | "telepon" | "kontrol">, b: Pick<Row, "days" | "telepon" | "kontrol">) => a.days.trim() === b.days && list(days(a.telepon) ?? [-1]) === b.telepon && list(days(a.kontrol) ?? [-1]) === b.kontrol;
/** The source to store: of the proposal, or of the row the clinic confirmed; null when the doctor wrote another number and names the source. */
function sourceOf(s: ValueService, r: Row): { source: string | null } | null {
  if (s.rule && same(r, first(s))) return { source: s.rule.source };
  if (r.sort && same(r, proposed(r.sort))) return { source: PROPOSAL[r.sort].source };
  return r.days.trim() === "" && !r.telepon.trim() && !r.kontrol.trim() ? { source: null } : null;
}
function wrong(r: Row): string | null {
  if (!r.on) return null;
  if (!r.sort) return "Pilih jenisnya.";
  if (!oneDay(r.days, 730)) return "Jarak ditulis 1 sampai 730 hari, atau dikosongkan.";
  const t = days(r.telepon), k = days(r.kontrol);
  if (!t || !k) return "Hari ditulis dengan angka dan koma, misalnya 1, 3.";
  if (new Set(t).size !== t.length || new Set(k).size !== k.length) return "Hari yang sama ditulis dua kali.";
  return t.length + k.length > 3 ? "Telepon dan kontrol bersama paling banyak tiga." : null;
}

const proposalText = (p: (typeof PROPOSAL)[Sort]) => [p.minDays === null ? "tanpa jarak minimal" : `jarak ${p.minDays} hari`, ...(p.telepon.length ? [`telepon hari ke-${list(p.telepon)}`] : []), ...(p.kontrol.length ? [`kontrol hari ke-${list(p.kontrol)}`] : [])].join(", ");

const COLS = "@min-[44em]:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,7.5rem))]";
/** `adopted`: the last confirmation, which the card at the side names; a row says its own only when it is another one. */
function ServiceValues({ s, r, adopted, set }: { s: ValueService; r: Row; adopted: ClinicalValues["adopted"]; set: (r: Row) => void }) {
  const sorts = sortsOf(s.category, s.devices);
  const bad = wrong(r);
  // a service with numbers of its own keeps them; where the proposal says something else the doctor sees it and takes it with one press
  const other = s.rule && r.sort && !same(r, proposed(r.sort)) ? PROPOSAL[r.sort] : null;
  const cell = (key: "days" | "telepon" | "kontrol", label: string, example: string) => (
    <Field label={label}>{(c) => <input {...c} value={r[key]} onChange={(e) => set({ ...r, on: true, [key]: e.target.value })} inputMode={key === "days" ? "numeric" : "text"} maxLength={key === "days" ? 3 : 14} placeholder={example} className={FIELD_INPUT} aria-label={`${label}, ${s.name}`} />}</Field>
  );
  return (
    <li className="@container min-w-0 border-t border-border pt-3">
      <div className={cn("grid min-w-0 grid-cols-2 items-start gap-x-4 gap-y-3 @min-[26em]:grid-cols-3 @min-[44em]:gap-y-1", COLS)}>
        <div className="col-span-full grid min-w-0 content-start gap-1 @min-[44em]:col-span-1">
          <label className={tick}>
            <input type="checkbox" checked={r.on} onChange={(e) => set({ ...r, on: e.target.checked })} className={box} />
            <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{s.name}</span>
          </label>
          {sorts.length > 1 ? (
            <Field label="Jenis">{(c) => (
              <FormSelect {...c} value={r.sort} aria-label={`Jenis ${s.name}`} onValueChange={(v) => { const sort = v as Sort; set(s.rule ? { ...r, on: true, sort } : { on: true, sort, ...proposed(sort) }); }}>
                <option value="" disabled>Pilih jenis</option>
                {sorts.map((x) => <option key={x} value={x}>{PROPOSAL[x].label}</option>)}
              </FormSelect>
            )}</Field>
          ) : null}
        </div>
        {/* from 44em the names of the three fields stand once above the list; each field keeps its own name in aria-label */}
        <div className="contents @min-[44em]:[&_label]:sr-only">
          {cell("days", "Jarak (hari)", "Kosong")}
          {cell("telepon", "Telepon hari ke-", "Kosong")}
          {cell("kontrol", "Kontrol hari ke-", "Kosong")}
        </div>
        <div className={cn(wide, "grid min-w-0 gap-0.5")}>
          {bad && <p role="alert" className="m-0 text-xs font-medium text-destructive">{bad}</p>}
          {r.sort && <p className={FIELD_HINT}>{PROPOSAL[r.sort].usual}</p>}
          {other && (other.minDays !== null || momentsOf(other).length > 0) && (
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <p className={FIELD_HINT}>{`Usulan sekarang: ${proposalText(other)}.`}</p>
              <Button type="button" variant="outline" size="sm" aria-label={`Pakai usulan untuk ${s.name}`} onClick={() => set({ ...r, on: true, ...proposed(r.sort as Sort) })}>Pakai Usulan</Button>
            </div>
          )}
          {!s.rule && !r.sort && <p className={FIELD_HINT}>Belum dikonfirmasi. Pilih jenisnya supaya usulan angkanya muncul.</p>}
          {s.rule && !(s.sort && s.rule.here && adopted && s.rule.confirmed_by === adopted.by && date(s.rule.confirmed_at) === date(adopted.at)) && <p className={FIELD_HINT}>{`Dikonfirmasi ${s.rule.confirmed_by}, ${date(s.rule.confirmed_at)}${s.rule.here ? "" : ", belum dipakai di cabang ini"}.${s.sort ? "" : " Centang supaya jarak antar tindakan juga berlaku."}`}</p>}
        </div>
      </div>
    </li>
  );
}

const RESCUE: [RescueKind, string][] = [
  ["own", "Ada di klinik ini, siap dipakai"],
  ["hospital", "Tidak ada, pasien dirujuk ke rumah sakit"],
  ["not_offered", "Tidak ada, dan klinik ini tidak mengerjakan filler sampai ada jalannya"],
];
const NONE = { product: "", license_no: "", hospital: "", phone: "", minutes: "", asked_on: "", contact: "" };

const HOW = [
  "Angka di sini usulan dari hasil riset. Baru berlaku setelah Anda konfirmasi, di cabang ini saja.",
  "Bila pasien datang sebelum jarak minimal, muncul peringatan dan alasan diminta. Tindakan tetap bisa dikerjakan.",
  "Telepon muncul di Telepon Pasien. Kontrol memberi pasien kontrol gratis.",
  "Bila manual alat atau brosur produk menyebut angka lain, pakai angka itu.",
  "RF dan HIFU dikenali dari alat yang diisi di layanannya. Tanpa itu, jarak antar tindakan dan pertanyaan implan tidak berlaku.",
  "Angka satu layanan bisa diubah kapan saja di Master Layanan, bagian Jarak Perawatan. Catatan lama tidak berubah.",
];

type Sent = { s: PaperState; act: (f: FormData) => void };
/** The confirmation and the take-over; once one is stored the page says so and what follows from it, until the doctor opens the numbers again. */
export function ValuesForm({ ctx, v }: { ctx: RenderedContext; v: ClinicalValues }) {
  const own = useTyped<PaperState>(adoptAction), over = useTyped<PaperState>(adoptAction);
  const [read, setRead] = useState(0);
  const done = own.s.ok ? own.s : over.s.ok ? over.s : null, n = (own.s.n ?? 0) + (over.s.n ?? 0);
  if (!done || read === n) return <Values key={read} ctx={ctx} v={v} own={own} over={over} />;
  return (
    <FormSection title="Angka klinis berlaku di cabang ini" stacked>
      <FormNotice answer={done} />
      <p className={muted}>Peringatan jarak dan Telepon Pasien memakai angka ini mulai sekarang. Tindakan yang sudah selesai tidak berubah.</p>
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button asChild><Link href="/layanan" className="no-underline">Buka Master Layanan</Link></Button>
        <Button type="button" variant="outline" onClick={() => setRead(n)}>Lihat Angka</Button>
      </div>
    </FormSection>
  );
}

function Values({ ctx, v, own: { s, act }, over }: { ctx: RenderedContext; v: ClinicalValues; own: Sent; over: Sent }) {
  const [rows, setRows] = useState<Record<string, Row>>(() => Object.fromEntries(v.services.map((x) => [x.item_id, first(x)])));
  const [source, setSource] = useState("");
  const [usePairs, setUsePairs] = useState(!v.pairs);
  const [pairs, setPairs] = useState<Record<string, string>>(() => Object.fromEntries(PAIR_LINES.map((l) => [l.code, String((v.pairs ? lineDays(l, v.pairs.pairs) : l.days) ?? "")])));
  const [useKit, setUseKit] = useState(!v.kit);
  const [kit, setKit] = useState({ place: v.kit?.place ?? KIT_PROPOSAL.place, contents: v.kit?.contents ?? KIT_PROPOSAL.contents });
  const [answer, setAnswer] = useState<RescueKind | "">("");
  const [rescue, setRescue] = useState({ ...NONE, product: v.rescue?.product ?? "", license_no: v.rescue?.license_no ?? "", hospital: v.rescue?.hospital ?? "", phone: v.rescue?.phone ?? "", minutes: v.rescue?.minutes?.toString() ?? "", contact: v.rescue?.contact ?? "" });
  const [hold, setHold] = useState(!v.hold_from);
  const [holdFrom, setHoldFrom] = useState(plus(v.today, HOLD_AFTER_DAYS));

  const on = v.services.filter((x) => rows[x.item_id].on);
  const own = on.filter((x) => rows[x.item_id].sort && !wrong(rows[x.item_id]) && !sourceOf(x, rows[x.item_id]));
  const elsewhere = v.services.filter((x) => x.rule && !x.rule.here).length + (v.pairs && !v.pairs.here ? 1 : 0);
  const filler = v.services.some((x) => x.category === "filler");
  const noText = v.services.filter((x) => !x.aftercare);
  const badPairs = usePairs && PAIR_LINES.some((l) => !oneDay(pairs[l.code], 365));
  const mistakes = on.filter((x) => wrong(rows[x.item_id])).length + (badPairs ? 1 : 0);
  const values: AdoptInput = {
    seen: v.seen,
    services: mistakes ? [] : on.map((x) => {
      const r = rows[x.item_id];
      return { item_id: x.item_id, sort: r.sort as Sort, min_days: r.days.trim() ? Number(r.days) : null, moments: momentsOf({ telepon: days(r.telepon)!, kontrol: days(r.kontrol)! }), source: (sourceOf(x, r) ?? { source }).source };
    }),
    ...(usePairs && !badPairs ? { pairs: pairsFrom(Object.fromEntries(PAIR_LINES.map((l) => [l.code, pairs[l.code].trim() ? Number(pairs[l.code]) : null]))), pairs_source: PAIR_LINES.every((l) => pairs[l.code].trim() === String(l.days)) ? PAIRS_SOURCE : `${PAIRS_SOURCE} Sebagian angka diubah oleh dokter klinik.` } : {}),
    ...(useKit ? { kit } : {}),
    ...(answer ? { rescue: (answer === "own" ? { kind: answer, product: rescue.product, license_no: rescue.license_no } : answer === "hospital" ? { kind: answer, hospital: rescue.hospital, phone: rescue.phone, minutes: Number(rescue.minutes), asked_on: rescue.asked_on, contact: rescue.contact } : { kind: answer }) as RescueInput } : {}),
    ...(hold && !v.hold_from ? { hold_from: holdFrom } : {}),
  };
  const text = (key: keyof typeof NONE, label: string, example: string, help?: string) => (
    <Field label={label} help={help}>{(c) => <input {...c} required value={rescue[key]} onChange={(e) => setRescue({ ...rescue, [key]: e.target.value })} inputMode={key === "minutes" ? "numeric" : key === "phone" ? "tel" : undefined} maxLength={key === "minutes" ? 3 : key === "phone" ? 30 : key === "license_no" ? 60 : 120} placeholder={example} className={FIELD_INPUT} />}</Field>
  );
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {!v.licensed && (
        <p role="alert" className="m-0 rounded-[var(--radius-group)] border border-warning/40 bg-warning-soft px-4 py-3 text-sm [overflow-wrap:anywhere]">
          Angka klinis dikonfirmasi oleh dokter dengan STR dan SIP yang berlaku. STR atau SIP Anda di cabang ini belum tercatat, belum terverifikasi, atau sudah lewat. Minta Owner atau Admin Pusat mencatatnya di Staf & Peran.
        </p>
      )}
      {v.licensed && elsewhere > 0 && <TakeOver ctx={ctx} seen={v.seen} sent={over} />}
      <form action={act} onReset={(e) => e.preventDefault()} aria-label="Konfirmasi angka awal klinis" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
        <input type="hidden" name="values" value={JSON.stringify(values)} />
        {/* above, so that the side column stays short and the numbers get the width */}
        {/* read once: when the clinic has confirmed its numbers it stands closed */}
        {v.adopted ? <Disclosure summary="Cara angka ini dipakai"><div className="mt-2"><FormGuide title="Cara angka ini dipakai" items={HOW} /></div></Disclosure> : <FormGuide title="Cara angka ini dipakai" items={HOW} />}
        <FormColumns side={<>
          {v.adopted && <FormSection title="Konfirmasi terakhir" stacked><p className={muted}>{`${v.adopted.by}, ${date(v.adopted.at)}.`}</p></FormSection>}
          <FormSection title="Petunjuk setelah tindakan" stacked>
            {noText.length === 0 ? <p className={muted}>Semua layanan sudah punya petunjuk untuk pasien.</p> : <>
              <p className={muted}>{`${noText.length} layanan belum punya petunjuk. Owner, Admin Pusat, atau Manajer mengisinya di Master Layanan, dengan contoh teks yang tersedia.`}</p>
              <ul className="m-0 grid list-none gap-1 p-0 text-sm">{noText.slice(0, 12).map((x) => <li key={x.item_id} className="min-w-0"><Link href={`/layanan/${x.item_id}?tab=klinis`} prefetch={false}>{x.name}</Link></li>)}</ul>
              {noText.length > 12 && <p className={muted}>{`Dan ${noText.length - 12} layanan lain.`}</p>}
            </>}
          </FormSection>
        </>}>
          <FormSection title="Jarak dan tindak lanjut" description={v.services.length ? `${on.length} dari ${v.services.length} layanan dicentang. Kosongkan yang tidak perlu.` : undefined} stacked>
            {v.services.length === 0 ? <p className={muted}>Belum ada layanan aktif di Master Layanan.</p>
              : <div className="@container grid min-w-0 gap-2">
                <div aria-hidden="true" className={cn("hidden min-w-0 gap-x-4 text-xs font-medium text-muted-foreground @min-[44em]:grid", COLS)}><span>Layanan</span><span>Jarak (hari)</span><span>Telepon hari ke-</span><span>Kontrol hari ke-</span></div>
                <ul className="m-0 grid min-w-0 list-none gap-3 p-0">{v.services.map((x) => <ServiceValues key={x.item_id} s={x} r={rows[x.item_id]} adopted={v.adopted} set={(r) => setRows({ ...rows, [x.item_id]: r })} />)}</ul></div>}
            {own.length > 0 && <Field label="Sumber angka yang Anda ubah" help={`Untuk ${own.map((x) => x.name).join(", ")}. Manual alat, brosur produk, atau pedoman yang Anda pakai.`}>{(c) => <input {...c} required minLength={3} maxLength={300} value={source} onChange={(e) => setSource(e.target.value)} placeholder="Contoh: Manual alat laser, halaman 24" className={FIELD_INPUT} />}</Field>}
          </FormSection>
          <FormSection title="Jarak antar tindakan" description="Peringatan muncul bila tindakan lain di pasien yang sama masih terlalu baru." stacked>
            <label className={tick}><input type="checkbox" checked={usePairs} onChange={(e) => setUsePairs(e.target.checked)} className={box} /><span className="min-w-0">Pakai jarak antar tindakan</span></label>
            {v.pairs && <p className={FIELD_HINT}>{`Dikonfirmasi ${v.pairs.by}, ${date(v.pairs.at)}${v.pairs.here ? "" : ", belum dipakai di cabang ini"}.`}</p>}
            <ul className="m-0 grid min-w-0 list-none gap-3 p-0">
              {PAIR_LINES.map((l) => (
                <li key={l.code} className="grid min-w-0 grid-cols-[minmax(0,1fr)_6rem] items-start gap-x-4 gap-y-0.5 border-t border-border pt-3 text-sm first:border-t-0 first:pt-0">
                  <div className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
                    <p className="m-0"><span className="font-medium">{l.before}</span>{`, lalu ${/^(IPL|RF|HIFU)/.test(l.after) ? l.after : l.after[0].toLowerCase() + l.after.slice(1)}`}</p>
                    <p className={FIELD_HINT}>{l.basis}</p>
                    {usePairs && !oneDay(pairs[l.code], 365) && <p role="alert" className="m-0 text-xs font-medium text-destructive">Tulis 1 sampai 365 hari, atau kosongkan.</p>}
                  </div>
                  <span className="flex min-w-0 items-center gap-2">
                    <input value={pairs[l.code]} onChange={(e) => { setUsePairs(true); setPairs({ ...pairs, [l.code]: e.target.value }); }} aria-label={`Hari antara ${l.before} dan ${l.after}`} inputMode="numeric" maxLength={3} placeholder="Kosong" className={FIELD_INPUT} />
                    <span className="text-muted-foreground">hari</span>
                  </span>
                </li>
              ))}
            </ul>
          </FormSection>
          <FormSection title="Hamil, menyusui, dan isotretinoin" description={`${ADVICE_HEAD} Muncul di samping tindakan untuk dokter dan petugas ruang.`} stacked>
            <ul className="m-0 grid min-w-0 list-none gap-3 p-0 text-sm">
              {Object.values(ADVICE).map((a) => (
                <li key={a.label} className="grid min-w-0 gap-0.5 border-t border-border pt-3 [overflow-wrap:anywhere] first:border-t-0 first:pt-0">
                  <p className="m-0 font-medium">{a.label}</p>
                  <p className="m-0"><span className="text-muted-foreground">Hamil: </span>{a.pregnant}</p>
                  <p className="m-0"><span className="text-muted-foreground">Menyusui: </span>{a.nursing}</p>
                </li>
              ))}
              <li className="grid min-w-0 gap-0.5 border-t border-border pt-3 [overflow-wrap:anywhere]"><p className="m-0 font-medium">Minum isotretinoin</p>{ISOTRETINOIN.map((x) => <p key={x} className="m-0">{x}</p>)}</li>
            </ul>
            <p className={FIELD_HINT}>{ADVICE_BASIS}</p>
          </FormSection>
          <FormSection title="Kit darurat" description="Daftar isi yang dicocokkan setiap kali kit diperiksa di Logbook." stacked>
            <label className={tick}><input type="checkbox" checked={useKit} onChange={(e) => setUseKit(e.target.checked)} className={box} /><span className="min-w-0">{v.kit ? "Ganti daftar isi kit" : "Pakai daftar ini"}</span></label>
            {useKit ? <>
              <Field label="Tempat kit disimpan">{(c) => <input {...c} required minLength={2} maxLength={120} placeholder="Contoh: Ruang tindakan 1, lemari kiri" value={kit.place} onChange={(e) => setKit({ ...kit, place: e.target.value })} className={FIELD_INPUT} />}</Field>
              <Field label="Isi kit" help="Usulan dari daftar obat darurat klinik di Kemenkes dan pedoman anafilaksis. Sesuaikan dengan tindakan di klinik Anda.">{(c) => <textarea {...c} required minLength={3} maxLength={2000} rows={15} placeholder="Satu barang per baris, dengan jumlahnya" value={kit.contents} onChange={(e) => setKit({ ...kit, contents: e.target.value })} className={FIELD_TEXTAREA} />}</Field>
            </> : v.kit && <p className={cn(muted, "whitespace-pre-line")}>{`${v.kit.place}\n${v.kit.contents}`}</p>}
          </FormSection>
          {filler && (
            <FormSection title="Penawar filler (hialuronidase)" description="Bila filler menyumbat pembuluh darah, petugas ruang langsung melihat jawaban ini." stacked>
              {v.rescue && <p className={FIELD_HINT}>{`Jawaban terakhir ${v.rescue.by}, ${date(v.rescue.at)}: ${RESCUE.find(([k]) => k === v.rescue!.kind)?.[1].toLowerCase()}.${v.rescue.due ? " Sudah lebih dari 6 bulan, tanyakan lagi." : ""}`}</p>}
              <fieldset className="m-0 grid min-w-0 gap-1 border-0 p-0">
                <legend className="sr-only">Penawar filler</legend>
                {[...RESCUE, ["", v.rescue ? "Jawabannya tetap" : "Jawab nanti"] as const].map(([k, label]) => (
                  <label key={k} className={tick}><input type="radio" name="rescue_kind" checked={answer === k} onChange={() => setAnswer(k)} className="mt-0.5 size-5 shrink-0 accent-primary" /><span className="min-w-0">{label}</span></label>
                ))}
              </fieldset>
              {answer === "own" && <>{text("product", "Nama obat", "Contoh: Hialuronidase 1500 IU")}{text("license_no", "Nomor izin edar", "Contoh: DKI1234567890A1", "Harus nomor obat. Nomor yang diawali NA sampai NE adalah kosmetik.")}</>}
              {answer === "hospital" && <>
                {text("hospital", "Rumah sakit", "Contoh: RSUD terdekat dengan dokter mata")}{text("phone", "Nomor telepon IGD", "Contoh: 021 1234567")}{text("minutes", "Waktu ke sana (menit)", "Contoh: 15")}{text("contact", "Siapa yang ditanya", "Contoh: Petugas farmasi IGD", "Pastikan rumah sakit ini memang menyimpan penawarnya.")}
                <Field label="Ditanyakan pada">{(c) => <FormDatePicker {...c} name="asked_on" required max={v.today} min={plus(v.today, -183)} value={rescue.asked_on} onValueChange={(x) => setRescue({ ...rescue, asked_on: x })} />}</Field>
              </>}
            </FormSection>
          )}
          <FormSection title="Surat pelimpahan" stacked>
            <p className={muted}>{v.papers.staff === 0 ? "Semua perawat dan terapis yang bekerja atas permintaan dokter sudah punya surat pelimpahan yang berlaku." : `${v.papers.staff} staf belum punya surat pelimpahan untuk ${v.papers.kinds} jenis tindakan.`} <Link href="/pelimpahan" prefetch={false}>Buka Pelimpahan Tindakan</Link></p>
            {v.hold_from ? <p className={muted}>{`Tindakan menunggu suratnya sejak ${date(v.hold_from)}.`}</p> : <>
              <label className={tick}><input type="checkbox" checked={hold} onChange={(e) => setHold(e.target.checked)} className={box} /><span className="min-w-0">Tindakan menunggu sampai suratnya dicatat</span></label>
              {hold && <Field label="Mulai tanggal" help="Dokter selalu bisa mengerjakannya sendiri.">{(c) => <FormDatePicker {...c} name="hold_from" required min={v.today} value={holdFrom} onValueChange={setHoldFrom} />}</Field>}
            </>}
            <p className={FIELD_HINT}>Aturan membolehkan perawat mengerjakan peeling, microneedling, laser, dan IPL dengan surat pelimpahan, sedangkan pernyataan Kemenkes Mei 2026 menyebut tenaga medis. Bila klinik memilih hanya dokter, atur di bagian Staf & Delegasi tiap layanan di <Link href="/layanan" prefetch={false}>Master Layanan</Link>.</p>
          </FormSection>
          <FormSection title="Konfirmasi" stacked>
            <label className={tick}><input type="checkbox" name="agree" required className={box} /><span className="min-w-0">Saya sebagai dokter penanggung jawab sudah membaca angka ini dan memakainya di klinik saya.</span></label>
          </FormSection>
        </FormColumns>
        <FormNotice answer={s.ok ? {} : s} />
        <FormFoot note={mistakes > 0 ? "Perbaiki isian yang bertanda merah dulu." : undefined}>
          <Button asChild variant="ghost"><Link href="/layanan">Batal</Link></Button>
          <SubmitButton pendingLabel="Menyimpan…" aria-disabled={!v.licensed || mistakes > 0}>Konfirmasi Angka</SubmitButton>
        </FormFoot>
      </form>
    </div>
  );
}

/** What another branch confirmed, taken over without changing a number. */
function TakeOver({ ctx, seen, sent: { s, act } }: { ctx: RenderedContext; seen: string; sent: Sent }) {
  const values: AdoptInput = { seen, services: [] };
  return (
    <form action={act} aria-label="Pakai angka klinik di cabang ini" className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:px-6">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="values" value={JSON.stringify(values)} />
      <p className="m-0 text-sm [overflow-wrap:anywhere]">Dokter di cabang lain sudah mengonfirmasi angka klinik ini. Baca angkanya di bawah, lalu pakai juga di cabang Anda, atau ubah dan konfirmasi sendiri.</p>
      <label className={tick}><input type="checkbox" name="agree" required className={box} /><span className="min-w-0">Saya sebagai dokter penanggung jawab sudah membaca angka ini dan memakainya di klinik saya.</span></label>
      <FormNotice answer={s} />
      <SubmitButton pendingLabel="Menyimpan…" className="justify-self-start">Pakai Juga di Cabang Saya</SubmitButton>
    </form>
  );
}
