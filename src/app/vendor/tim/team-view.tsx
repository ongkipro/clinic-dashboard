"use client";
// Tim Vendor body: members (table at regular width, cards at compact), open invitations,
// and the Undang form. Writes go to the console JSON route; the database decides again.
import { useState } from "react";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { ConfirmButton } from "../_lib/confirm-button";
import { post } from "../_lib/post";
import { VENDOR_ROLE_LABEL } from "../_lib/shell";
import type { VendorRole } from "../_lib/server";
import s from "../_lib/console.module.css";

type Member = { id: string; name: string; email: string; state: "active" | "suspended" | "exited"; totp: boolean; roles: VendorRole[] };
type Invitation = { id: string; name: string; email: string; roles: VendorRole[]; invited_by: string; expires: string };

const ROLES: VendorRole[] = ["platform_owner", "onboarding", "support", "vendor_finance", "vendor_auditor"];
const STATE: Record<Member["state"], { label: string; tone: StatusTone }> = {
  active: { label: "Aktif", tone: "success" },
  suspended: { label: "Nonaktif", tone: "neutral" },
  exited: { label: "Keluar", tone: "neutral" },
};
const roleList = (roles: VendorRole[]) => roles.map((r) => VENDOR_ROLE_LABEL[r]).join(", ");
// What each role may do (IAM-10, 19 §3), one line under its checkbox.
const ROLE_HELP: Record<VendorRole, string> = {
  platform_owner: "Kendali penuh: Tim Vendor, Profil Vendor, templat, menyetujui undangan Owner dan pengajuan tagihan.",
  onboarding: "Membuat tenant, mengisi ceklis onboarding dan sesi dukungan.",
  support: "Integrasi, Kesehatan Platform dan sesi dukungan dengan persetujuan Owner klinik.",
  vendor_finance: "Mengajukan perubahan biaya dan pembebasan tagihan server.",
  vendor_auditor: "Membaca tagihan server dan audit vendor; tidak dapat mengubah apa pun.",
};
// UI-3: the authenticator state is a badge (a missing authenticator is a security gap, not plain text).
const Totp = ({ on }: { on: boolean }) => (on ? <StatusBadge tone="success">Terpasang</StatusBadge> : <StatusBadge tone="warning">Belum dipasang</StatusBadge>);

