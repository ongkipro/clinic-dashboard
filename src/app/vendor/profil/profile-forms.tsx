"use client";
// Profil Vendor writers (HYG-AUDIT-2: G-28 UX-34 "Simpan Profil", H-02d residency opinion; A-19 PR-97 vendor-level evidence).
// Platform owner only (the page renders these for that role; the database decides again). Every write is a JSON POST to
// /vendor/api/console/<action>; the database validates each value, writes vendor_profile_changes for profile changes and logs every
// outcome. Files never leave the browser: only their SHA-256 (crypto.subtle) is sent and stored, as the operator writer does.
// No inline style (SEC-21 CSP).
import Link from "next/link";
import { useRef, useState } from "react";
import { FormDatePicker } from "../../../components/ui/form-date";
import { Disclosure } from "../../../components/ui/disclosure";
import { FileInput } from "../../../components/ui/file-input";
import { NativeSelect } from "../../../components/ui/native-select";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { ConfirmButton } from "../_lib/confirm-button";
import { post } from "../_lib/post";
import s from "../_lib/console.module.css";

export type ProfileValues = Record<
  "legal_name" | "nib" | "pse_number" | "npwp" | "meta_business_id" | "website" | "privacy_url" | "support_email" | "support_phone",
  string
>;
type Storage = { kind: string; provider: string; region: string; country: string };
export type EvidenceView = {
  obligation: string; label: string; state: "missing" | "submitted" | "approved" | "rejected" | "revoked";
  sha256: string | null; decidedBy: string | null; current: boolean; mine: boolean;
  until: string | null; // the last valid day, already in Indonesian
  expired: boolean;
};

const FIELDS: { key: keyof ProfileValues; label: string; placeholder: string; type?: string }[] = [
  { key: "legal_name", label: "Nama badan usaha", placeholder: "Contoh: PT Klinik Digital Nusantara" },
  { key: "nib", label: "NIB", placeholder: "13 angka" },
  { key: "pse_number", label: "Nomor PSE", placeholder: "Contoh: 012345.01/DJAI.PSE/11/2026" },
  { key: "npwp", label: "NPWP", placeholder: "15 atau 16 angka" },
  { key: "meta_business_id", label: "Meta Business ID", placeholder: "5–25 angka" },
  { key: "website", label: "Situs", placeholder: "https://…", type: "url" },
  { key: "privacy_url", label: "Kebijakan privasi", placeholder: "https://…/privasi", type: "url" },
  { key: "support_email", label: "Email dukungan", placeholder: "Contoh: bantuan@perusahaan.id", type: "email" },
  { key: "support_phone", label: "Telepon dukungan", placeholder: "+62…", type: "tel" },
];
const KINDS: { kind: string; label: string }[] = [
  { kind: "database", label: "Basis data" },
  { kind: "object_storage", label: "Penyimpanan berkas" },
  { kind: "backups", label: "Cadangan" },
  { kind: "logs", label: "Log" },
  { kind: "error_tracking", label: "Pelacakan error" },
];

async function sha256Of(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// HYG-AUDIT-50: `ok` is the code of the notice page.tsx shows after the reload (PROFILE_DONE there); a notice set before reloading
// was never seen.
function useRun() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function run(action: string, body: unknown, ok: string) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const r = await post(action, body);
    if (!r.ok) {
      setBusy(false);
      return setError(r.message);
    }
    // stays busy until the page reloads with the notice
    // keeps the page's other query (e.g. ?tenant=) and sets only the notice (REVIEW-W12 n2)
    const u = new URL(window.location.href);
    u.searchParams.set("ok", ok);
    u.searchParams.delete("ubah"); // back to the facts of the tab
    window.location.replace(u.toString());
  }
  const feedback = error && <p className={s.alert} role="alert">{error}</p>;
  return { busy, run, setError, feedback };
}

const reasonField = (id: string, example: string) => (
  <div className={s.field}>
    <label className={s.label} htmlFor={id}>Alasan perubahan</label>
    <input className={s.input} id={id} name="reason" minLength={3} maxLength={500} placeholder={example} required />
    <p className={s.help}>Tercatat di riwayat perubahan profil.</p>
  </div>
);

