"use client";
// Profil Vendor writers (HYG-AUDIT-2: G-28 UX-34 "Simpan Profil", H-02d residency opinion; A-19 PR-97 vendor-level evidence).
// Platform owner only (the page renders these for that role; the database decides again). Every write is a JSON POST to
// /vendor/api/console/<action>; the database validates each value, writes vendor_profile_changes for profile changes and logs every
// outcome. Files never leave the browser: only their SHA-256 (crypto.subtle) is sent and stored, as the operator writer does.
// No inline style (SEC-21 CSP).
import Link from "next/link";
import { useRef, useState } from "react";
import { FormFoot, FormRow, FormSection } from "../../../components/templates/form-page";
import { Button, buttonVariants } from "../../../components/ui/button";
import { FormDatePicker } from "../../../components/ui/form-date";
import { Disclosure } from "../../../components/ui/disclosure";
import { FileInput } from "../../../components/ui/file-input";
import { FormInput } from "../../../components/ui/form-input";
import { FIELD_HINT } from "../../../components/ui/form-styles";
import { NativeSelect } from "../../../components/ui/native-select";
import { Notice } from "../../../components/ui/notice";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { ConfirmButton } from "../_lib/confirm-button";
import { post } from "../_lib/post";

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

const FIELDS: { key: keyof ProfileValues; label: string; placeholder: string; type?: "url" | "email" | "tel" }[] = [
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
  const feedback = error ? <Notice tone="danger">{error}</Notice> : null;
  return { busy, run, setError, feedback };
}

const ACTIONS = "flex min-w-0 flex-wrap items-center gap-2";

const reasonField = (id: string, example: string) => (
  <FormRow label="Alasan perubahan" htmlFor={id} help="Tercatat di riwayat perubahan profil.">
    <FormInput id={id} name="reason" minLength={3} maxLength={500} placeholder={example} required />
  </FormRow>
);

// The end of a form opened with ?ubah=: the save button and the way back to the facts.
const formFoot = (label: string, busy: boolean, cancel: string) => (
  <FormFoot>
    <Link prefetch={false} href={cancel} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Batal</Link>
    <Button type="submit" aria-disabled={busy} aria-busy={busy}>{busy ? "Menyimpan…" : label}</Button>
  </FormFoot>
);

