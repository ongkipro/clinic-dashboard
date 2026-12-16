"use client";
// Profil Vendor writers (HYG-AUDIT-2: G-28 UX-34 "Simpan Profil", H-02d residency opinion; A-19 PR-97 vendor-level evidence).
// Platform owner only (the page renders these for that role; the database decides again). Every write is a JSON POST to
// /vendor/api/console/<action>; the database validates each value, writes vendor_profile_changes for profile changes and logs every
// outcome. Files never leave the browser: only their SHA-256 (crypto.subtle) is sent and stored, as the operator writer does.
// No inline style (SEC-21 CSP).
import { useRef, useState } from "react";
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
  obligation: string; label: string; state: "missing" | "submitted" | "approved" | "rejected" | "revoked"; validUntil: string | null;
  sha256: string | null; decidedBy: string | null; current: boolean; mine: boolean; gates: string[];
};

const FIELDS: { key: keyof ProfileValues; label: string; placeholder: string; type?: string }[] = [
  { key: "legal_name", label: "Nama badan usaha", placeholder: "Contoh: PT Klinik Digital Nusantara" },
  { key: "nib", label: "NIB", placeholder: "13 angka" },
  { key: "pse_number", label: "Nomor PSE", placeholder: "Contoh: 012345.01/DJAI.PSE/11/2026" },
  { key: "npwp", label: "NPWP", placeholder: "15 atau 16 angka" },
  { key: "meta_business_id", label: "Meta Business ID", placeholder: "5–25 angka" },
  { key: "website", label: "Situs", placeholder: "https://…", type: "url" },
  { key: "privacy_url", label: "Kebijakan privasi", placeholder: "https://…/privasi", type: "url" },
  { key: "support_email", label: "Email dukungan", placeholder: "Contoh: dukungan@vendor.id", type: "email" },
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
    window.location.replace(u.toString());
  }
  const feedback = error && <p className={s.alert} role="alert">{error}</p>;
  return { busy, run, setError, feedback };
}

const reasonField = (id: string) => (
  <div className={s.field}>
    <label className={s.label} htmlFor={id}>Alasan perubahan</label>
    <input className={s.input} id={id} name="reason" minLength={3} maxLength={500} placeholder="Contoh: Data NIB dari akta terbaru" required />
    <p className={s.help}>Tercatat di riwayat perubahan profil.</p>
  </div>
);