// The end of a form opened with ?ubah=: the save button and the way back to the facts.
const formActions = (label: string, busy: boolean, cancel: string) => (
  <div className={s.actions}>
    <Link prefetch={false} href={cancel} className={s.plain}>Batal</Link>
    <button type="submit" className={s.primary} aria-disabled={busy}>{busy ? "Menyimpan…" : label}</button>
  </div>
);

// Simpan Profil: sends only fields that changed or are still placeholders.
export function ProfileForm({ values, placeholders, cancel }: { values: ProfileValues; placeholders: string[]; cancel: string }) {
  const { busy, run, setError, feedback } = useRun();
  return (
    <form
      method="post"
      className={s.form}
      aria-labelledby="ubah-profil"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const v = (k: string) => String(f.get(k) ?? "").trim();
        const fields: Partial<ProfileValues> = {};
        for (const { key } of FIELDS) if (v(key) !== values[key] || placeholders.includes(key)) fields[key] = v(key);
        if (Object.keys(fields).length === 0) return setError("Belum ada perubahan untuk disimpan.");
        run("profile-save", { fields, storage: null, reason: v("reason") }, "profil");
      }}
    >
      <h2 id="ubah-profil" className={s.sectionTitle}>Ubah identitas</h2>
      <div className={s.row2}>
        {FIELDS.map((x) => (
          <div className={s.field} key={x.key}>
            <label className={s.label} htmlFor={`p-${x.key}`}>{x.label}</label>
            <input
              className={s.input}
              id={`p-${x.key}`}
              name={x.key}
              type={x.type ?? "text"}
              defaultValue={placeholders.includes(x.key) ? "" : values[x.key]}
              placeholder={x.placeholder}
              maxLength={200}
              required
            />
            {placeholders.includes(x.key) && <p className={s.help}>Masih contoh: {values[x.key]}</p>}
          </div>
        ))}
      </div>
      {reasonField("profile-reason", "Contoh: Data NIB dari akta terbaru")}
      {feedback}
      {formActions("Simpan Profil", busy, cancel)}
    </form>
  );
}

// The storage list goes whole, and only when it changed. One row per kind: columns with one head where the page has the room, else a
// group per kind (Negara beside Region); every box keeps its own label ("Basis data: penyedia").
const STORAGE_FIELDS = [
  { name: "provider", label: "Penyedia", placeholder: "Contoh: Biznet Gio", max: 60 },
  { name: "region", label: "Region", placeholder: "Contoh: Jakarta", max: 60 },
  { name: "country", label: "Negara", placeholder: "ID", max: 2 },
] as const;
const STORAGE_COLS = "grid-cols-[minmax(0,1fr)_5rem] @min-[30rem]/console:grid-cols-[9rem_minmax(0,1fr)_minmax(0,1fr)_4.5rem]";
export function StorageForm({ storage, cancel }: { storage: Storage[]; cancel: string }) {
  const { busy, run, setError, feedback } = useRun();
  const byKind = new Map(storage.map((l) => [l.kind, l]));
  return (
    <form
      method="post"
      className={s.form}
      aria-labelledby="ubah-lokasi"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const v = (k: string) => String(f.get(k) ?? "").trim();
        const next = KINDS.map(({ kind }) => ({ kind, provider: v(`${kind}.provider`), region: v(`${kind}.region`), country: v(`${kind}.country`).toUpperCase() }))
          .filter((l) => l.provider || l.region || l.country);
        const same = JSON.stringify(next) === JSON.stringify(storage.map(({ kind, provider, region, country }) => ({ kind, provider, region, country })));
        if (same) return setError("Belum ada perubahan untuk disimpan.");
        run("profile-save", { fields: {}, storage: next, reason: v("reason") }, "profil");
      }}
    >
      <div className={s.head}>
        <h2 id="ubah-lokasi" className={s.sectionTitle}>Ubah lokasi penyimpanan data</h2>
        <p className={s.help}>Satu lokasi untuk tiap jenis. Negara ditulis dua huruf, misalnya ID. Bukti pendapat hukum perlu diajukan ulang setelah lokasi berubah.</p>
      </div>
      <div className="grid min-w-0 gap-4 @min-[30rem]/console:gap-2">
        <div className={`hidden gap-3 text-xs font-semibold text-muted-foreground @min-[30rem]/console:grid ${STORAGE_COLS}`} aria-hidden="true">
          <span>Jenis</span>
          {STORAGE_FIELDS.map((x) => <span key={x.name}>{x.label}</span>)}
        </div>
        {KINDS.map(({ kind, label }) => (
          <div key={kind} role="group" aria-label={label} className={`grid min-w-0 items-center gap-x-3 gap-y-2 ${STORAGE_COLS}`}>
            <p className="col-span-2 m-0 text-sm font-semibold @min-[30rem]/console:col-span-1 @min-[30rem]/console:font-medium">{label}</p>
            {STORAGE_FIELDS.map((x) => (
              <div className={`${s.field} ${x.name === "provider" ? "col-span-2 @min-[30rem]/console:col-span-1" : ""}`} key={x.name}>
                <label className="text-sm @min-[30rem]/console:sr-only" htmlFor={`${kind}.${x.name}`}>
                  <span className="sr-only">{label}: </span>
                  {x.label}
                </label>
                <input
                  className={s.input}
                  id={`${kind}.${x.name}`}
                  name={`${kind}.${x.name}`}
                  defaultValue={byKind.get(kind)?.[x.name] ?? ""}
                  placeholder={x.placeholder}
                  maxLength={x.max}
                />
              </div>
            ))}
          </div>
        ))}
      </div>
      {reasonField("storage-reason", "Contoh: Cadangan pindah ke Jakarta")}
      {feedback}
      {formActions("Simpan Lokasi", busy, cancel)}
    </form>
  );
}