// Simpan Profil: sends only fields that changed or are still placeholders.
export function ProfileForm({ values, placeholders, cancel }: { values: ProfileValues; placeholders: string[]; cancel: string }) {
  const { busy, run, setError, feedback } = useRun();
  return (
    <form
      method="post"
      aria-label="Ubah identitas"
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
      <FormSection title="Ubah identitas" foot={formFoot("Simpan Profil", busy, cancel)}>
        {FIELDS.map((x) => (
          <FormRow key={x.key} label={x.label} htmlFor={`p-${x.key}`} help={placeholders.includes(x.key) && `Masih contoh: ${values[x.key]}`}>
            <FormInput
              id={`p-${x.key}`}
              name={x.key}
              type={x.type ?? "text"}
              defaultValue={placeholders.includes(x.key) ? "" : values[x.key]}
              placeholder={x.placeholder}
              maxLength={200}
              required
            />
          </FormRow>
        ))}
        {reasonField("profile-reason", "Contoh: Data NIB dari akta terbaru")}
        {feedback && <div>{feedback}</div>}
      </FormSection>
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
const STORAGE_COLS = "grid-cols-[minmax(0,1fr)_5rem] @min-[30rem]:grid-cols-[9rem_minmax(0,1fr)_minmax(0,1fr)_4.5rem]";
export function StorageForm({ storage, cancel }: { storage: Storage[]; cancel: string }) {
  const { busy, run, setError, feedback } = useRun();
  const byKind = new Map(storage.map((l) => [l.kind, l]));
  return (
    <form
      method="post"
      aria-label="Ubah lokasi penyimpanan data"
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
      <FormSection
        title="Ubah lokasi penyimpanan data"
        description="Satu lokasi untuk tiap jenis. Negara ditulis dua huruf, misalnya ID. Bukti pendapat hukum perlu diajukan ulang setelah lokasi berubah."
        foot={formFoot("Simpan Lokasi", busy, cancel)}
      >
        <div className="grid min-w-0 gap-4 @min-[30rem]:gap-2">
          <div className={`hidden gap-3 text-xs font-semibold text-muted-foreground @min-[30rem]:grid ${STORAGE_COLS}`} aria-hidden="true">
            <span>Jenis</span>
            {STORAGE_FIELDS.map((x) => <span key={x.name}>{x.label}</span>)}
          </div>
          {KINDS.map(({ kind, label }) => (
            <div key={kind} role="group" aria-label={label} className={`grid min-w-0 items-center gap-x-3 gap-y-2 ${STORAGE_COLS}`}>
              <p className="col-span-2 m-0 text-sm font-semibold @min-[30rem]:col-span-1 @min-[30rem]:font-medium">{label}</p>
              {STORAGE_FIELDS.map((x) => (
                <div className={`grid min-w-0 content-start gap-1.5 ${x.name === "provider" ? "col-span-2 @min-[30rem]:col-span-1" : ""}`} key={x.name}>
                  <label className="text-sm @min-[30rem]:sr-only" htmlFor={`${kind}.${x.name}`}>
                    <span className="sr-only">{label}: </span>
                    {x.label}
                  </label>
                  <FormInput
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
        {feedback && <div>{feedback}</div>}
      </FormSection>
    </form>
  );
}

// A-01 DEC-042: the console IP allowlist enforcement switch (off by default). Turning it on is refused unless the caller's own
// address is listed.
export function IpEnforcementForm({ on, count }: { on: boolean; count: number }) {
  const { busy, run, feedback } = useRun();
  return (
    <FormSection
      id="akses-jaringan"
      title="Akses jaringan konsol"
      description={on
        ? `Konsol hanya bisa dibuka dari ${count} rentang alamat terdaftar.`
        : `Konsol bisa dibuka dari alamat mana pun, tetap dengan verifikasi dua langkah. ${count} rentang alamat terdaftar.`}
      action={<StatusBadge tone={on ? "success" : "neutral"}>{on ? "Dibatasi" : "Tidak dibatasi"}</StatusBadge>}
    >
      <Disclosure summary={on ? "Matikan pembatasan jaringan" : "Aktifkan pembatasan jaringan"} tone={on ? "danger" : "link"}>
        <form
          method="post"
          className="mt-2 grid min-w-0 gap-4"
          aria-label="Akses jaringan konsol"
          onSubmit={(e) => {
            e.preventDefault();
            run("ip-enforcement-set", { on: !on, reason: String(new FormData(e.currentTarget).get("reason") ?? "").trim() }, "jaringan");
          }}
        >
          <FormRow label="Alasan" htmlFor="ip-reason">
            <FormInput id="ip-reason" name="reason" minLength={10} maxLength={500} placeholder="Contoh: Kantor memakai alamat tetap mulai bulan ini" required />
          </FormRow>
          {feedback}
          <FormFoot>
            <Button type="submit" variant={on ? "destructive" : "default"} aria-disabled={busy} aria-busy={busy}>{on ? "Matikan Pembatasan" : "Aktifkan Pembatasan"}</Button>
          </FormFoot>
        </form>
      </Disclosure>
    </FormSection>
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
    <FormSection id="rentang" title="Rentang alamat terdaftar">
      {ranges.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">{on ? "Belum ada rentang. Konsol menolak semua alamat." : "Belum ada rentang alamat terdaftar."}</p>
      ) : (
        <ul className="m-0 grid min-w-0 list-none gap-4 p-0" aria-label="Rentang alamat terdaftar">
          {ranges.map((r) => (
            <li key={r.cidr} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div className="grid min-w-0 flex-[1_1_14rem] gap-0.5">
                <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-sm font-medium"><span className="tabular min-w-0 [overflow-wrap:anywhere]">{r.cidr}</span>{r.mine && <StatusBadge tone="success">Alamat Anda saat ini</StatusBadge>}</p>
                <p className={FIELD_HINT}>{r.label}</p>
              </div>
              <ConfirmButton
                label="Hapus Rentang"
                dialog
                question={`Hapus rentang ${r.cidr} (${r.label})?${on ? " Alamat di rentang ini tidak bisa membuka konsol lagi." : ""}`}
                busy={busy}
                onConfirm={() => run("ip-allowlist-set", { cidr: r.cidr, label: r.label, add: false }, "rentang_hapus")}
              />
            </li>
          ))}
        </ul>
      )}
      {feedback && <div>{feedback}</div>}
      <Disclosure summary="Tambah rentang alamat">
        <form
          method="post"
          className="mt-2 grid min-w-0 gap-4"
          aria-label="Tambah rentang alamat"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            run("ip-allowlist-set", { cidr: String(f.get("cidr") ?? "").trim(), label: String(f.get("label") ?? "").trim(), add: true }, "rentang");
          }}
        >
          <FormRow label="Rentang alamat (CIDR)" htmlFor="ip-cidr" help="Paling luas /16 untuk IPv4 atau /32 untuk IPv6.">
            <FormInput id="ip-cidr" name="cidr" required maxLength={49} pattern={CIDR} title="Contoh: 203.0.113.0/24" placeholder="Contoh: 203.0.113.0/24" autoComplete="off" />
          </FormRow>
          <FormRow label="Nama rentang" htmlFor="ip-label">
            <FormInput id="ip-label" name="label" required minLength={2} maxLength={80} placeholder="Contoh: Kantor Jakarta" autoComplete="off" />
          </FormRow>
          <FormFoot><Button type="submit" variant="outline" aria-disabled={busy} aria-busy={busy}>Tambah Rentang</Button></FormFoot>
        </form>
      </Disclosure>
    </FormSection>
  );
}

// H-02d: Pemilik Platform records the written opinion; the file's SHA-256 is computed here and the file stays with the vendor.
export function ResidencyForm({ cancel }: { cancel: string }) {
  const { busy, run, setError, feedback } = useRun();
  return (
    <form
      method="post"
      aria-label="Catat pendapat hukum lokasi data"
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
      <FormSection title="Catat pendapat hukum lokasi data" foot={formFoot("Catat Pendapat Hukum", busy, cancel)}>
        <FormRow label="Nomor referensi" htmlFor="ro-ref">
          <FormInput id="ro-ref" name="ref" minLength={3} maxLength={80} placeholder="Contoh: LO/2026/011" required />
        </FormRow>
        <FormRow label="Tanggal pendapat" htmlFor="ro-date">
          <FormDatePicker id="ro-date" name="date" required />
        </FormRow>
        <FormRow label="Kesimpulan" htmlFor="ro-outcome">
          <NativeSelect id="ro-outcome" name="outcome" defaultValue="positive">
            <option value="positive">Positif</option>
            <option value="negative">Negatif</option>
            <option value="inconclusive">Tidak tegas</option>
          </NativeSelect>
        </FormRow>
        <FormRow label="Berkas pendapat hukum" htmlFor="ro-file" help={<span id="ro-file-help">Berkas tidak diunggah; hanya sidik digitalnya yang dicatat.</span>}>
          <FileInput id="ro-file" name="file" accept="application/pdf" required aria-describedby="ro-file-help" />
        </FormRow>
        {reasonField("ro-reason", "Contoh: Pendapat hukum terbaru diterima")}
        {feedback && <div>{feedback}</div>}
      </FormSection>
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
    <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0" aria-label="Bukti kepatuhan">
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
    <li className="grid min-w-0 gap-3 py-4 first:pt-0 last:pb-0" data-obligation={e.obligation}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="grid min-w-0 flex-1 basis-40 justify-items-start gap-1">
          <p className="m-0 text-sm font-medium text-foreground [overflow-wrap:anywhere]">{e.label}</p>
          <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
          {e.state !== "missing" && (
            <p className={FIELD_HINT}>
              {e.until ? `Berlaku sampai ${e.until}` : "Berlaku tanpa batas waktu"}
              {e.decidedBy && !waiting ? ` · diputuskan oleh ${e.decidedBy}` : ""}
            </p>
          )}
          {waiting && e.mine && <p className={FIELD_HINT}>Menunggu persetujuan Pemilik Platform lain.</p>}
        </div>
        {!panel && (
          <div className={ACTIONS}>
            {waiting && !e.mine && (
              <Button type="button" variant="outline" autoFocus={back === "decide"} onClick={() => show("decide")}>Periksa Bukti</Button>
            )}
            <Button type="button" variant="outline" autoFocus={back === "submit"} onClick={() => show("submit")}>{e.state === "missing" ? "Ajukan Bukti" : "Ajukan Ulang"}</Button>
            {e.state === "approved" && (
              <ConfirmButton
                label="Cabut Bukti"
                dialog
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
          className="grid min-w-0 gap-4"
          aria-label={`Periksa bukti ${e.label}`}
          // Round 2 (REVIEW-W12 m1): Enter in the reason field never decides; both decisions are two-step buttons below.
          onSubmit={(x) => x.preventDefault()}
        >
          <FormRow label="Berkas yang Anda periksa" htmlFor={`check-${e.obligation}`} help={<span id={`check-help-${e.obligation}`}>Pilih dokumen yang sama dengan yang diajukan. Berkas yang berbeda ditolak.</span>}>
            <FileInput id={`check-${e.obligation}`} name="file" accept="application/pdf,image/png,image/jpeg" required autoFocus aria-describedby={`check-help-${e.obligation}`} />
          </FormRow>
          <FormRow label="Alasan (wajib untuk Tolak)" htmlFor={`why-${e.obligation}`}>
            <FormInput id={`why-${e.obligation}`} name="reason" maxLength={500} placeholder="Tulis alasan keputusan" />
          </FormRow>
          <div className={ACTIONS}>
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
            <Button type="button" variant="outline" onClick={() => show(null)}>Tutup</Button>
          </div>
        </form>
      )}
      {panel === "submit" && (
        <form
          method="post"
          className="grid min-w-0 gap-4"
          aria-label={`Ajukan bukti ${e.label}`}
          onSubmit={async (x) => {
            x.preventDefault();
            const f = new FormData(x.currentTarget);
            const file = f.get("file");
            if (!(file instanceof File) || file.size === 0) return setError("Pilih berkas bukti.");
            run("evidence-submit", { obligation: e.obligation, sha256: await sha256Of(file), validUntil: f.get("validUntil") || null }, "diajukan");
          }}
        >
          <FormRow
            label="Berkas bukti"
            htmlFor={`file-${e.obligation}`}
            help={<span id={`file-help-${e.obligation}`}>{e.obligation === "vendor_processor_agreement_template" ? "Pilih berkas dari Unduh Naskah di Dokumen Klinik, supaya klinik mendapat naskah yang sama." : "PDF, PNG, atau JPG."} Berkas tidak diunggah; hanya sidik digitalnya yang dicatat.</span>}
          >
            <FileInput id={`file-${e.obligation}`} name="file" accept={`application/pdf,image/png,image/jpeg${e.obligation === "vendor_processor_agreement_template" ? ",text/plain" : ""}`} required autoFocus aria-describedby={`file-help-${e.obligation}`} />
          </FormRow>
          <FormRow label="Berlaku sampai (opsional)" htmlFor={`until-${e.obligation}`}>
            <FormDatePicker id={`until-${e.obligation}`} name="validUntil" />
          </FormRow>
          <FormFoot>
            <Button type="button" variant="outline" onClick={() => show(null)}>Batal</Button>
            <Button type="submit" aria-disabled={busy} aria-busy={busy}>{busy ? "Mengajukan…" : "Ajukan Bukti"}</Button>
          </FormFoot>
        </form>
      )}
      {!panel && e.sha256 && (
        <Disclosure summary="Detail teknis">
          <p className={FIELD_HINT}>Sidik digital berkas (SHA-256)</p>
          <p className="m-0 mt-1 rounded-md border border-border bg-muted/40 px-3 py-2.5 font-mono text-[0.8125rem] break-all select-all">{e.sha256}</p>
        </Disclosure>
      )}
    </li>
  );
}