export function TeamView({ me, staff, invitations, done }: { me: string; staff: Member[]; invitations: Invitation[]; done?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [link, setLink] = useState<{ url: string; email: string }>();
  // HYG-AUDIT-50 Ubah Peran: one member's role editor at a time; the confirm names the new list and re-reads it.
  const [editing, setEditing] = useState<{ id: string; roles: VendorRole[] } | null>(null);

  async function run(action: string, body: unknown, after?: (d: Record<string, unknown>) => void) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const r = await post(action, body);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    if (after) after(r.data);
    else window.location.reload();
  }

  // Ubah Peran (platform owner; never self or an exited member; the database keeps one active platform owner and logs each role
  // added or removed in Audit Vendor).
  const roleEditor = (m: Member) => {
    if (m.id === me || m.state === "exited") return null;
    if (editing?.id !== m.id) {
      return (
        <button type="button" className={s.plain} aria-disabled={busy} onClick={() => { setError(undefined); setEditing({ id: m.id, roles: m.roles }); }}>
          Ubah Peran
        </button>
      );
    }
    const picked = editing.roles;
    const same = picked.length === m.roles.length && picked.every((r) => m.roles.includes(r));
    return (
      <fieldset className={s.fieldset}>
        <legend className={s.label}>Peran {m.name}</legend>
        {ROLES.map((r) => (
          <label key={r} className={s.check}>
            <input
              type="checkbox"
              checked={picked.includes(r)}
              onChange={(e) => setEditing({ id: m.id, roles: e.target.checked ? ROLES.filter((x) => x === r || picked.includes(x)) : picked.filter((x) => x !== r) })}
            />
            {VENDOR_ROLE_LABEL[r]}
          </label>
        ))}
        <div className={s.actions}>
          <button type="button" className={s.plain} onClick={() => setEditing(null)}>Batal</button>
          <ConfirmButton
            label="Simpan Peran"
            tone="plain"
            question={`Ubah peran ${m.name} menjadi ${roleList(picked) || "—"}? Berlaku di halaman berikutnya yang dibuka ${m.name} dan tercatat di Audit Vendor.`}
            busy={busy}
            check={() => (picked.length === 0 ? (setError("Pilih minimal satu peran."), false) : same ? (setError("Peran belum diubah."), false) : true)}
            onConfirm={() => run("staff-roles", { staffId: m.id, roles: picked, expectedRoles: m.roles }, () => window.location.replace("/vendor/tim?ok=peran"))}
          />
        </div>
      </fieldset>
    );
  };

  const action = (m: Member) =>
    m.id === me || m.state === "exited" ? null : m.state === "active" ? (
      <ConfirmButton
        label="Nonaktifkan"
        question={`Nonaktifkan ${m.name}? ${m.name} tidak bisa masuk ke Konsol Vendor sampai diaktifkan kembali.`}
        busy={busy}
        onConfirm={() => run("staff-state", { staffId: m.id, state: "suspended" })}
      />
    ) : (
      <button type="button" className={s.plain} aria-disabled={busy} onClick={() => run("staff-state", { staffId: m.id, state: "active" })}>
        Aktifkan Kembali
      </button>
    );

  return (
    <>
      {error && (
        <p className={s.alert} role="alert">
          {error}
        </p>
      )}
      {done && !error && (
        <p className={s.notice} role="status">
          {done}
        </p>
      )}
      {link && (
        <div className={s.box}>
          <p className={s.notice} role="status">
            Undangan dibuat. Kirim tautan ini ke {link.email}. Tautan hanya tampil sekali dan berlaku 7 hari.
          </p>
          <p className={s.link} aria-label="Tautan undangan Tim Vendor">
            {link.url}
          </p>
          <div className={s.actions}>
            <button type="button" className={s.plain} onClick={() => navigator.clipboard?.writeText(link.url)}>
              Salin Tautan
            </button>
            <button type="button" className={s.plain} onClick={() => window.location.reload()}>
              Selesai
            </button>
          </div>
        </div>
      )}
      <section className={s.section} aria-labelledby="anggota">
        <h2 id="anggota" className={s.sectionTitle}>
          Anggota
        </h2>
        <div className={s.tableWrap} role="region" aria-label="Anggota Tim Vendor" tabIndex={0}>
          <table className={s.table}>
            <caption className="sr-only">Anggota Tim Vendor</caption>
            <thead>
              <tr>
                <th scope="col">Nama</th>
                <th scope="col">Peran</th>
                <th scope="col">Autentikator</th>
                <th scope="col">Status</th>
                <th scope="col">Tindakan</th>
              </tr>
            </thead>
            <tbody>
              {staff.map((m) => (
                <tr key={m.id}>
                  <th scope="row">
                    {m.name}
                    {m.id === me && " (Anda)"}
                    <br />
                    <span className={s.help}>{m.email}</span>
                  </th>
                  <td>{roleList(m.roles)}</td>
                  <td><Totp on={m.totp} /></td>
                  <td>
                    <StatusBadge tone={STATE[m.state].tone}>{STATE[m.state].label}</StatusBadge>
                  </td>
                  <td>
                    <div className={s.actions}>
                      {action(m)}
                      {roleEditor(m)}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className={s.cards} aria-label="Anggota Tim Vendor">
          {staff.map((m) => (
            <li key={m.id} className={s.card}>
              <p className={s.cardTitle}>
                {m.name}
                {m.id === me && " (Anda)"}
              </p>
              <p className={s.help}>{m.email}</p>
              <dl className={s.pairs}>
                <div>
                  <dt>Peran</dt>
                  <dd>{roleList(m.roles)}</dd>
                </div>
                <div>
                  <dt>Autentikator</dt>
                  <dd><Totp on={m.totp} /></dd>
                </div>
                <div>
                  <dt>Status</dt>
                  <dd>
                    <StatusBadge tone={STATE[m.state].tone}>{STATE[m.state].label}</StatusBadge>
                  </dd>
                </div>
              </dl>
              <div className={s.actions}>
                {action(m)}
                {roleEditor(m)}
              </div>
            </li>
          ))}
        </ul>
      </section>
      {invitations.length > 0 && (
        <section className={s.section} aria-labelledby="undangan">
          <h2 id="undangan" className={s.sectionTitle}>
            Undangan Terbuka
          </h2>
          <ul className={s.cards + " " + s.cardsAlways} aria-label="Undangan terbuka">
            {invitations.map((i) => (
              <li key={i.id} className={s.card}>
                <p className={s.cardTitle}>{i.name}</p>
                <p className={s.help}>
                  {i.email} · {roleList(i.roles)} · oleh {i.invited_by} · berlaku sampai {i.expires}
                </p>
                <ConfirmButton
                  label="Batalkan Undangan"
                  question={`Batalkan undangan untuk ${i.name}? Tautan yang sudah dikirim tidak berlaku lagi.`}
                  busy={busy}
                  onConfirm={() => run("staff-invite-cancel", { invitationId: i.id })}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className={`${s.section} ${s.narrow}`} aria-labelledby="undang">
        <h2 id="undang" className={s.sectionTitle}>
          Undang Anggota
        </h2>
        <form
          method="post"
          className={s.form}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const roles = f.getAll("roles").map(String);
            if (roles.length === 0) return setError("Pilih minimal satu peran.");
            const email = String(f.get("email") ?? "").trim();
            run("staff-invite", { name: String(f.get("name") ?? "").trim(), email, roles }, (d) => setLink({ url: String(d.link), email }));
          }}
        >
          <div className={s.field}>
            <label className={s.label} htmlFor="name">
              Nama lengkap
            </label>
            <input className={s.input} id="name" name="name" maxLength={120} placeholder="Masukkan nama lengkap" required autoComplete="off" />
          </div>
          <div className={s.field}>
            <label className={s.label} htmlFor="email">
              Email
            </label>
            <input className={s.input} id="email" name="email" type="email" maxLength={254} placeholder="Contoh: nama@platform.id" required autoComplete="off" />
            <p className={s.help}>Undangan hanya bisa diterima dengan email ini.</p>
          </div>
          <fieldset className={s.fieldset}>
            <legend className={s.label}>Peran</legend>
            {ROLES.map((r) => (
              <div key={r} className={s.field}>
                <label className={s.check}>
                  <input type="checkbox" name="roles" value={r} aria-describedby={`peran-${r}`} />
                  {VENDOR_ROLE_LABEL[r]}
                </label>
                <p className={s.help} id={`peran-${r}`}>{ROLE_HELP[r]}</p>
              </div>
            ))}
            <p className={s.help}>Peran anggota dapat diubah nanti dengan Ubah Peran.</p>
          </fieldset>
          <button type="submit" className={s.primary} aria-disabled={busy}>
            {busy ? "Membuat…" : "Buat Undangan"}
          </button>
        </form>
      </section>
    </>
  );
}