// A-01 DEC-042: the console IP allowlist enforcement switch (off by default). Turning it on is refused unless the caller's own
// address is listed.
export function IpEnforcementForm({ on, count }: { on: boolean; count: number }) {
  const { busy, run, feedback } = useRun();
  return (
    <form
      method="post"
      className={s.form}
      aria-labelledby="akses-jaringan"
      onSubmit={(e) => {
        e.preventDefault();
        run("ip-enforcement-set", { on: !on, reason: String(new FormData(e.currentTarget).get("reason") ?? "").trim() }, "jaringan");
      }}
    >
      <div className={s.titleRow}>
        <h2 id="akses-jaringan" className={s.sectionTitle}>Akses jaringan konsol</h2>
        <StatusBadge tone={on ? "success" : "neutral"}>{on ? "Dibatasi" : "Tidak dibatasi"}</StatusBadge>
      </div>
      {feedback}
      <p className={s.help}>
        {on
          ? `Konsol hanya bisa dibuka dari ${count} rentang alamat terdaftar.`
          : `Konsol bisa dibuka dari alamat mana pun, tetap dengan verifikasi dua langkah. ${count} rentang alamat terdaftar.`}
      </p>
      <div className={s.field}>
        <label className={s.label} htmlFor="ip-reason">Alasan</label>
        <input className={s.input} id="ip-reason" name="reason" minLength={10} maxLength={500} placeholder="Contoh: Kantor memakai alamat tetap mulai bulan ini" required />
      </div>
      <div className={s.actions}>
        <button type="submit" className={on ? s.dangerQuiet : s.primary} aria-disabled={busy}>{on ? "Matikan Pembatasan" : "Aktifkan Pembatasan"}</button>
      </div>
    </form>
  );
}

