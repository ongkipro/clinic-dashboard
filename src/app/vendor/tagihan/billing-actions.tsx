"use client";
// Konsol Vendor › Tagihan Server actions (UX-43; T-103; Panel 2 option A). Ajukan Perubahan Biaya and Ajukan Pembebasan / Kredit (vendor
// finance), Setujui / Tolak (platform owner, never on own request), Batalkan (the requester), Catat Referensi Dukungan (vendor finance; a note,
// never a status change). Buttons appear only for roles that may use them; the database decides again. Approval itself never
// applies the request: the worker does within minutes (applyApprovedRequests, 0208), unless a rule stands in the way (`notApplied`, labels.ts).
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormMonthPicker } from "../../../components/ui/form-month";
import { FormInput } from "../../../components/ui/form-input";
import { NativeSelect } from "../../../components/ui/native-select";
import { wholeOf } from "../../../lib/form";
import { ConfirmButton } from "../_lib/confirm-button";
import { post } from "../_lib/post";
import s from "../_lib/console.module.css";

const APPLIES = "Setelah disetujui, diterapkan otomatis dalam beberapa menit.";

type Go = (url: string) => void;
async function run(go: Go, action: string, body: unknown, set: (e?: string) => void, busy: [boolean, (b: boolean) => void], done = "Tersimpan.") {
  if (busy[0]) return;
  busy[1](true);
  set(undefined);
  const r = await post(action, body);
  busy[1](false);
  if (!r.ok) return set(r.message);
  go(`?ok=${encodeURIComponent(done)}`);
}
// the page re-renders with the notice (and the fresh server data) after every successful write
function useGo(): Go {
  const router = useRouter();
  return (url) => {
    router.push(url);
    router.refresh();
  };
}

export function FeeChangeForm({ tenantId, minMonth }: { tenantId: string; minMonth: string }) {
  const go = useGo();
  const [err, setErr] = useState<string>();
  const busy = useState(false);
  return (
    <form method="post" className={s.form} aria-label="Ajukan perubahan biaya" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      void run(go, "billing-request", { tenantId, kind: "server_fee_change", amountRupiah: wholeOf(String(f.get("amount"))), effectiveMonth: String(f.get("month")), reason: String(f.get("reason")) },
        setErr, busy, "Pengajuan perubahan biaya dikirim.");
    }}>
      {err && <p className={s.alert} role="alert">{err}</p>}
      <div className={s.row2}>
        <label className={s.field}><span className={s.label}>Biaya baru (Rp, tanpa PPN)</span>
          <FormInput unstyled lock="digits" className={s.input} name="amount" required maxLength={12} pattern="0*[1-9][0-9]*" title="Isi nominal rupiah bulat, lebih dari 0." placeholder="Contoh: 1500000" /></label>
        <div className={s.field}><label className={s.label} htmlFor="biaya-bulan">Berlaku mulai bulan</label>
          <FormMonthPicker id="biaya-bulan" name="month" min={minMonth} required /></div>
      </div>
      <label className={s.field}><span className={s.label}>Alasan</span>
        <input className={s.input} name="reason" required minLength={10} maxLength={500} placeholder="Tulis alasan perubahan biaya" /></label>
      <p className={s.help}>Perlu persetujuan Pemilik Platform lain. {APPLIES} Tagihan yang sudah terbit tidak berubah, dan satu bulan mulai hanya bisa diatur sekali.</p>
      <div className={s.actions}><button type="submit" className={s.plain} aria-disabled={busy[0]}>Ajukan Perubahan Biaya</button></div>
    </form>
  );
}

