// Konsol Vendor › Pengajuan Demo › one application (HYG-AUDIT-94, RES2-20): the contact (WhatsApp as a wa.me link, email as
// mailto), the clinic, the consent (time, privacy policy version, source), Ubah Status with a note, and the history of every change.
// Platform owner and onboarding only (the menu rule); the database refuses and logs any other role and never returns the IP hash
// (vendor_console_demo_application). Applicant text is React text (SEC-21). Buat Tenant from an application is a follow-up.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { demoApplication } from "../../../../modules/vendor/demo/demo";
import { BRANCH_LABEL, ROLE_LABEL, SOURCE_LABEL, STATE_LABEL, STATE_TONE } from "../../../../modules/vendor/demo/labels";
import { consoleGate, vendorPool } from "../../_lib/server";
import { ConsoleShell, mayOpen, PermissionState, RefusedScreen, whenWib } from "../../_lib/shell";
import { StateForm } from "./state-form";
import s from "../../_lib/console.module.css";

export const metadata: Metadata = { title: "Pengajuan Demo" };

const HREF = "/vendor/pengajuan-demo";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NONE = "Tidak diisi";

export default async function PengajuanDemoDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  if (!mayOpen(gate.user.roles, HREF)) {
    return (
      <ConsoleShell user={gate.user} current={HREF}>
        <PermissionState title="Pengajuan Demo" href={HREF} />
      </ConsoleShell>
    );
  }
  const r = await demoApplication(await vendorPool(), gate.caller, id);
  if (!r.ok && r.code === "ERR_NOT_FOUND") notFound();
  if (!r.ok) throw new Error("vendor_console_demo_application refused");
  const { application: a, events } = r.data;
  return (
    <ConsoleShell user={gate.user} current={HREF} leaf={a.clinic_name}>
      <div className={`${s.page} ${s.narrow}`}>
        <div className={s.titleRow}>
          <h1 className={s.title}>{a.clinic_name}</h1>
          <StatusBadge tone={STATE_TONE[a.state]}>{STATE_LABEL[a.state]}</StatusBadge>
        </div>
        <section className={s.section} aria-labelledby="pengajuan-kontak">
          <h2 id="pengajuan-kontak" className={s.sectionTitle}>
            Kontak
          </h2>
          <dl className={s.facts}>
            <div>
              <dt>Nama</dt>
              <dd>{a.contact_name}</dd>
            </div>
            <div>
              <dt>Peran</dt>
              <dd>{ROLE_LABEL[a.contact_role] ?? a.contact_role}</dd>
            </div>
            <div>
              <dt>WhatsApp</dt>
              <dd>
                <a className={s.rowLink} href={`https://wa.me/${a.whatsapp.replace(/^\+/, "")}`} target="_blank" rel="noopener noreferrer">
                  {a.whatsapp}
                </a>
              </dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>
                {a.email ? (
                  <a className={s.rowLink} href={`mailto:${a.email}`}>
                    {a.email}
                  </a>
                ) : (
                  NONE
                )}
              </dd>
            </div>
          </dl>
        </section>
        <section className={s.section} aria-labelledby="pengajuan-klinik">
          <h2 id="pengajuan-klinik" className={s.sectionTitle}>
            Klinik
          </h2>
          <dl className={s.facts}>
            <div>
              <dt>Kota</dt>
              <dd>{a.city}</dd>
            </div>
            <div>
              <dt>Jumlah cabang</dt>
              <dd>{BRANCH_LABEL[a.branch_band] ?? a.branch_band}</dd>
            </div>
            <div>
              <dt>Sistem yang dipakai sekarang</dt>
              <dd>{a.current_system ?? NONE}</dd>
            </div>
          </dl>
          <dl className={`${s.facts} ${s.factsStacked}`}>
            <div>
              <dt>Catatan pemohon</dt>
              <dd>{a.notes ?? NONE}</dd>
            </div>
          </dl>
        </section>
        <section className={s.section} aria-labelledby="pengajuan-persetujuan">
          <h2 id="pengajuan-persetujuan" className={s.sectionTitle}>
            Persetujuan
          </h2>
          <dl className={s.facts}>
            <div>
              <dt>Diajukan</dt>
              <dd>{whenWib(a.created_at)}</dd>
            </div>
            <div>
              <dt>Setuju dihubungi</dt>
              <dd>{whenWib(a.consent_at)}</dd>
            </div>
            <div>
              <dt>Versi Kebijakan Privasi</dt>
              <dd>{a.privacy_version}</dd>
            </div>
            <div>
              <dt>Sumber</dt>
              <dd>{SOURCE_LABEL[a.source] ?? a.source}</dd>
            </div>
          </dl>
        </section>
        <StateForm id={a.id} state={a.state} />
        <section className={s.section} aria-labelledby="pengajuan-riwayat">
          <h2 id="pengajuan-riwayat" className={s.sectionTitle}>
            Riwayat
          </h2>
          {events.length === 0 ? (
            <div className={s.box} role="status">
              <p className={s.boxMuted}>Belum ada perubahan status atau catatan.</p>
            </div>
          ) : (
            <dl className={`${s.facts} ${s.factsStacked}`}>
              {events.map((e, i) => (
                <div key={i}>
                  <dt>
                    {whenWib(e.at)} · {e.staff}
                  </dt>
                  <dd>
                    {e.from === e.to ? `Catatan (${STATE_LABEL[e.to] ?? e.to})` : `${STATE_LABEL[e.from] ?? e.from} → ${STATE_LABEL[e.to] ?? e.to}`}
                    {e.note ? ` · ${e.note}` : ""}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      </div>
    </ConsoleShell>
  );
}