// Simpan Profil: sends only fields that changed or are still placeholders, and the storage list only when it changed.
export function ProfileForm({ values, placeholders, storage }: { values: ProfileValues; placeholders: string[]; storage: Storage[] }) {
  const { busy, run, setError, feedback } = useRun();
  const byKind = new Map(storage.map((l) => [l.kind, l]));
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
        const next = KINDS.map(({ kind }) => ({ kind, provider: v(`${kind}.provider`), region: v(`${kind}.region`), country: v(`${kind}.country`).toUpperCase() }))
          .filter((l) => l.provider || l.region || l.country);
        const same = JSON.stringify(next) === JSON.stringify(storage.map(({ kind, provider, region, country }) => ({ kind, provider, region, country })));
        if (Object.keys(fields).length === 0 && same) return setError("Belum ada perubahan untuk disimpan.");
        run("profile-save", { fields, storage: same ? null : next, reason: v("reason") }, "profil");
      }}
    >
      <h2 id="ubah-profil" className={s.sectionTitle}>Ubah Profil</h2>
      {feedback}
      <fieldset className={s.fieldset}>
        <legend className={s.legend}>Identitas</legend>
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
      </fieldset>
      <fieldset className={s.fieldset}>
        <legend className={s.legend}>Lokasi penyimpanan data</legend>
        <p className={s.help}>Satu lokasi untuk tiap jenis. Kode negara dua huruf, misalnya ID. Mengubah lokasi membuat bukti pendapat hukum perlu diajukan ulang.</p>
        {KINDS.map(({ kind, label }) => (
          <div className={s.row2} key={kind}>
            <div className={s.field}>
              <label className={s.label} htmlFor={`${kind}.provider`}>{label}: penyedia</label>
              <input className={s.input} id={`${kind}.provider`} name={`${kind}.provider`} defaultValue={byKind.get(kind)?.provider ?? ""} placeholder="Contoh: Biznet Gio" maxLength={60} />
            </div>
            <div className={s.field}>
              <label className={s.label} htmlFor={`${kind}.region`}>{label}: region dan negara</label>
              <input className={s.input} id={`${kind}.region`} name={`${kind}.region`} defaultValue={byKind.get(kind)?.region ?? ""} placeholder="Contoh: Jakarta" maxLength={60} />
              <input className={`${s.input} ${s.inputCode}`} aria-label={`${label}: kode negara`} name={`${kind}.country`} defaultValue={byKind.get(kind)?.country ?? ""} placeholder="ID" maxLength={2} />
            </div>
          </div>
        ))}
      </fieldset>
      {reasonField("profile-reason")}
      <div className={s.actions}>
        <button type="submit" className={s.primary} aria-disabled={busy}>{busy ? "Menyimpan…" : "Simpan Profil"}</button>
      </div>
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
        <h2 id="akses-jaringan" className={s.sectionTitle}>Akses Jaringan Konsol</h2>
        <StatusBadge tone={on ? "success" : "neutral"}>{on ? "Dibatasi" : "Tidak dibatasi"}</StatusBadge>
      </div>
      {feedback}
      <p className={s.help}>
        {on
          ? `Konsol hanya bisa dibuka dari ${count} rentang alamat terdaftar.`
          : `Konsol bisa dibuka dari alamat mana pun, tetap dengan verifikasi dua langkah (DEC-042). ${count} rentang alamat terdaftar.`}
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
      <h3 className={s.label}>Rentang alamat terdaftar</h3>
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
export function ResidencyForm() {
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
      <h2 id="catat-pendapat" className={s.sectionTitle}>Catat Pendapat Hukum Lokasi Data</h2>
      {feedback}
      <div className={s.row2}>
        <div className={s.field}>
          <label className={s.label} htmlFor="ro-ref">Nomor referensi</label>
          <input className={s.input} id="ro-ref" name="ref" minLength={3} maxLength={80} placeholder="Contoh: LO/2026/011" required />
        </div>
        <div className={s.field}>
          <label className={s.label} htmlFor="ro-date">Tanggal pendapat</label>
          <input className={s.input} id="ro-date" name="date" type="date" required />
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
        <input className={s.input} id="ro-file" name="file" type="file" accept="application/pdf" required />
        <p className={s.help}>Berkas tidak diunggah; hanya checksum SHA-256 yang dicatat.</p>
      </div>
      {reasonField("ro-reason")}
      <div className={s.actions}>
        <button type="submit" className={s.primary} aria-disabled={busy}>{busy ? "Menyimpan…" : "Catat Pendapat Hukum"}</button>
      </div>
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
// submitted checksum is never sent back as the decider's own.
export function EvidenceRow({ e }: { e: EvidenceView }) {
  const { busy, run, setError, feedback } = useRun();
  const decideForm = useRef<HTMLFormElement>(null);
  // Setujui / Tolak read the same form: the decider's file (its checksum must equal the submitted one) and the reason.
  const decide = async (decision: "approved" | "rejected") => {
    const f = new FormData(decideForm.current ?? undefined);
    const file = f.get("file");
    const reason = String(f.get("reason") ?? "").trim();
    if (!(file instanceof File) || file.size === 0) return setError("Pilih berkas bukti yang Anda periksa.");
    if (decision === "rejected" && reason.length < 3) return setError("Tulis alasan penolakan.");
    run("evidence-decide", { obligation: e.obligation, sha256: await sha256Of(file), decision, reason }, "keputusan");
  };
  const st = e.state === "approved" && !e.current ? { label: "Perlu diajukan ulang", tone: "warning" as StatusTone } : STATE[e.state];
  return (
    <li className={s.card} data-obligation={e.obligation}>
      <div className={s.header}>
        <p className={s.cardTitle}>{e.label}</p>
        <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
      </div>
      {feedback}
      <dl className={s.pairs}>
        <div><dt>Berlaku sampai</dt><dd>{e.validUntil ?? "Tanpa batas"}</dd></div>
        <div><dt>Diputuskan oleh</dt><dd>{e.decidedBy ?? "—"}</dd></div>
        <div><dt>Checksum</dt><dd className={s.link}>{e.sha256 ?? "—"}</dd></div>
      </dl>
      {e.state === "submitted" && !e.mine && (
        <form
          method="post"
          ref={decideForm}
          className={s.fieldset}
          // Round 2 (REVIEW-W12 m1): Enter in the reason field never decides; both decisions are two-step buttons below.
          onSubmit={(x) => x.preventDefault()}
        >
          <div className={s.field}>
            <label className={s.label} htmlFor={`check-${e.obligation}`}>Berkas yang Anda periksa</label>
            <input className={s.input} id={`check-${e.obligation}`} name="file" type="file" accept="application/pdf,image/png,image/jpeg" required />
            <p className={s.help}>Pilih dokumen yang sama dengan yang diajukan. Berkas yang berbeda ditolak.</p>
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
              check={() => {
                const file = new FormData(decideForm.current ?? undefined).get("file");
                return !(file instanceof File) || file.size === 0 ? (setError("Pilih berkas bukti yang Anda periksa."), false) : true;
              }}
              onConfirm={() => void decide("approved")}
            />
            {/* HYG-AUDIT-50: a rejection is final, so it asks first (as Cabut Bukti); the confirm re-reads the form. */}
            <ConfirmButton
              label="Tolak"
              question={`Tolak bukti ${e.label}? Bukti perlu diajukan ulang.`}
              busy={busy}
              check={() => {
                const f = new FormData(decideForm.current ?? undefined);
                const file = f.get("file");
                if (!(file instanceof File) || file.size === 0) return (setError("Pilih berkas bukti yang Anda periksa."), false);
                if (String(f.get("reason") ?? "").trim().length < 3) return (setError("Tulis alasan penolakan."), false);
                return true;
              }}
              onConfirm={() => void decide("rejected")}
            />
          </div>
        </form>
      )}
      {e.state === "submitted" && e.mine && <p className={s.boxMuted}>Menunggu persetujuan Pemilik Platform lain.</p>}
      {e.state === "approved" && (
        <ConfirmButton
          label="Cabut Bukti"
          question={`Cabut bukti ${e.label}? Fitur yang memerlukannya langsung terkunci.`}
          busy={busy}
          onConfirm={() => run("evidence-decide", { obligation: e.obligation, sha256: e.sha256, decision: "revoked", reason: "Dicabut Pemilik Platform" }, "dicabut")}
        />
      )}
      <form
        method="post"
        className={s.fieldset}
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
            <input className={s.input} id={`file-${e.obligation}`} name="file" type="file" accept="application/pdf,image/png,image/jpeg" required />
          </div>
          <div className={s.field}>
            <label className={s.label} htmlFor={`until-${e.obligation}`}>Berlaku sampai (opsional)</label>
            <input className={s.input} id={`until-${e.obligation}`} name="validUntil" type="date" />
          </div>
        </div>
        <button type="submit" className={s.plain} aria-disabled={busy}>{e.state === "missing" ? "Ajukan Bukti" : "Ajukan Ulang"}</button>
      </form>
    </li>
  );
}
