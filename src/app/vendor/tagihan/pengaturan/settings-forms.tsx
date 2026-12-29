"use client";
// Pajak & Rekening writers: one request form for the six billing values (vendor finance or a platform owner), and approve / refuse / cancel.
// The database validates every value again, allows one waiting request per value and refuses the requester as approver.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SectionCard } from "../../../../components/dashboard/section-card";
import { Button, buttonVariants } from "../../../../components/ui/button";
import { Field, type FieldControl } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { NativeSelect } from "../../../../components/ui/native-select";
import { Notice } from "../../../../components/ui/notice";
import type { BillingSettings, DecisionKind } from "../../../../modules/vendor/billing/console";
import { ConfirmButton } from "../../_lib/confirm-button";
import { post } from "../../_lib/post";
import { ACTIONS, FORM, MUTED, TEXT } from "../../tenant/parts";
import { KIND, SETTINGS_HREF, TAX_KINDS } from "./labels";

export function useSend(to = "") {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function send(action: string, body: unknown, done: string) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const r = await post(action, body);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    router.push(`${to}?ok=${done}`);
    router.refresh();
  }
  return { busy, send, error };
}

const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
function payload(kind: DecisionKind, f: FormData): object {
  switch (kind) {
    case "tax_status": return text(f, "pkp") === "ya" ? { is_pkp: true, from: text(f, "from") } : { is_pkp: false, from: null };
    case "tax_treatment": return {};
    case "income_tax": return { rate_bp: Number(text(f, "rate")), valid_until: text(f, "rate") === "200" ? null : text(f, "until") };
    case "bank_account": return { bank: text(f, "bank"), number: text(f, "number").replace(/\D/g, ""), holder: text(f, "holder") };
    case "settlement_rule": return { meaning: text(f, "meaning"), status: text(f, "status").toUpperCase() };
    case "fee_bearer": return { bearer: text(f, "bearer") };
  }
}
// What the evidence is, and the proposal it opens with (read from the regulation, confirmed by the person named below it).
const EVIDENCE: Record<DecisionKind, { label: string; value: string; help: string }> = {
  tax_status: { label: "Bukti status", value: "", help: "Nomor surat pengukuhan PKP, atau tulis hasil cek status di Coretax beserta tanggalnya." },
  tax_treatment: { label: "Dasar aturan", value: "PMK 131/2024 Pasal 3; PER-11/PJ/2025 Pasal 129", help: "Usulan dari aturan yang dibaca Desember 2026. Ganti bila orang pajak KlinikMu memakai dasar lain." },
  income_tax: { label: "Dasar aturan", value: "PMK 141/PMK.03/2015 Pasal 1", help: "Untuk tarif selain 2%, tulis nomor surat keterangannya." },
  bank_account: { label: "Bukti rekening", value: "", help: "Misalnya nama dokumen: halaman depan buku tabungan atau surat bank." },
  settlement_rule: { label: "Bukti dari AutoLaris", value: "", help: "Nomor tiket atau tanggal surat AutoLaris yang menyebut arti status ini." },
  fee_bearer: { label: "Bukti keputusan", value: "", help: "Tanggal keputusan KlinikMu dan tanggal konfirmasi tertulis AutoLaris bahwa klinik tidak dikenai biaya tambahan." },
};

