// Konsol Vendor › Pengajuan Demo › one application (HYG-AUDIT-94, RES2-20): the contact (WhatsApp as a wa.me link, email as
// mailto), the clinic, the consent (time, privacy policy version, source), Ubah Status with a note, and the history of every change.
// Platform owner and onboarding only (the menu rule); the database refuses and logs any other role and never returns the IP hash
// (vendor_console_demo_application). Applicant text is React text (SEC-21). "Tambah Klinik"
// opens the clinic form with this application's answers and links both (0405).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PintuKhususScene } from "../../_lib/scene";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { demoApplication } from "../../../../modules/vendor/demo/demo";
import { BRANCH_LABEL, CLEARED_WHATSAPP, CONSENT_CHANNEL, pastKeep, ROLE_LABEL, SOURCE_LABEL, STATE_LABEL, STATE_TONE, TOLD_CHANNEL } from "../../../../modules/vendor/demo/labels";
import { formatPhone } from "../../../../lib/phone";
import { demoAfter, demoBefore, KEEP_HOURS } from "../../../../lib/ready-messages";
import { consoleGate, vendorPool } from "../../_lib/server";
import { ConsoleShell, mayOpen, PageHead, PermissionState, RefusedScreen, whenWib } from "../../_lib/shell";
import { ClearForm } from "./clear-form";
import { wibDay } from "../../tenant/tenant-list";
import { FollowForm } from "./follow-form";
import { StateForm } from "./state-form";
import { TellForm } from "./tell-form";
import s from "../../_lib/console.module.css";

export const metadata: Metadata = { title: "Pengajuan Demo" };

