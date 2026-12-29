"use client";
// Tim Vendor: the page's head with "Undang Anggota" and the form behind it, members (table at regular width, rows at compact) with a "..." menu
// each, open invitations. What a menu opens asks in a native dialog. Writes go to the console JSON route; the database decides again.
import { Ban, KeyRound, RotateCcw, ShieldCheck, UserCog, UserPlus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { TeamMember } from "../../../modules/vendor/team/team";
import { SectionCard } from "../../../components/dashboard/section-card";
import { type DataColumn, UntilTier } from "../../../components/templates/data-table";
import { FormFoot, FormRow, FormSection } from "../../../components/templates/form-page";
import { PersonCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { PageTitle, RowList } from "../../../components/templates/templates";
import { Button } from "../../../components/ui/button";
import { FormInput } from "../../../components/ui/form-input";
import { FIELD_HINT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { NATIVE_ROW, NATIVE_ROW_DANGER } from "../../../components/ui/menu-styles";
import { Notice } from "../../../components/ui/notice";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { inviteMessage } from "../../../lib/invite-message";
import { Address } from "../_lib/address";
import { AskDialog } from "../_lib/ask-dialog";
import { ConfirmButton } from "../_lib/confirm-button";
import { LinkBox } from "../_lib/link-box";
import { post } from "../_lib/post";
import { RowMenu } from "../_lib/row-menu";
import { VENDOR_ROLE_LABEL } from "../_lib/roles";
import { REVIEW_EVERY_DAYS, UNUSED_DAYS } from "./model";
import type { VendorRole } from "../_lib/server";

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
const stateBadge = (m: Member) => m.state !== "active" && <StatusBadge tone={STATE[m.state].tone}>{STATE[m.state].label}</StatusBadge>;
const lower = (x: string) => x.charAt(0).toLowerCase() + x.slice(1);
const reviewedWords = (m: Member) => `Akses diperiksa: ${[lower(m.reviewed), m.reviewed_by && `oleh ${m.reviewed_by}`].filter(Boolean).join(" ")}`;
const CHECK = "flex min-h-[var(--target)] cursor-pointer items-center gap-2 text-sm text-foreground";
const BOX = "size-4 shrink-0 accent-primary";

type Act = { kind: "stop" | "review"; m: Member } | { kind: "roles"; m: Member; picked: VendorRole[] };

// The one message place is above the forms: bring it into view when it appears (a long form or list pushes it off a phone's screen).
const intoView = (el: HTMLElement | null) => {
  el?.scrollIntoView({ block: "center" });
};

/** `children`: what the page has to say between its head and the list. */
export function TeamView({ title, lead, me, staff, invitations, done, children }: { title: string; lead: string; me: string; staff: Member[]; invitations: Invitation[]; done?: string; children?: React.ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [roleError, setRoleError] = useState<string>(); // shown inside the open role editor
  const [link, setLink] = useState<{ url: string; name: string; email: string }>();
  const waiting = invitations.filter((i) => i.email !== link?.email); // the one whose new link stands above is not repeated below
  const [inviting, setInviting] = useState(false);
  const [back, setBack] = useState(false); // the form was cancelled: its button gets the focus back
  const [act, setAct] = useState<Act>();
  const close = () => { setRoleError(undefined); setAct(undefined); };
  const open = (next: Act) => { if (!busy) { setRoleError(undefined); setAct(next); } };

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

  // HYG-AUDIT-50 Ubah Peran (platform owner; never self or an exited member; the database keeps one active platform owner and logs each role
  // added or removed in Catatan Aktivitas): the confirm names the new list and re-reads it.
  const roleEditor = (m: Member, picked: VendorRole[]) => {
    const same = picked.length === m.roles.length && picked.every((r) => m.roles.includes(r));
    return (
      <AskDialog key={`roles-${m.id}`} title="Ubah Peran" onClose={close}>
        <fieldset className="m-0 min-w-0 border-0 p-0">
          <legend className={`${FIELD_LABEL} p-0`}>Peran {m.name}</legend>
          <div className="mt-1 grid">
            {ROLES.map((r) => (
              <label key={r} className={CHECK}>
                <input
                  type="checkbox"
                  className={BOX}
                  checked={picked.includes(r)}
                  onChange={(e) => setAct({ kind: "roles", m, picked: e.target.checked ? ROLES.filter((x) => x === r || picked.includes(x)) : picked.filter((x) => x !== r) })}
                />
                {VENDOR_ROLE_LABEL[r]}
              </label>
            ))}
          </div>
        </fieldset>
        {roleError && <Notice tone="danger">{roleError}</Notice>}
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          <Button type="button" variant="outline" onClick={close}>Batal</Button>
          <ConfirmButton
            label="Simpan Peran"
            tone="plain"
            question={`Ubah peran ${m.name} menjadi ${roleList(picked)}? Berlaku di halaman berikutnya yang dibuka ${m.name} dan tercatat di Catatan Aktivitas.`}
            busy={busy}
            check={() => (picked.length === 0 ? (setRoleError("Pilih minimal satu peran."), false) : same ? (setRoleError("Peran belum diubah."), false) : (setRoleError(undefined), true))}
            onConfirm={() => run("staff-roles", { staffId: m.id, roles: picked, expectedRoles: m.roles }, () => window.location.replace("/vendor/tim?ok=peran"), setRoleError)}
          />
        </div>
      </AskDialog>
    );
  };

  const asked = act && (act.kind === "roles" ? roleEditor(act.m, act.picked) : act.kind === "stop" ? (
    <ConfirmButton
      key={`stop-${act.m.id}`}
      dialog
      label="Nonaktifkan"
      question={`Nonaktifkan ${act.m.name}? ${act.m.name} tidak bisa masuk ke konsol ini sampai diaktifkan kembali.`}
      busy={busy}
      startAsking
      onCancel={close}
      onConfirm={() => { close(); run("staff-state", { staffId: act.m.id, state: "suspended" }); }}
    />
  ) : (
    <ConfirmButton
      key={`review-${act.m.id}`}
      dialog
      title="Periksa Akses"
      label="Akses Masih Diperlukan"
      tone="primary"
      question={`Akses ${act.m.name} sebagai ${roleList(act.m.roles)} masih diperlukan? Terakhir dipakai: ${act.m.seen}. Bila tidak, tekan Batal lalu ubah perannya atau nonaktifkan.`}
      busy={busy}
      startAsking
      onCancel={close}
      onConfirm={() => { close(); run("staff-review", { staffId: act.m.id, expectedRoles: act.m.roles }, () => window.location.replace("/vendor/tim?ok=akses")); }}
    />
  ));

  // Never for oneself or a member who left.
  const menu = (m: Member) =>
    m.id === me || m.state === "exited" ? null : (
      <RowMenu label={`Aksi untuk ${m.name}`}>
        {m.state === "active" && (
          <button type="button" className={NATIVE_ROW} aria-disabled={busy} onClick={() => open({ kind: "review", m })}>
            <ShieldCheck aria-hidden="true" />
            Periksa Akses
          </button>
        )}
        <button type="button" className={NATIVE_ROW} aria-disabled={busy} onClick={() => open({ kind: "roles", m, picked: m.roles })}>
          <UserCog aria-hidden="true" />
          Ubah Peran
        </button>
        {m.state === "active" && (
          <Link prefetch={false} className={NATIVE_ROW} href={`/vendor/pemulihan/ajukan?klinik=tim&orang=${m.id}`}>
            <KeyRound aria-hidden="true" />
            Pulihkan Akses
          </Link>
        )}
        {m.state === "active" ? (
          <button type="button" className={NATIVE_ROW_DANGER} aria-disabled={busy} onClick={() => open({ kind: "stop", m })}>
            <Ban aria-hidden="true" />
            Nonaktifkan
          </button>
        ) : (
          <button type="button" className={NATIVE_ROW} aria-disabled={busy} onClick={() => run("staff-state", { staffId: m.id, state: "active" })}>
            <RotateCcw aria-hidden="true" />
            Aktifkan Kembali
          </button>
        )}
      </RowMenu>
    );

  const nameOf = (m: Member) => `${m.name}${m.id === me ? " (Anda)" : ""}`;
  const idle = (m: Member) => m.unused && m.state === "active" && `Tidak dipakai lebih dari ${UNUSED_DAYS} hari`;
  const columns: [DataColumn<Member>, ...DataColumn<Member>[]] = [
    { id: "nama", label: "Nama", cell: (m) => (
      <PersonCell name={nameOf(m)} badge={stateBadge(m)} detail={(
        <>
          <Address text={m.email} />
          {m.state === "active" && <UntilTier at="t4">{m.review_due ? "Akses perlu diperiksa" : reviewedWords(m)}</UntilTier>}
        </>
      )} />
    ) },
    { id: "peran", label: "Peran", cell: (m) => roleList(m.roles) },
    { id: "autentikator", label: "Autentikator", cell: (m) => <Totp on={m.totp} /> },
    { id: "dipakai", label: "Terakhir dipakai", cell: (m) => (
      <>
        {m.seen.split(", ").map((x, i) => <span key={i} className={i > 0 ? `${FIELD_HINT} block` : "block"}>{x}</span>)}
        {idle(m) && <span className={`${FIELD_HINT} block`}>{idle(m)}</span>}
      </>
    ) },
    // Another platform owner confirms every 90 days (0400); one cannot confirm oneself.
    { id: "diperiksa", label: "Akses diperiksa", at: "t4", cell: (m) => m.state !== "active" ? "Nonaktif" : m.review_due ? <StatusBadge tone="warning">Perlu diperiksa</StatusBadge> : (
      <>
        {m.reviewed}
        {m.reviewed_by && <span className={`${FIELD_HINT} block`}>{`oleh ${m.reviewed_by}`}</span>}
      </>
    ) },
    { id: "aksi", label: "Aksi", numeric: true, cell: menu },
  ];
  // On a phone a badge only for what asks for something; the usual state is said in words.
  const row = (m: Member) => (
    <WorkRow
      key={m.id}
      name={nameOf(m)}
      person
      badge={(
        <>
          {stateBadge(m)}
          {!m.totp && <StatusBadge tone="warning">Autentikator belum dipasang</StatusBadge>}
          {m.state === "active" && m.review_due && <StatusBadge tone="warning">Akses perlu diperiksa</StatusBadge>}
        </>
      )}
      detail={(
        <>
          <span className="block"><Address text={m.email} /></span>
          <span className="block">{roleList(m.roles)}</span>
          <span className="block">{[`Terakhir dipakai: ${lower(m.seen)}`, idle(m), m.totp && "Autentikator terpasang"].filter(Boolean).join(" · ")}</span>
          {m.state === "active" && !m.review_due && <span className="block">{reviewedWords(m)}</span>}
        </>
      )}
      more={menu(m)}
    />
  );

  return (
    <>
      <PageTitle title={title} subtitle={lead} stays buttons={!inviting && (
        // One main button at a time: while a new link stands open, copying it is the step.
        <Button type="button" variant={link ? "outline" : "default"} autoFocus={back} onClick={() => { setError(undefined); setBack(false); setInviting(true); }}>
          <UserPlus aria-hidden="true" />
          Undang Anggota
        </Button>
      )} />
      {children}
      {error && <div ref={intoView}><Notice tone="danger">{error}</Notice></div>}
      {done && !error && <Notice tone="success">{done}</Notice>}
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
          aria-label="Undang anggota"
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
          <FormSection
            id="undang"
            title="Undang anggota"
            foot={(
              <FormFoot>
                <Button type="button" variant="outline" onClick={() => { setError(undefined); setBack(true); setInviting(false); }}>Batal</Button>
                <Button type="submit" aria-disabled={busy} aria-busy={busy}>{busy ? "Membuat…" : "Buat Undangan"}</Button>
              </FormFoot>
            )}
          >
            <FormRow label="Nama lengkap" htmlFor="name">
              <FormInput id="name" name="name" maxLength={120} placeholder="Masukkan nama lengkap" required autoComplete="off" autoFocus />
            </FormRow>
            <FormRow label="Email" htmlFor="email" help={<span id="email-h">Undangan hanya bisa diterima dengan email ini.</span>}>
              <FormInput id="email" name="email" type="email" maxLength={254} placeholder="Contoh: nama@platform.id" required autoComplete="off" aria-describedby="email-h" />
            </FormRow>
            <FormRow label="Peran" help="Peran anggota dapat diubah nanti dengan Ubah Peran.">
              <div role="group" aria-label="Peran" className="grid min-w-0 gap-2">
                {ROLES.map((r) => (
                  <div key={r} className="min-w-0">
                    <label className={CHECK}>
                      <input type="checkbox" className={BOX} name="roles" value={r} aria-describedby={`peran-${r}`} />
                      {VENDOR_ROLE_LABEL[r]}
                    </label>
                    <p className={`${FIELD_HINT} pl-6`} id={`peran-${r}`}>{ROLE_HELP[r]}</p>
                  </div>
                ))}
              </div>
            </FormRow>
          </FormSection>
        </form>
      )}
      <SectionCard id="anggota" title="Anggota">
        <TableOrRows label="Anggota tim" columns={columns} rows={staff} rowKey={(m) => m.id} row={row} from="48em" />
        <p className={FIELD_HINT}>{`Akses tiap anggota diperiksa ulang oleh Pemilik Platform lain setiap ${REVIEW_EVERY_DAYS} hari.`}</p>
      </SectionCard>
      {waiting.length > 0 && (
        <SectionCard id="undangan" title="Undangan terbuka">
          <RowList label="Undangan terbuka">
            {waiting.map((i) => (
              <WorkRow
                key={i.id}
                name={i.name}
                person
                detail={`${i.email} · ${roleList(i.roles)} · oleh ${i.invited_by} · berlaku sampai ${i.expires}`}
                next={(
                  <ConfirmButton
                    label="Kirim Ulang"
                    tone="plain"
                    dialog
                    question={`Buat tautan baru untuk ${i.name}? Tautan yang lama tidak berlaku lagi.`}
                    busy={busy}
                    onConfirm={() => run("staff-invite-renew", { invitationId: i.id }, (d) => {
                      setLink({ url: String(d.link), name: i.name, email: i.email });
                      window.scrollTo({ top: 0 });
                    })}
                  />
                )}
                more={(
                  <ConfirmButton
                    label="Batalkan Undangan"
                    dialog
                    question={`Batalkan undangan untuk ${i.name}? Tautan yang sudah dikirim tidak berlaku lagi.`}
                    busy={busy}
                    onConfirm={() => run("staff-invite-cancel", { invitationId: i.id })}
                  />
                )}
              />
            ))}
          </RowList>
        </SectionCard>
      )}
      {asked}
    </>
  );
}