// Every kind opens with what is in force: who only adds evidence must not propose the opposite without seeing it.
export function DecisionForm({ kind, today, person, current }: { kind: DecisionKind; today: string; person: string; current: BillingSettings["current"] }) {
  const { busy, send, error } = useSend(SETTINGS_HREF);
  const [pkp, setPkp] = useState(current.tax_status?.is_pkp ? "ya" : "tidak");
  const [rate, setRate] = useState(String(current.income_tax_bp ?? 200));
  const account = current.bank_account;
  const rule = current.settlement_rules.find((r) => r.meaning === "settled");
  const e = EVIDENCE[kind];
  const field = (label: string, control: (c: FieldControl) => React.ReactNode, help?: string, className?: string) => <Field label={label} help={help} className={className}>{control}</Field>;
  const dateField = (label: string, o: { name: string; min?: string; max?: string; defaultValue?: string }, help?: string) => (
    <Field id={`nilai-${o.name}`} label={label} help={help}>{(c) => <FormDatePicker {...o} {...c} required />}</Field>
  );
  return (
    <SectionCard id="ubah-nilai" title={KIND[kind].title}>
      <form method="post" className={FORM} aria-labelledby="ubah-nilai-h" onSubmit={(ev) => {
        ev.preventDefault();
        const f = new FormData(ev.currentTarget);
        void send("billing-decision-request", { kind, payload: payload(kind, f), evidence: text(f, "evidence"), responsible: text(f, "responsible") || null,
          responsibleOn: text(f, "responsible_on") || null, effectiveFrom: text(f, "effective") || null, reason: text(f, "reason") }, "diajukan");
      }}>
        {kind === "tax_status" && (
          <>
            {field("KlinikMu sudah dikukuhkan sebagai PKP?", (c) => <NativeSelect {...c} name="pkp" value={pkp} onChange={(x) => setPkp(x.target.value)}>
              <option value="tidak">Belum, bukan PKP</option><option value="ya">Ya, sudah PKP</option></NativeSelect>, "Bukan PKP: tagihan tanpa PPN dan bertuliskan Bukan faktur pajak.")}
            {pkp === "ya" && dateField("PKP berlaku sejak", { name: "from", min: "2000-01-01", defaultValue: current.tax_status?.from ?? undefined }, "Tagihan sebelum tanggal ini tetap tanpa PPN.")}
          </>
        )}
        {kind === "tax_treatment" && <p className={TEXT}>PPN 12% dihitung dari 11/12 biaya. Setengah rupiah atau lebih dibulatkan ke atas. Biaya Rp1.000.000 menghasilkan PPN Rp110.000. Dipakai hanya selama KlinikMu PKP.</p>}
        {kind === "income_tax" && (
          <>
            {field("Tarif", (c) => <NativeSelect {...c} name="rate" value={rate} onChange={(x) => setRate(x.target.value)}>
              <option value="200">2%, tarif biasa untuk jasa</option><option value="50">0,5%, ada Surat Keterangan PPh final</option><option value="0">0%, ada Surat Keterangan Bebas</option></NativeSelect>,
              "Dihitung dari biaya penuh tanpa PPN. Klinik yang memutuskan memotong atau tidak; angka ini hanya usulan di halaman klinik.")}
            {rate !== "200" && dateField("Surat berlaku sampai", { name: "until", min: today }, "Sesudah tanggal ini tarif kembali ke 2%.")}
            {dateField("Dipakai mulai", { name: "effective", defaultValue: today })}
          </>
        )}
        {kind === "bank_account" && (
          <>
            {field("Bank", (c) => <FormInput {...c} name="bank" minLength={2} maxLength={60} defaultValue={account?.bank} placeholder="Contoh: Bank Mandiri" required />)}
            {field("Nomor rekening", (c) => <FormInput {...c} lock="digitCode" name="number" minLength={6} maxLength={20} defaultValue={account?.number} placeholder="Hanya angka" required />)}
            {field("Atas nama", (c) => <FormInput {...c} name="holder" minLength={3} maxLength={120} defaultValue={account?.holder} placeholder="Nama badan usaha di buku tabungan" required />,
              "Harus sama dengan nama badan usaha KlinikMu. Klinik membaca nomor ini setelah disetujui.")}
          </>
        )}
        {kind === "settlement_rule" && (
          <>
            {field("Status dari AutoLaris", (c) => <FormInput {...c} name="status" defaultValue={rule?.status} minLength={2} maxLength={40} pattern="[A-Za-z0-9_]{2,40}" title="Huruf, angka atau garis bawah." placeholder="Contoh: SUCCESS" required />, "Tulis persis seperti di jawaban AutoLaris.")}
            {field("Artinya", (c) => <NativeSelect {...c} name="meaning" defaultValue="settled"><option value="settled">Lunas, uang sudah diterima</option><option value="expired">Kedaluwarsa</option><option value="failed">Gagal</option><option value="none">Tidak dipakai lagi</option></NativeSelect>,
              "Mengganti arti yang salah atau mencabut status juga lewat sini.")}
          </>
        )}
        {kind === "fee_bearer" && field("Pembayaran lewat QRIS dan VA", (c) => <NativeSelect {...c} name="bearer" defaultValue="vendor">
          <option value="vendor">Buka, biaya ditanggung KlinikMu</option><option value="none">Tutup</option></NativeSelect>,
          "Biaya penyedia tidak boleh ditagih ke klinik (PBI 23/6/PBI/2021 Pasal 52). Baru bisa dibuka setelah status lunas dari AutoLaris disetujui.")}
        {field(e.label, (c) => <FormInput {...c} name="evidence" minLength={3} maxLength={200} placeholder="Tulis nomor atau letak buktinya" defaultValue={e.value} required />, e.help)}
        {TAX_KINDS.has(kind) && (
          <>
            {field("Penanggung jawab pajak", (c) => <FormInput {...c} name="responsible" minLength={3} maxLength={120} placeholder="Nama orang pajak KlinikMu" required />, "Orang yang memeriksa nilai ini. Aplikasi hanya mengusulkan.")}
            {dateField("Diperiksa tanggal", { name: "responsible_on", max: today, defaultValue: today })}
          </>
        )}
        {field("Alasan", (c) => <FormInput {...c} name="reason" minLength={3} maxLength={500} placeholder="Tulis alasan pengajuan" required />, undefined, "col-span-full")}
        <p className={MUTED}>{`Diajukan oleh ${person}. Baru dipakai setelah Pemilik Platform lain menyetujui, dan tagihan yang sudah terbit tidak berubah.`}</p>
        {error && <Notice tone="danger">{error}</Notice>}
        <div className={ACTIONS}>
          <Link prefetch={false} href={SETTINGS_HREF} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Batal</Link>
          <Button type="submit" aria-disabled={busy} aria-busy={busy}>{busy ? "Mengirim…" : "Ajukan"}</Button>
        </div>
      </form>
    </SectionCard>
  );
}

