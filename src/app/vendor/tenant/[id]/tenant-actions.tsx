"use client";
// What can happen next on a tenant (DEC-033, TEN-12): the first-owner invitation (approve
// by another platform owner → the one-time link; cancel; a new one after expiry or
// cancellation; who asked never gets the link, DEC-033) and Mulai Penyiapan once the Owner approved the processor agreement.
// Buttons appear only for roles that may use them; the database decides again.
import { useState } from "react";
import { inviteMessage } from "../../../../lib/invite-message";
import { FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { Notice } from "../../../../components/ui/notice";
import { ConfirmButton } from "../../_lib/confirm-button";
import { LinkBox } from "../../_lib/link-box";
import { post } from "../../_lib/post";
import { ACTIONS, FORM, MUTED, TEXT } from "../parts";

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

  const alert = error && <Notice tone="danger">{error}</Notice>;

  // Provisioning: the Owner joins first, then approves the processor agreement.
  if (p.state !== "provisioning") return alert || null;
  const i = p.invitation;

  return (
    <FormSection id="langkah" title="Langkah berikutnya" stacked>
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
        <div className="grid min-w-0 gap-3">
          <p className={TEXT}>
            <strong>Undangan Owner untuk {i.name}</strong> ({i.email})
          </p>
          {i.state === "pending" ? (
            <p className={MUTED}>Dibuat oleh {i.requestedBy}. Menunggu persetujuan Pemilik Platform lain.</p>
          ) : (
            <p className={MUTED}>Undangan sudah disetujui, berlaku sampai {i.expires}. Tautannya dikirim oleh yang menyetujui. Tautannya hilang? Batalkan undangan ini, lalu buat yang baru.</p>
          )}
          <div className={ACTIONS}>
            {i.state === "pending" && owner && i.requestedById !== p.me && (
              <Button type="button" aria-disabled={busy} aria-busy={busy} onClick={() => run("owner-invite-approve", { invitationId: i.id }, (d) => setLink(String(d.link)))}>
                Setujui Undangan
              </Button>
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
        <div className="grid min-w-0 gap-3">
          <p className={TEXT}>
            {p.agreement ? <strong>Owner sudah menyetujui Perjanjian Pengolahan Data.</strong> : <strong>Menunggu Owner mengunggah dan menyetujui Perjanjian Pengolahan Data.</strong>}{" "}
            {p.agreement ? "Penyiapan bisa dimulai." : "Penyiapan bisa dimulai setelah itu."}
          </p>
          {maker && (
            <OnboardingStart tenantId={p.tenantId} enabled={p.agreement} busy={busy} run={run} />
          )}
        </div>
      )}
    </FormSection>
  );
}

function NewInvitation({ tenantId, busy, run }: { tenantId: string; busy: boolean; run: (a: string, b: unknown) => Promise<void> }) {
  return (
    <form
      method="post"
      className={FORM}
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        run("owner-invite", { tenantId, ownerName: String(f.get("ownerName") ?? "").trim(), ownerEmail: String(f.get("ownerEmail") ?? "").trim() });
      }}
    >
      <p className={TEXT}>
        <strong>Belum ada undangan Owner yang berlaku.</strong> Buat undangan baru; Pemilik Platform lain perlu menyetujuinya.
      </p>
      <Field id="ownerName" label="Nama Owner">{(c) => <FormInput {...c} name="ownerName" maxLength={120} placeholder="Nama lengkap" required />}</Field>
      <Field id="ownerEmail" label="Email Owner">{(c) => <FormInput {...c} name="ownerEmail" type="email" maxLength={254} placeholder="nama@klinik.id" required />}</Field>
      <div className={ACTIONS}><Button type="submit" aria-disabled={busy} aria-busy={busy}>Buat Undangan Owner</Button></div>
    </form>
  );
}

function OnboardingStart({ tenantId, enabled, busy, run }: { tenantId: string; enabled: boolean; busy: boolean; run: (a: string, b: unknown) => Promise<void> }) {
  if (!enabled) {
    return (
      <div className={ACTIONS}><Button type="button" aria-disabled="true">Mulai Penyiapan</Button></div>
    );
  }
  return (
    <form
      method="post"
      className={FORM}
      onSubmit={(e) => {
        e.preventDefault();
        run("tenant-advance", { tenantId, to: "onboarding", reason: String(new FormData(e.currentTarget).get("reason") ?? "").trim() });
      }}
    >
      <Field id="reason" label="Catatan">{(c) => <FormInput {...c} name="reason" defaultValue="Perjanjian pengolahan data disetujui Owner" placeholder="Tulis catatan mulai penyiapan" minLength={10} maxLength={500} required />}</Field>
      <div className={ACTIONS}><Button type="submit" aria-disabled={busy} aria-busy={busy}>Mulai Penyiapan</Button></div>
    </form>
  );
}
