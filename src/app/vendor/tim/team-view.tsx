"use client";
// Tim Vendor body: members (table at regular width, rows at compact) with a "..." menu each, open invitations,
// and the Undang form behind "Undang Anggota". Writes go to the console JSON route; the database decides again.
import { Ban, KeyRound, RotateCcw, ShieldCheck, UserCog, UserPlus } from "lucide-react";
import Link from "next/link";
import { Fragment, useState } from "react";
import type { TeamMember } from "../../../modules/vendor/team/team";
import { AT, UntilTier } from "../../../components/templates/data-table";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { inviteMessage } from "../../../lib/invite-message";
import { Address } from "../_lib/address";
import { ConfirmButton } from "../_lib/confirm-button";
import { LinkBox } from "../_lib/link-box";
import { post } from "../_lib/post";
import { RowMenu } from "../_lib/row-menu";
import { VENDOR_ROLE_LABEL } from "../_lib/roles";
import { REVIEW_EVERY_DAYS, UNUSED_DAYS } from "./model";
import type { VendorRole } from "../_lib/server";
import { initialsOf } from "../_lib/initials";
import s from "../_lib/console.module.css";

// `seen`, `reviewed`: what the page wrote for the last use and the last confirmation; `unused`: no use for 45 days.
export type Member = TeamMember & { seen: string; unused: boolean; reviewed: string };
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
  platform_owner: "Kendali penuh: tim, profil perusahaan, dokumen situs, menyetujui undangan Owner dan pengajuan tagihan.",
  onboarding: "Menambahkan klinik, mengisi ceklis penyiapan dan sesi dukungan.",
  support: "Integrasi, kesehatan sistem, gangguan dan pengumuman, serta sesi dukungan dengan persetujuan Owner klinik.",
  vendor_finance: "Menerbitkan tagihan server, mencatat transfer, mengajukan perubahan biaya dan pembebasan.",
  vendor_auditor: "Membaca tagihan server dan catatan aktivitas; tidak dapat mengubah apa pun.",
};
// UI-3: the authenticator state is a badge (a missing authenticator is a security gap, not plain text).
const Totp = ({ on }: { on: boolean }) => (on ? <StatusBadge tone="success">Terpasang</StatusBadge> : <StatusBadge tone="warning">Belum dipasang</StatusBadge>);
// The table has no column for the usual state: a badge beside the name only when a member is Nonaktif or Keluar.

// The one message place is above the forms: bring it into view when it appears (a long form or list pushes it off a phone's screen).
const intoView = (el: HTMLElement | null) => {
  el?.scrollIntoView({ block: "center" });
};