export function WaiverForm({ tenantId, invoices }: { tenantId: string; invoices: { id: string; label: string; outstanding: number }[] }) {
  const go = useGo();
  const [err, setErr] = useState<string>();
  const busy = useState(false);
  return (
    <form method="post" className={s.form} aria-label="Ajukan pembebasan atau kredit" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      void run(go, "billing-request", { tenantId, kind: "invoice_waiver", invoiceId: String(f.get("invoice")), amountRupiah: wholeOf(String(f.get("amount"))), reason: String(f.get("reason")) },
        setErr, busy, "Pengajuan pembebasan dikirim.");
    }}>
      {err && <p className={s.alert} role="alert">{err}</p>}
      <div className={s.row2}>
        <label className={s.field}><span className={s.label}>Tagihan</span>
          <NativeSelect name="invoice" required defaultValue="">
            <option value="" disabled>Pilih tagihan</option>
            {invoices.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
          </NativeSelect></label>
        <label className={s.field}><span className={s.label}>Nominal (Rp)</span>
          <FormInput unstyled lock="digits" className={s.input} name="amount" required maxLength={12} pattern="0*[1-9][0-9]*" title="Isi nominal rupiah bulat, lebih dari 0." placeholder="Contoh: 500000" /></label>
      </div>
      <label className={s.field}><span className={s.label}>Alasan</span>
        <input className={s.input} name="reason" required minLength={10} maxLength={500} placeholder="Tulis alasan pembebasan atau kredit" /></label>
      <p className={s.help}>Isi sebesar sisa tagihan untuk membebaskannya, atau lebih kecil untuk kredit sebagian. Perlu persetujuan Pemilik Platform lain. {APPLIES}</p>
      <div className={s.actions}><button type="submit" className={s.plain} aria-disabled={busy[0]}>Ajukan Pembebasan</button></div>
    </form>
  );
}

// HYG-AUDIT-50: Setujui asks first and names what is approved (the amount and the effective month or invoice), as Tolak does.
// `blocked`: why this change would not be applied; the question says it before the approval.
export function RequestActions({ requestId, summary, blocked, canDecide, canCancel }: { requestId: string; summary: string; blocked?: string; canDecide: boolean; canCancel: boolean }) {
  const go = useGo();
  const [err, setErr] = useState<string>();
  const [reason, setReason] = useState("");
  const busy = useState(false);
  if (!canDecide && !canCancel) return null;
  return (
    <div className={s.form}>
      {err && <p className={s.alert} role="alert">{err}</p>}
      {canDecide && (
        <>
          <label className={s.field}><span className={s.label}>Alasan (wajib bila menolak)</span>
            <input className={s.input} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Tulis alasan keputusan" /></label>
          <div className={s.actions}>
            {/* A row decision is a plain button (DESIGN.md: lists of approvals use plain buttons; one tinted action per view). */}
            <ConfirmButton label="Setujui" tone="plain" question={`Setujui ${summary}? ${blocked ? `Perubahan ini tidak akan diterapkan: ${blocked}.` : APPLIES}`} busy={busy[0]}
              onConfirm={() => void run(go, "billing-decide", { requestId, approve: true, reason }, setErr, busy, "Pengajuan disetujui.")} />
            <ConfirmButton label="Tolak" question="Tolak pengajuan ini? Pengajuan ditutup dan tidak dapat disetujui lagi." busy={busy[0]}
              onConfirm={() => void run(go, "billing-decide", { requestId, approve: false, reason }, setErr, busy, "Pengajuan ditolak.")} />
          </div>
        </>
      )}
      {canCancel && (
        <div className={s.actions}>
          <ConfirmButton label="Batalkan Pengajuan" question="Batalkan pengajuan ini? Pengajuan ditutup dan perlu diajukan ulang bila masih diperlukan." busy={busy[0]}
            onConfirm={() => void run(go, "billing-cancel", { requestId }, setErr, busy, "Pengajuan dibatalkan.")} />
        </div>
      )}
    </div>
  );
}

export function NoteForm({ attemptId }: { attemptId: string }) {
  const go = useGo();
  const [err, setErr] = useState<string>();
  const busy = useState(false);
  return (
    <form method="post" className={s.form} aria-label="Catat referensi dukungan" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      void run(go, "billing-note", { attemptId, evidenceRef: String(f.get("ref")), reason: String(f.get("reason")) }, setErr, busy, "Referensi dukungan dicatat.");
    }}>
      {err && <p className={s.alert} role="alert">{err}</p>}
      <label className={s.field}><span className={s.label}>Nomor tiket dukungan AutoLaris</span>
        <input className={s.input} name="ref" required minLength={3} maxLength={120} placeholder="Contoh: TKT-2026-001" /></label>
      <label className={s.field}><span className={s.label}>Ringkasan jawaban</span>
        <input className={s.input} name="reason" required minLength={10} maxLength={500} placeholder="Tulis ringkasan jawaban dukungan" /></label>
      <p className={s.help}>Catatan hanya bukti. Status pembayaran tidak berubah dan pembayaran baru tetap menunggu keputusan Pemilik Platform.</p>
      <div className={s.actions}><button type="submit" className={s.plain} aria-disabled={busy[0]}>Catat Referensi</button></div>
    </form>
  );
}