// HYG-AUDIT-50: the console IP ranges (platform owner). Tambah Rentang adds a CIDR (the database checks the format, at most /16 for
// IPv4 or /32 for IPv6, and duplicates); Hapus asks first and is refused for the range that alone holds the caller's current address,
// so nobody locks themselves out. Each change is logged in Audit Vendor.
export type AllowlistRange = { cidr: string; label: string; mine: boolean };
const CIDR = "[0-9A-Fa-f:.]{2,45}/[0-9]{1,3}";
export function IpAllowlistEditor({ ranges, on }: { ranges: AllowlistRange[]; on: boolean }) {
  const { busy, run, feedback } = useRun();
  return (
    <div className={s.form}>
      <h3 className={s.sectionTitle}>Rentang alamat terdaftar</h3>
      {feedback}
      {ranges.length === 0 ? (
        <p className={s.boxMuted}>{on ? "Belum ada rentang. Konsol menolak semua alamat." : "Belum ada rentang alamat terdaftar."}</p>
      ) : (
        <ul className={s.cardsAlways} aria-label="Rentang alamat terdaftar">
          {ranges.map((r) => (
            <li key={r.cidr} className={s.card}>
              <div className={s.header}>
                <p className={s.cardTitle}>{r.cidr}</p>
                {r.mine && <StatusBadge tone="success">Alamat Anda saat ini</StatusBadge>}
              </div>
              <p className={s.help}>{r.label}</p>
              <ConfirmButton
                label="Hapus Rentang"
                question={`Hapus rentang ${r.cidr} (${r.label})?${on ? " Alamat di rentang ini tidak bisa membuka konsol lagi." : ""}`}
                busy={busy}
                onConfirm={() => run("ip-allowlist-set", { cidr: r.cidr, label: r.label, add: false }, "rentang_hapus")}
              />
            </li>
          ))}
        </ul>
      )}
      <form
        method="post"
        className={s.fieldset}
        aria-label="Tambah rentang alamat"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          run("ip-allowlist-set", { cidr: String(f.get("cidr") ?? "").trim(), label: String(f.get("label") ?? "").trim(), add: true }, "rentang");
        }}
      >
        <div className={s.row2}>
          <div className={s.field}>
            <label className={s.label} htmlFor="ip-cidr">Rentang alamat (CIDR)</label>
            <input className={s.input} id="ip-cidr" name="cidr" required maxLength={49} pattern={CIDR} title="Contoh: 203.0.113.0/24" placeholder="Contoh: 203.0.113.0/24" autoComplete="off" />
          </div>
          <div className={s.field}>
            <label className={s.label} htmlFor="ip-label">Nama rentang</label>
            <input className={s.input} id="ip-label" name="label" required minLength={2} maxLength={80} placeholder="Contoh: Kantor Jakarta" autoComplete="off" />
          </div>
        </div>
        <p className={s.help}>Paling luas /16 untuk IPv4 atau /32 untuk IPv6.</p>
        <div className={s.actions}>
          <button type="submit" className={s.plain} aria-disabled={busy}>Tambah Rentang</button>
        </div>
      </form>
    </div>
  );
}

// H-02d: Pemilik Platform records the written opinion; the file's SHA-256 is computed here and the file stays with the vendor.
export function ResidencyForm({ cancel }: { cancel: string }) {
  const { busy, run, setError, feedback } = useRun();
  return (
    <form
      method="post"
      className={s.form}
      aria-labelledby="catat-pendapat"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const file = f.get("file");
        if (!(file instanceof File) || file.size < 1024) return setError("Pilih berkas pendapat hukum (minimal 1 KB).");
        run("residency-opinion-set", {
          ref: String(f.get("ref") ?? "").trim(), date: f.get("date"), outcome: f.get("outcome"), sha256: await sha256Of(file), reason: String(f.get("reason") ?? "").trim(),
        }, "pendapat");
      }}
    >
      <h2 id="catat-pendapat" className={s.sectionTitle}>Catat pendapat hukum lokasi data</h2>
      <div className={s.row2}>
        <div className={s.field}>
          <label className={s.label} htmlFor="ro-ref">Nomor referensi</label>
          <input className={s.input} id="ro-ref" name="ref" minLength={3} maxLength={80} placeholder="Contoh: LO/2026/011" required />
        </div>
        <div className={s.field}>
          <label className={s.label} htmlFor="ro-date">Tanggal pendapat</label>
          <FormDatePicker id="ro-date" name="date" required />
        </div>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="ro-outcome">Kesimpulan</label>
        <NativeSelect id="ro-outcome" name="outcome" defaultValue="positive">
          <option value="positive">Positif</option>
          <option value="negative">Negatif</option>
          <option value="inconclusive">Tidak tegas</option>
        </NativeSelect>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="ro-file">Berkas pendapat hukum</label>
        <FileInput id="ro-file" name="file" accept="application/pdf" required aria-describedby="ro-file-help" />
        <p className={s.help} id="ro-file-help">Berkas tidak diunggah; hanya sidik digitalnya yang dicatat.</p>
      </div>
      {reasonField("ro-reason", "Contoh: Pendapat hukum terbaru diterima")}
      {feedback}
      {formActions("Catat Pendapat Hukum", busy, cancel)}
    </form>
  );
}