export function TeamView({ me, staff, invitations, done }: { me: string; staff: Member[]; invitations: Invitation[]; done?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [roleError, setRoleError] = useState<string>(); // shown inside the open role editor
  const [link, setLink] = useState<{ url: string; name: string; email: string }>();
  const waiting = invitations.filter((i) => i.email !== link?.email); // the one whose new link stands above is not repeated below
  const [inviting, setInviting] = useState(false);
  // What a cancelled form was opened from ("invite" or a member id): that button gets the focus back.
  const [back, setBack] = useState<string>();
  // HYG-AUDIT-50 Ubah Peran: one member's role editor at a time; the confirm names the new list and re-reads it.
  const [editing, setEditing] = useState<{ id: string; roles: VendorRole[] } | null>(null);
  const [stopping, setStopping] = useState<string | null>(null); // the member whose Nonaktifkan question is open
  const [reviewing, setReviewing] = useState<string | null>(null); // the member whose Periksa Akses question is open

  async function run(action: string, body: unknown, after?: (d: Record<string, unknown>) => void, fail = setError) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    setRoleError(undefined);
    const r = await post(action, body);
    setBusy(false);
    if (!r.ok) return fail(r.message);
    if (after) after(r.data);
    else window.location.reload();
  }

  // Ubah Peran (platform owner; never self or an exited member; the database keeps one active platform owner and logs each role
  // added or removed in Catatan Aktivitas).
  const roleEditor = (m: Member) => {
    if (editing?.id !== m.id) return null;
    const picked = editing.roles;
    const same = picked.length === m.roles.length && picked.every((r) => m.roles.includes(r));
    return (
      <fieldset className={s.fieldset}>
        <legend className={s.label}>Peran {m.name}</legend>
        <div className="grid">
          {ROLES.map((r, i) => (
            <label key={r} className={s.check}>
              <input
                type="checkbox"
                autoFocus={i === 0}
                checked={picked.includes(r)}
                onChange={(e) => setEditing({ id: m.id, roles: e.target.checked ? ROLES.filter((x) => x === r || picked.includes(x)) : picked.filter((x) => x !== r) })}
              />
              {VENDOR_ROLE_LABEL[r]}
            </label>
          ))}
        </div>
        {roleError && <p className={s.alert} role="alert">{roleError}</p>}
        <div className={s.actions}>
          <button type="button" className={s.plain} onClick={() => { setRoleError(undefined); setBack(m.id); setEditing(null); }}>Batal</button>
          <ConfirmButton
            label="Simpan Peran"
            tone="plain"
            question={`Ubah peran ${m.name} menjadi ${roleList(picked)}? Berlaku di halaman berikutnya yang dibuka ${m.name} dan tercatat di Catatan Aktivitas.`}
            busy={busy}
            check={() => (picked.length === 0 ? (setRoleError("Pilih minimal satu peran."), false) : same ? (setRoleError("Peran belum diubah."), false) : (setRoleError(undefined), true))}
            onConfirm={() => run("staff-roles", { staffId: m.id, roles: picked, expectedRoles: m.roles }, () => window.location.replace("/vendor/tim?ok=peran"), setRoleError)}
          />
        </div>
      </fieldset>
    );
  };

  // What a row's menu opened, under the row at its full width.
  const panel = (m: Member) =>
    stopping === m.id ? (
      <ConfirmButton
        label="Nonaktifkan"
        question={`Nonaktifkan ${m.name}? ${m.name} tidak bisa masuk ke konsol ini sampai diaktifkan kembali.`}
        busy={busy}
        startAsking
        onCancel={() => { setBack(m.id); setStopping(null); }}
        onConfirm={() => { setBack(m.id); setStopping(null); run("staff-state", { staffId: m.id, state: "suspended" }); }}
      />
    ) : reviewing === m.id ? (
      <ConfirmButton
        label="Akses Masih Diperlukan"
        tone="primary"
        question={`Akses ${m.name} sebagai ${roleList(m.roles)} masih diperlukan? Terakhir dipakai: ${m.seen}. Bila tidak, tekan Batal lalu ubah perannya atau nonaktifkan.`}
        busy={busy}
        startAsking
        onCancel={() => { setBack(m.id); setReviewing(null); }}
        onConfirm={() => { setReviewing(null); run("staff-review", { staffId: m.id, expectedRoles: m.roles }, () => window.location.replace("/vendor/tim?ok=akses")); }}
      />
    ) : (
      roleEditor(m)
    );

  // Never for oneself or a member who left, and gone while its panel is open: Nonaktifkan next to Simpan Peran is one slip away.
  const menu = (m: Member) =>
    m.id === me || m.state === "exited" || editing?.id === m.id || stopping === m.id || reviewing === m.id ? null : (
      <RowMenu label={`Aksi untuk ${m.name}`} autoFocus={back === m.id}>
        {m.state === "active" && (
          <button type="button" className={s.popupRow} aria-disabled={busy} onClick={() => { if (busy) return; setBack(undefined); setEditing(null); setStopping(null); setReviewing(m.id); }}>
            <ShieldCheck aria-hidden="true" />
            Periksa Akses
          </button>
        )}
        <button type="button" className={s.popupRow} aria-disabled={busy} onClick={() => { if (busy) return; setRoleError(undefined); setBack(undefined); setStopping(null); setReviewing(null); setEditing({ id: m.id, roles: m.roles }); }}>
          <UserCog aria-hidden="true" />
          Ubah Peran
        </button>
        {m.state === "active" && (
          <Link prefetch={false} className={s.popupRow} href={`/vendor/pemulihan/ajukan?klinik=tim&orang=${m.id}`}>
            <KeyRound aria-hidden="true" />
            Pulihkan Akses
          </Link>
        )}
        {m.state === "active" ? (
          <button type="button" className={`${s.popupRow} ${s.popupDanger}`} aria-disabled={busy} onClick={() => { if (busy) return; setBack(undefined); setEditing(null); setReviewing(null); setStopping(m.id); }}>
            <Ban aria-hidden="true" />
            Nonaktifkan
          </button>
        ) : (
          <button type="button" className={s.popupRow} aria-disabled={busy} onClick={() => run("staff-state", { staffId: m.id, state: "active" })}>
            <RotateCcw aria-hidden="true" />
            Aktifkan Kembali
          </button>
        )}
      </RowMenu>
    );

  const who = (m: Member, wide: boolean) => (
    <div className={s.rowWho}>
      <span className={s.person} aria-hidden="true">{initialsOf(m.name)}</span>
      <div>
        <p className={`${s.cardTitle} font-medium!`}>
          {m.name}
          {m.id === me && " (Anda)"}
        </p>
        <p className={`${s.help} font-normal ${wide ? "whitespace-nowrap" : ""}`}><Address text={m.email} /></p>
        {wide && m.state !== "active" && <p className="mt-1"><StatusBadge tone={STATE[m.state].tone}>{STATE[m.state].label}</StatusBadge></p>}
        {wide && m.state === "active" && <UntilTier at="t4">{m.review_due ? "Akses perlu diperiksa" : `Akses diperiksa: ${[m.reviewed.charAt(0).toLowerCase() + m.reviewed.slice(1), m.reviewed_by && `oleh ${m.reviewed_by}`].filter(Boolean).join(" ")}`}</UntilTier>}
      </div>
    </div>
  );

  const seen = (m: Member, cell = false) => (
    <>
      {!cell ? m.seen : m.seen.split(", ").map((x, i) => <span key={i} className={i > 0 ? `${s.help} block` : undefined}>{x}</span>)}
      {m.unused && m.state === "active" && <p className={s.help}>{`Tidak dipakai lebih dari ${UNUSED_DAYS} hari`}</p>}
    </>
  );
  // Another platform owner confirms every 90 days (0400); one cannot confirm oneself.
  const reviewed = (m: Member) => m.state !== "active" ? "Nonaktif" : m.review_due ? <StatusBadge tone="warning">Perlu diperiksa</StatusBadge> : (
    <>
      {m.reviewed}
      {m.reviewed_by && <p className={s.help}>{`oleh ${m.reviewed_by}`}</p>}
    </>
  );

  return (
    <>
      {error && (
        <p className={s.alert} role="alert" ref={intoView}>
          {error}
        </p>
      )}
      {done && !error && (
        <p className={s.notice} role="status">
          {done}
        </p>
      )}
      {link && (
        <LinkBox
          key={link.url}
          said={`Undangan dibuat. Kirim ke ${link.email}. Tautan hanya tampil sekali dan berlaku 7 hari.`}
          name="Tautan undangan tim"
          link={link.url}
          message={inviteMessage({ name: link.name, link: link.url, authenticator: true })}
          onDone={() => window.location.reload()}
        />
      )}
      {inviting && (
        <form
          method="post"
          className={s.form}
          aria-labelledby="undang"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const roles = f.getAll("roles").map(String);
            if (roles.length === 0) return setError("Pilih minimal satu peran.");
            const email = String(f.get("email") ?? "").trim();
            const name = String(f.get("name") ?? "").trim();
            run("staff-invite", { name, email, roles }, (d) => {
              setInviting(false);
              setLink({ url: String(d.link), name, email });
            });
          }}
        >
          <h2 id="undang" className={s.sectionTitle}>
            Undang anggota
          </h2>
          <div className={s.field}>
            <label className={s.label} htmlFor="name">
              Nama lengkap
            </label>
            <input className={s.input} id="name" name="name" maxLength={120} placeholder="Masukkan nama lengkap" required autoComplete="off" autoFocus />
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
          <div className={s.actions}>
            <button type="button" className={s.plain} onClick={() => { setError(undefined); setBack("invite"); setInviting(false); }}>
              Batal
            </button>
            <button type="submit" className={s.primary} aria-disabled={busy}>
              {busy ? "Membuat…" : "Buat Undangan"}
            </button>
          </div>
        </form>
      )}
      <section className={s.section} aria-labelledby="anggota">
        <div className={s.sectionHead}>
          <h2 id="anggota" className={s.sectionTitle}>
            Anggota
          </h2>
          {!inviting && (
            <button type="button" className={s.primary} autoFocus={back === "invite"} onClick={() => { setError(undefined); setInviting(true); }}>
              <UserPlus aria-hidden="true" className="size-4 shrink-0" />
              Undang Anggota
            </button>
          )}
        </div>
        <div className={s.tableWrap} role="region" aria-label="Anggota tim" tabIndex={0}>
          <table className={s.table}>
            <caption className="sr-only">Anggota tim</caption>
            <thead>
              <tr>
                <th scope="col">Nama</th>
                <th scope="col">Peran</th>
                <th scope="col">Autentikator</th>
                <th scope="col">Terakhir dipakai</th>
                <th scope="col" className={AT.t4}>Akses diperiksa</th>
                <th scope="col" className={s.num}>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {staff.map((m) => {
                const opened = panel(m);
                return (
                  <Fragment key={m.id}>
                    <tr>
                      <th scope="row">
                        {who(m, true)}
                      </th>
                      <td>{roleList(m.roles)}</td>
                      <td><Totp on={m.totp} /></td>
                      <td>{seen(m, true)}</td>
                      <td className={AT.t4}>{reviewed(m)}</td>
                      <td className={s.num}>{menu(m)}</td>
                    </tr>
                    {opened && (
                      <tr>
                        <td colSpan={6}>{opened}</td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <ul className={s.cards} aria-label="Anggota tim">
          {staff.map((m) => (
            <li key={m.id} className={s.card}>
              <div className={s.rowHead}>
                {who(m, false)}
                {menu(m)}
              </div>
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
                  <dt>Terakhir dipakai</dt>
                  <dd>{seen(m)}</dd>
                </div>
                {m.state === "active" && (
                  <div>
                    <dt>Akses diperiksa</dt>
                    <dd>{reviewed(m)}</dd>
                  </div>
                )}
                <div>
                  <dt>Status</dt>
                  <dd>
                    <StatusBadge tone={STATE[m.state].tone}>{STATE[m.state].label}</StatusBadge>
                  </dd>
                </div>
              </dl>
              {panel(m)}
            </li>
          ))}
        </ul>
      </section>
      {waiting.length > 0 && (
        <section className={s.section} aria-labelledby="undangan">
          <h2 id="undangan" className={s.sectionTitle}>
            Undangan terbuka
          </h2>
          <ul className={s.rows} aria-label="Undangan terbuka">
            {waiting.map((i) => (
              <li key={i.id} className={s.card}>
                <p className={s.cardTitle}>{i.name}</p>
                <p className={s.help}>
                  {i.email} · {roleList(i.roles)} · oleh {i.invited_by} · berlaku sampai {i.expires}
                </p>
                <div className={s.actions}>
                  <ConfirmButton
                    label="Kirim Ulang"
                    tone="plain"
                    question={`Buat tautan baru untuk ${i.name}? Tautan yang lama tidak berlaku lagi.`}
                    busy={busy}
                    onConfirm={() => run("staff-invite-renew", { invitationId: i.id }, (d) => {
                      setLink({ url: String(d.link), name: i.name, email: i.email });
                      window.scrollTo({ top: 0 });
                    })}
                  />
                  <ConfirmButton
                    label="Batalkan Undangan"
                    question={`Batalkan undangan untuk ${i.name}? Tautan yang sudah dikirim tidak berlaku lagi.`}
                    busy={busy}
                    onConfirm={() => run("staff-invite-cancel", { invitationId: i.id })}
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className={s.help}>{`Akses tiap anggota diperiksa ulang oleh Pemilik Platform lain setiap ${REVIEW_EVERY_DAYS} hari.`}</p>
    </>
  );
}