// Tutup Tinjauan / Buka Lagi (0660, vendor finance). The reason is always needed; `step` is what this page showed, so a review that changed since is refused.
export function ReviewForm({ reviewId, step, about }: { reviewId: string; step: number; about: string }) {
  const go = useGo();
  const [err, setErr] = useState<string>();
  const busy = useState(false);
  const close = step % 2 === 0;
  const act = close ? "Tutup Tinjauan" : "Buka Lagi";
  return (
    <form method="post" className={s.form} aria-label={`${act}: ${about}`} onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      void run(go, "billing-review-set", { id: reviewId, close, seen: step, reason: String(f.get("reason")) }, setErr, busy, close ? "Tinjauan ditutup." : "Tinjauan dibuka lagi.");
    }}>
      {err && <p className={s.alert} role="alert">{err}</p>}
      <label className={s.field}><span className={s.label}>{close ? "Hasil pemeriksaan" : "Alasan dibuka lagi"}</span>
        <input className={s.input} name="reason" required minLength={10} maxLength={500} placeholder={close ? "Tulis hasilnya dan dasarnya" : "Tulis apa yang muncul lagi"} /></label>
      {close && <p className={s.help}>Tagihan dan status pembayaran tidak berubah.</p>}
      <div className={s.actions}><button type="submit" className={s.plain} aria-disabled={busy[0]}>{act}</button></div>
    </form>
  );
}

// Bank transfer (0331, V2): vendor finance types the line of the bank statement; another person, a platform owner, compares it with the account
// and confirms. The key makes a repeated press one transfer; it changes only after a success.
export function TransferForm({ invoiceId, number, payable, today }: { invoiceId: string; number: string; payable: number; today: string }) {
  const go = useGo();
  const [err, setErr] = useState<string>();
  const [key, setKey] = useState(() => crypto.randomUUID());
  const busy = useState(false);
  return (
    <form method="post" className={s.form} aria-label={`Catat transfer untuk ${number}`} onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      void run((u) => { setKey(crypto.randomUUID()); go(u); }, "billing-transfer-record", { invoiceId, key, receivedOn: String(f.get("date")), amountRupiah: wholeOf(String(f.get("amount"))),
        sender: String(f.get("sender")), reference: String(f.get("reference")) }, setErr, busy, "Transfer dicatat. Menunggu konfirmasi Pemilik Platform.");
    }}>
      {err && <p className={s.alert} role="alert">{err}</p>}
      <div className={s.row2}>
        <div className={s.field}><label className={s.label} htmlFor={`masuk-${invoiceId}`}>Tanggal masuk rekening</label>
          <FormDatePicker id={`masuk-${invoiceId}`} name="date" max={today} defaultValue={today} required /></div>
        <label className={s.field}><span className={s.label}>Nominal masuk (Rp)</span>
          <FormInput unstyled lock="digits" className={s.input} name="amount" required maxLength={10} defaultValue={payable > 0 ? String(payable) : undefined} /></label>
        <label className={s.field}><span className={s.label}>Nama pengirim</span>
          <input className={s.input} name="sender" required minLength={2} maxLength={120} placeholder="Seperti di mutasi bank" /></label>
        <label className={s.field}><span className={s.label}>Nomor referensi bank</span>
          <input className={s.input} name="reference" required minLength={4} maxLength={80} placeholder="Seperti di mutasi bank" /></label>
      </div>
      <p className={s.help}>Isi nominal yang benar-benar masuk. Tagihan berubah setelah Pemilik Platform mencocokkan transfer ini dengan mutasi bank.</p>
      <div className={s.actions}><button type="submit" className={s.plain} aria-disabled={busy[0]}>Catat Transfer</button></div>
    </form>
  );
}