const STATE: Record<EvidenceView["state"], { label: string; tone: StatusTone }> = {
  missing: { label: "Belum ada", tone: "neutral" },
  submitted: { label: "Menunggu persetujuan", tone: "warning" },
  approved: { label: "Disetujui", tone: "success" },
  rejected: { label: "Ditolak", tone: "danger" },
  revoked: { label: "Dicabut", tone: "danger" },
};

// PR-97 vendor obligations: submit (checksum + validity), approve / reject by another platform owner, revoke. The decider selects
// the document itself; its checksum is computed here and must equal the submitted one (the server refuses `stale` otherwise). The
// page never sends the submitted checksum to the decider. One form is open at a time, so the list stays short.
type Open = { obligation: string; panel: "submit" | "decide" };
export function EvidenceList({ items }: { items: EvidenceView[] }) {
  const [open, setOpen] = useState<Open | null>(null);
  return (
    <ul className={s.facts} aria-label="Bukti kepatuhan">
      {items.map((e) => (
        <EvidenceRow key={e.obligation} e={e} panel={open?.obligation === e.obligation ? open.panel : null}
          onPanel={(panel) => setOpen(panel && { obligation: e.obligation, panel })} />
      ))}
    </ul>
  );
}

function EvidenceRow({ e, panel, onPanel }: { e: EvidenceView; panel: Open["panel"] | null; onPanel: (panel: Open["panel"] | null) => void }) {
  const { busy, run, setError, feedback } = useRun();
  const decideForm = useRef<HTMLFormElement>(null);
  // Setujui / Tolak read the same form: the decider's file (its checksum must equal the submitted one) and the reason.
  const read = () => {
    const f = new FormData(decideForm.current ?? undefined);
    return { file: f.get("file"), reason: String(f.get("reason") ?? "").trim() };
  };
  const checked = (decision: "approved" | "rejected") => {
    const { file, reason } = read();
    if (!(file instanceof File) || file.size === 0) return setError("Pilih berkas bukti yang Anda periksa."), false;
    if (decision === "rejected" && reason.length < 3) return setError("Tulis alasan penolakan."), false;
    return true;
  };
  const decide = async (decision: "approved" | "rejected") => {
    if (!checked(decision)) return;
    const { file, reason } = read();
    run("evidence-decide", { obligation: e.obligation, sha256: await sha256Of(file as File), decision, reason }, "keputusan");
  };
  // The focus follows the panel: into its first control when it opens, back to the button that opened it when it closes.
  const [back, setBack] = useState<Open["panel"] | null>(null);
  const show = (next: Open["panel"] | null) => {
    setError(undefined);
    setBack(next ? null : panel);
    onPanel(next);
  };
  const st = e.state !== "approved" ? STATE[e.state]
    : !e.current ? { label: "Perlu diajukan ulang", tone: "warning" as StatusTone }
    : e.expired ? { label: "Masa berlaku lewat", tone: "warning" as StatusTone }
    : STATE.approved;
  const waiting = e.state === "submitted";
  return (
    <li className="grid min-w-0 gap-3 border-b border-border py-3 last:border-b-0" data-obligation={e.obligation}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="grid min-w-0 flex-1 basis-40 gap-1">
          <p className={s.cardTitle}>{e.label}</p>
          <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
          {e.state !== "missing" && (
            <p className={s.help}>
              {e.until ? `Berlaku sampai ${e.until}` : "Berlaku tanpa batas waktu"}
              {e.decidedBy && !waiting ? ` · diputuskan oleh ${e.decidedBy}` : ""}
            </p>
          )}
          {waiting && e.mine && <p className={s.help}>Menunggu persetujuan Pemilik Platform lain.</p>}
        </div>
        {!panel && (
          <div className={s.actions}>
            {waiting && !e.mine && (
              <button type="button" className={s.plain} autoFocus={back === "decide"} onClick={() => show("decide")}>Periksa Bukti</button>
            )}
            <button type="button" className={s.plain} autoFocus={back === "submit"} onClick={() => show("submit")}>{e.state === "missing" ? "Ajukan Bukti" : "Ajukan Ulang"}</button>
            {e.state === "approved" && (
              <ConfirmButton
                label="Cabut Bukti"
                question={`Cabut bukti ${e.label}? Fitur yang memerlukannya langsung terkunci.`}
                busy={busy}
                onConfirm={() => run("evidence-decide", { obligation: e.obligation, sha256: e.sha256, decision: "revoked", reason: "Dicabut Pemilik Platform" }, "dicabut")}
              />
            )}
          </div>
        )}
      </div>
      {feedback}
      {panel === "decide" && waiting && !e.mine && (
        <form
          method="post"
          ref={decideForm}
          className={s.fieldset}
          aria-label={`Periksa bukti ${e.label}`}
          // Round 2 (REVIEW-W12 m1): Enter in the reason field never decides; both decisions are two-step buttons below.
          onSubmit={(x) => x.preventDefault()}
        >
          <div className={s.field}>
            <label className={s.label} htmlFor={`check-${e.obligation}`}>Berkas yang Anda periksa</label>
            <FileInput id={`check-${e.obligation}`} name="file" accept="application/pdf,image/png,image/jpeg" required autoFocus aria-describedby={`check-help-${e.obligation}`} />
            <p className={s.help} id={`check-help-${e.obligation}`}>Pilih dokumen yang sama dengan yang diajukan. Berkas yang berbeda ditolak.</p>
          </div>
          <div className={s.field}>
            <label className={s.label} htmlFor={`why-${e.obligation}`}>Alasan (wajib untuk Tolak)</label>
            <input className={s.input} id={`why-${e.obligation}`} name="reason" maxLength={500} placeholder="Tulis alasan keputusan" />
          </div>
          <div className={s.actions}>
            <ConfirmButton
              label="Setujui"
              tone="primary"
              question={`Setujui bukti ${e.label}? Fitur yang memerlukannya terbuka.`}
              busy={busy}
              check={() => checked("approved")}
              onConfirm={() => void decide("approved")}
            />
            {/* HYG-AUDIT-50: a rejection is final, so it asks first (as Cabut Bukti); the confirm re-reads the form. */}
            <ConfirmButton
              label="Tolak"
              question={`Tolak bukti ${e.label}? Bukti perlu diajukan ulang.`}
              busy={busy}
              check={() => checked("rejected")}
              onConfirm={() => void decide("rejected")}
            />
            <button type="button" className={s.plain} onClick={() => show(null)}>Tutup</button>
          </div>
        </form>
      )}
      {panel === "submit" && (
        <form
          method="post"
          className={s.fieldset}
          aria-label={`Ajukan bukti ${e.label}`}
          onSubmit={async (x) => {
            x.preventDefault();
            const f = new FormData(x.currentTarget);
            const file = f.get("file");
            if (!(file instanceof File) || file.size === 0) return setError("Pilih berkas bukti.");
            run("evidence-submit", { obligation: e.obligation, sha256: await sha256Of(file), validUntil: f.get("validUntil") || null }, "diajukan");
          }}
        >
          <div className={s.row2}>
            <div className={s.field}>
              <label className={s.label} htmlFor={`file-${e.obligation}`}>Berkas bukti</label>
              <FileInput id={`file-${e.obligation}`} name="file" accept={`application/pdf,image/png,image/jpeg${e.obligation === "vendor_processor_agreement_template" ? ",text/plain" : ""}`} required autoFocus aria-describedby={`file-help-${e.obligation}`} />
              <p className={s.help} id={`file-help-${e.obligation}`}>{e.obligation === "vendor_processor_agreement_template" ? "Pilih berkas dari Unduh Naskah di Dokumen Klinik, supaya klinik mendapat naskah yang sama." : "PDF, PNG, atau JPG."} Berkas tidak diunggah; hanya sidik digitalnya yang dicatat.</p>
            </div>
            <div className={s.field}>
              <label className={s.label} htmlFor={`until-${e.obligation}`}>Berlaku sampai (opsional)</label>
              <FormDatePicker id={`until-${e.obligation}`} name="validUntil" />
            </div>
          </div>
          <div className={s.actions}>
            <button type="submit" className={s.primary} aria-disabled={busy}>{busy ? "Mengajukan…" : "Ajukan Bukti"}</button>
            <button type="button" className={s.plain} onClick={() => show(null)}>Batal</button>
          </div>
        </form>
      )}
      {!panel && e.sha256 && (
        <Disclosure summary="Detail teknis">
          <p className={s.help}>Sidik digital berkas (SHA-256)</p>
          <p className={s.link}>{e.sha256}</p>
        </Disclosure>
      )}
    </li>
  );
}