const HREF = "/vendor/pengajuan-demo";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const wib = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(d);
const NONE = "Tidak diisi";
const CARD_SECTION = `${s.section} @container`;
// Label and value side by side (180 px label) where the card has 28rem, stacked below that; both grow with the text size.
const FACTS = `${s.facts} ${s.factsStacked} @min-[28rem]:[&>div]:grid-cols-[11.25rem_minmax(0,1fr)] [&_dt]:pr-4`;
// The policy version is its date "YYYY-MM-DD"; shown as the policy page shows it: "15 Desember 2026".
const LONG_DAY = new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeZone: "UTC" });
const policyVersion = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? LONG_DAY.format(new Date(v)) : v);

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
        <PermissionState title="Pengajuan Demo" href={HREF} art={<PintuKhususScene />} />
      </ConsoleShell>
    );
  }
  const r = await demoApplication(await vendorPool(), gate.caller, id);
  if (!r.ok && r.code === "ERR_NOT_FOUND") {
    return (
      <ConsoleShell user={gate.user} current={HREF} leaf="Pengajuan tidak ditemukan">
        <div className={s.page}>
          <h1 className={s.title}>Pengajuan tidak ditemukan</h1>
          <div className={s.box}>
            <p className={s.boxText}>Pengajuan ini tidak ada. Cari di daftar pengajuan demo.</p>
            <Link prefetch={false} className={s.plain} href={HREF}>
              Buka Pengajuan Demo
            </Link>
          </div>
        </div>
      </ConsoleShell>
    );
  }
  if (!r.ok) throw new Error("vendor_console_demo_application refused");
  const { application: a, events, staff } = r.data;
  const cleared = a.cleared_at !== null;
  const now = new Date();
  const late = pastKeep(a.state_changed_at, now);
  const number = a.whatsapp !== CLEARED_WHATSAPP; // after the clearing it stays only until the applicant is told (0334)
  return (
    <ConsoleShell user={gate.user} current={HREF} leaf={a.clinic_name}>
      <div className={s.page}>
        <PageHead
          href={HREF}
          title={a.clinic_name}
          badge={<StatusBadge tone={STATE_TONE[a.state]}>{STATE_LABEL[a.state]}</StatusBadge>}
          lead={`Diajukan ${whenWib(a.created_at)}`}
          actions={
            a.tenant_id ? <Link prefetch={false} className={s.primary} href={`/vendor/tenant/${a.tenant_id}`}>Buka Kliniknya</Link>
              : !cleared && a.state !== "ditolak" ? <Link prefetch={false} className={a.state === "baru" ? s.plain : s.primary} href={`/vendor/tenant/baru?demo=${a.id}`}>Tambah Klinik dari Pengajuan Ini</Link> : undefined
          }
        />
        {/* Ubah Status right after the contact on a phone; beside the facts where the page has 52rem (a 1180 px window). Nobody has called a new
            application yet, so adding the clinic is not its filled button. */}
        <div className="grid grid-cols-1 items-start gap-5 @min-[52rem]:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
          <section className={CARD_SECTION} aria-labelledby="pengajuan-kontak">
            <h2 id="pengajuan-kontak" className={s.sectionTitle}>
              Kontak
            </h2>
            <dl className={FACTS}>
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
                  {!number ? "Data dihapus" : (
                    <a className={s.rowLink} href={`https://wa.me/${a.whatsapp.replace(/^\+/, "")}`} target="_blank" rel="noopener noreferrer">
                      {formatPhone(a.whatsapp)}
                    </a>
                  )}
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
          <div className="min-w-0 @min-[52rem]:col-start-2 @min-[52rem]:row-span-4 @min-[52rem]:row-start-1">
            {cleared ? (
              <div className="grid min-w-0 gap-5">
                <section className={s.section}>
                  <p className={s.boxText}>Data pemohon sudah dihapus. Yang tersisa hanya status dan tanggalnya.</p>
                </section>
                {a.tell_after && <TellForm id={a.id} state={a.state} phase="after" text={demoAfter(new Date(a.cleared_at!))} phone={a.whatsapp} />}
              </div>
            ) : (
              <div className="grid min-w-0 gap-5">
                {a.state !== "jadi_tenant" && (
                  <FollowForm id={a.id} on={a.follow_up_on} assigned={a.assigned_id ? { id: a.assigned_id, name: a.assigned_to ?? "Tidak dikenal" } : null} staff={staff} today={wib(now)} latest={wib(new Date(now.getTime() + 365 * 86_400_000))} />
                )}
                {!a.tenant_id && <StateForm id={a.id} state={a.state} quiet={a.state !== "baru" && a.state !== "ditolak"} />}
                {a.state !== "jadi_tenant" && late && (a.told_at ? (
                  <section className={s.section}>
                    <p className={s.boxText}>{a.told_channel === "unreachable" ? `Dicatat tidak bisa dihubungi pada ${whenWib(a.told_at)}.` : `Sudah dikabari lewat ${TOLD_CHANNEL[a.told_channel ?? ""] ?? "pesan"} pada ${whenWib(a.told_at)}.`} Datanya dihapus sendiri, paling cepat 3 x 24 jam setelah dikabari. Kalau orangnya ingin tetap disimpan, ubah statusnya: masa simpannya dihitung lagi.</p>
                  </section>
                ) : <TellForm id={a.id} state={a.state} phase="before" text={demoBefore(a.clinic_name, new Date(now.getTime() + (KEEP_HOURS + 24) * 3_600_000))} phone={a.whatsapp} />)}
                {a.state !== "jadi_tenant" && <ClearForm id={a.id} state={a.state} />}
              </div>
            )}
          </div>
          <section className={CARD_SECTION} aria-labelledby="pengajuan-klinik">
            <h2 id="pengajuan-klinik" className={s.sectionTitle}>
              Klinik
            </h2>
            <dl className={FACTS}>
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
              <div>
                <dt>Catatan pemohon</dt>
                <dd>{a.notes ?? NONE}</dd>
              </div>
            </dl>
          </section>
          <section className={CARD_SECTION} aria-labelledby="pengajuan-persetujuan">
            <h2 id="pengajuan-persetujuan" className={s.sectionTitle}>
              Persetujuan
            </h2>
            <dl className={FACTS}>
              <div>
                <dt>Diajukan</dt>
                <dd>{whenWib(a.created_at)}</dd>
              </div>
              <div>
                <dt>Setuju dihubungi</dt>
                <dd>{a.consent_channel ? `${wibDay(a.consent_at)}, lewat ${CONSENT_CHANNEL[a.consent_channel] ?? "cara lain"}` : whenWib(a.consent_at)}</dd>
              </div>
              <div>
                <dt>Versi Kebijakan Privasi</dt>
                <dd>{policyVersion(a.privacy_version)}</dd>
              </div>
              <div>
                <dt>Sumber</dt>
                <dd>{SOURCE_LABEL[a.source] ?? a.source}</dd>
              </div>
            </dl>
          </section>
          <section className={CARD_SECTION} aria-labelledby="pengajuan-riwayat">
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
      </div>
    </ConsoleShell>
  );
}
