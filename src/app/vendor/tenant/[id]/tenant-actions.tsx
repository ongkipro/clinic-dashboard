"use client";
// What can happen next on a tenant (DEC-033, TEN-12): the first-owner invitation (approve
// by another platform owner → the one-time link; cancel; a new one after expiry or
// cancellation; who asked never gets the link, DEC-033) and Mulai Penyiapan once the Owner approved the processor agreement.
// Buttons appear only for roles that may use them; the database decides again.
import { useState } from "react";
import { inviteMessage } from "../../../../lib/invite-message";
import { ConfirmButton } from "../../_lib/confirm-button";
import { LinkBox } from "../../_lib/link-box";
import { post } from "../../_lib/post";
import s from "../../_lib/console.module.css";

type Invitation = { id: string; name: string; email: string; state: string; requestedById: string; requestedBy: string; expires: string | null };

export function TenantActions(p: { tenantId: string; clinic: string; state: string; hasOwner: boolean; agreement: boolean; me: string; roles: string[]; invitation: Invitation | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [link, setLink] = useState<string>();
  const owner = p.roles.includes("platform_owner");
  const maker = owner || p.roles.includes("onboarding");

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

  const alert = error && (
    <p className={s.alert} role="alert">
      {error}
    </p>
  );

  // Provisioning: the Owner joins first, then approves the processor agreement.
  if (p.state !== "provisioning") return alert || null;
  const i = p.invitation;

  return (
    <section className={s.section} aria-labelledby="langkah">
      <h2 id="langkah" className={s.sectionTitle}>
        Langkah berikutnya
      </h2>
      {alert}
      {link && i && (
        <LinkBox
          said={`Undangan disetujui. Kirim sendiri ke ${i.email}. Tautan ini hanya tampil sekali dan berlaku 7 hari.`}
          name="Tautan undangan Owner"
          link={link}
          message={inviteMessage({ name: i.name, clinic: p.clinic, link, authenticator: true })}
        />
      )}
      {!p.hasOwner && i && !link && (
        <div className={s.box}>
          <p className={s.boxText}>
            <strong>Undangan Owner untuk {i.name}</strong> ({i.email})
          </p>
          {i.state === "pending" ? (
            <p className={s.boxMuted}>Dibuat oleh {i.requestedBy}. Menunggu persetujuan Pemilik Platform lain.</p>
          ) : (
            <p className={s.boxMuted}>Undangan sudah disetujui, berlaku sampai {i.expires}. Tautannya dikirim oleh yang menyetujui. Tautannya hilang? Batalkan undangan ini, lalu buat yang baru.</p>
          )}
          <div className={s.actions}>
            {i.state === "pending" && owner && i.requestedById !== p.me && (
              <button type="button" className={s.primary} aria-disabled={busy} aria-busy={busy} onClick={() => run("owner-invite-approve", { invitationId: i.id }, (d) => setLink(String(d.link)))}>
                Setujui Undangan
              </button>
            )}
            {maker && (
              <ConfirmButton
                label="Batalkan Undangan"
                question={`Batalkan undangan Owner untuk ${i.name}? Tautan yang sudah dikirim tidak berlaku lagi.`}
                busy={busy}
                onConfirm={() => run("owner-invite-cancel", { invitationId: i.id })}
              />
            )}
          </div>
        </div>
      )}
      {!p.hasOwner && !i && maker && <NewInvitation tenantId={p.tenantId} busy={busy} run={run} />}
      {p.hasOwner && (
        <div className={s.box}>
          <p className={s.boxText}>
            {p.agreement ? <strong>Owner sudah menyetujui Perjanjian Pengolahan Data.</strong> : <strong>Menunggu Owner mengunggah dan menyetujui Perjanjian Pengolahan Data.</strong>}{" "}
            {p.agreement ? "Penyiapan bisa dimulai." : "Penyiapan bisa dimulai setelah itu."}
          </p>
          {maker && (
            <OnboardingStart tenantId={p.tenantId} enabled={p.agreement} busy={busy} run={run} />
          )}
        </div>
      )}
    </section>
  );
}

function NewInvitation({ tenantId, busy, run }: { tenantId: string; busy: boolean; run: (a: string, b: unknown) => Promise<void> }) {
  return (
    <form
      method="post"
      className={s.form}
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        run("owner-invite", { tenantId, ownerName: String(f.get("ownerName") ?? "").trim(), ownerEmail: String(f.get("ownerEmail") ?? "").trim() });
      }}
    >
      <p className={s.boxText}>
        <strong>Belum ada undangan Owner yang berlaku.</strong> Buat undangan baru; Pemilik Platform lain perlu menyetujuinya.
      </p>
      <div className={s.field}>
        <label className={s.label} htmlFor="ownerName">
          Nama Owner
        </label>
        <input className={s.input} id="ownerName" name="ownerName" maxLength={120} placeholder="Masukkan nama lengkap Owner" required />
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="ownerEmail">
          Email Owner
        </label>
        <input className={s.input} id="ownerEmail" name="ownerEmail" type="email" maxLength={254} placeholder="Contoh: owner@klinik.id" required />
      </div>
      <button type="submit" className={s.primary} aria-disabled={busy}>
        Buat Undangan Owner
      </button>
    </form>
  );
}

function OnboardingStart({ tenantId, enabled, busy, run }: { tenantId: string; enabled: boolean; busy: boolean; run: (a: string, b: unknown) => Promise<void> }) {
  if (!enabled) {
    return (
      <button type="button" className={s.primary} aria-disabled="true">
        Mulai Penyiapan
      </button>
    );
  }
  return (
    <form
      method="post"
      className={s.fieldset}
      onSubmit={(e) => {
        e.preventDefault();
        run("tenant-advance", { tenantId, to: "onboarding", reason: String(new FormData(e.currentTarget).get("reason") ?? "").trim() });
      }}
    >
      <div className={s.field}>
        <label className={s.label} htmlFor="reason">
          Catatan
        </label>
        <input className={s.input} id="reason" name="reason" defaultValue="Perjanjian pengolahan data disetujui Owner" placeholder="Tulis catatan mulai penyiapan" minLength={10} maxLength={500} required />
      </div>
      <button type="submit" className={s.primary} aria-disabled={busy}>
        Mulai Penyiapan
      </button>
    </form>
  );
}