export function DecisionActions({ id, summary, canDecide, canCancel }: { id: string; summary: string; canDecide: boolean; canCancel: boolean }) {
  const { busy, send, error } = useSend(SETTINGS_HREF);
  const [reason, setReason] = useState("");
  const [short, setShort] = useState(false);
  if (!canDecide && !canCancel) return null;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      {error && <Notice tone="danger">{error}</Notice>}
      {short && <Notice tone="danger">Isi alasan penolakan.</Notice>}
      {canDecide && (
        <>
          <Field label="Alasan (wajib bila menolak)">{(c) => <FormInput {...c} value={reason} aria-invalid={short || undefined} onChange={(e) => { setReason(e.target.value); setShort(false); }} maxLength={500} placeholder="Tulis alasan keputusan" />}</Field>
          <div className={ACTIONS}>
            <ConfirmButton label="Setujui" tone="plain" question={`Setujui ${summary}? Langsung dipakai untuk tagihan berikutnya.`} busy={busy}
              onConfirm={() => void send("billing-decision-decide", { id, approve: true, reason }, "disetujui")} />
            <ConfirmButton label="Tolak" question="Tolak pengajuan ini? Nilai yang berlaku sekarang tetap dipakai." busy={busy} check={() => { const ok = reason.trim().length >= 3; setShort(!ok); return ok; }}
              onConfirm={() => void send("billing-decision-decide", { id, approve: false, reason }, "ditolak")} />
          </div>
        </>
      )}
      {canCancel && (
        <div className={ACTIONS}>
          <ConfirmButton label="Batalkan Pengajuan" question="Batalkan pengajuan ini? Nilai yang berlaku sekarang tetap dipakai." busy={busy}
            onConfirm={() => void send("billing-decision-cancel", { id }, "dibatalkan")} />
        </div>
      )}
    </div>
  );
}