// One yes / no about money: the reason is needed only to refuse. `what` names the amount and the bill.
export function MoneyDecision({ action, id, yes, no, question, done }: { action: "billing-transfer-decide" | "billing-slip-decide"; id: string; yes: string; no: string; question: string;
  done: [string, string] }) {
  const go = useGo();
  const [err, setErr] = useState<string>();
  const [reason, setReason] = useState("");
  const [short, setShort] = useState(false);
  const busy = useState(false);
  return (
    <div className={s.form}>
      {err && <p className={s.alert} role="alert">{err}</p>}
      <label className={s.field}><span className={s.label}>Alasan (wajib bila menolak)</span>
        <input className={s.input} value={reason} aria-invalid={short || undefined} onChange={(e) => { setReason(e.target.value); setShort(false); }} maxLength={500} placeholder="Tulis alasan keputusan" /></label>
      {short && <p className={s.fieldError} role="alert">Isi alasan penolakan.</p>}
      <div className={s.actions}>
        <ConfirmButton label={yes} tone="plain" question={question} busy={busy[0]} onConfirm={() => void run(go, action, { id, approve: true, reason }, setErr, busy, done[0])} />
        <ConfirmButton label={no} question="Tolak? Catatan ini tetap tersimpan dan tidak mengubah tagihan." busy={busy[0]} check={() => { const ok = reason.trim().length >= 3; setShort(!ok); return ok; }}
          onConfirm={() => void run(go, action, { id, approve: false, reason }, setErr, busy, done[1])} />
      </div>
    </div>
  );
}

// The official tax invoice is made in Coretax; only its number and date are kept with the bill (V4).
export function TaxInvoiceForm({ invoiceId, number, today }: { invoiceId: string; number: string; today: string }) {
  const go = useGo();
  const [err, setErr] = useState<string>();
  const busy = useState(false);
  return (
    <form method="post" className={s.form} aria-label={`Catat faktur pajak untuk ${number}`} onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      void run(go, "billing-tax-invoice", { invoiceId, number: String(f.get("number")), issuedOn: String(f.get("date")) }, setErr, busy, "Faktur pajak dicatat.");
    }}>
      {err && <p className={s.alert} role="alert">{err}</p>}
      <div className={s.row2}>
        <label className={s.field}><span className={s.label}>Nomor faktur pajak</span>
          <input className={s.input} name="number" required minLength={16} maxLength={24} placeholder="16 atau 17 angka dari Coretax" /></label>
        <div className={s.field}><label className={s.label} htmlFor={`faktur-${invoiceId}`}>Tanggal faktur</label>
          <FormDatePicker id={`faktur-${invoiceId}`} name="date" max={today} required /></div>
      </div>
      <div className={s.actions}><button type="submit" className={s.plain} aria-disabled={busy[0]}>Simpan Nomor Faktur</button></div>
    </form>
  );
}

// Terbitkan Tagihan: runs the same BILL-31 issuer for this clinic today; the notice says exactly what happened (issued, held by the tax
// gate, or nothing due) — never "terbit" when nothing was issued.
export function IssueButton({ tenantId, plan }: { tenantId: string; plan?: string }) {
  const go = useGo();
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  // An issued invoice can never be changed or withdrawn (17 UX-43), so the one tinted action of the page asks first, in a dialog: it stands in the title line.
  return (
    <div className="grid max-w-xs min-w-0 gap-2">
      {err && <p className={s.alert} role="alert">{err}</p>}
      <ConfirmButton dialog tone={plan ? "primary" : "plain"} label="Terbitkan Tagihan" busy={busy}
        question={`Terbitkan ${plan ?? "tagihan yang sudah jatuh waktu"}? Tagihan yang terbit tidak dapat diubah atau dibatalkan.`}
        onConfirm={async () => {
          if (busy) return;
          setBusy(true);
          setErr(undefined);
          const r = await post("billing-issue", { tenantId });
          setBusy(false);
          if (!r.ok) return setErr(r.message);
          const issued = Number(r.data.issued ?? 0);
          const held = Number(r.data.held ?? 0);
          const heldNote = `${held} tagihan tertahan: keputusan pajak belum lengkap.`;
          go(`?ok=${encodeURIComponent(issued > 0 ? `${issued} tagihan diterbitkan.${held > 0 ? ` ${heldNote}` : ""}` : held > 0 ? heldNote : "Tidak ada tagihan yang jatuh waktu terbit.")}`);
        }} />
    </div>
  );
}
