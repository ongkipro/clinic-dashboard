// Konsol Vendor › Pengajuan Demo › one application (HYG-AUDIT-94, RES2-20): the contact (WhatsApp as a wa.me link, email as
// mailto), the clinic, the consent (time, privacy policy version, source), Ubah Status with a note, and the history of every change.
// Platform owner and onboarding only (the menu rule); the database refuses and logs any other role and never returns the IP hash
// (vendor_console_demo_application). Applicant text is React text (SEC-21). "Tambah Klinik"
// opens the clinic form with this application's answers and links both (0405).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PintuKhususScene } from "../../_lib/scene";
import { CardNote } from "../../../../components/dashboard/section-card";
import { Facts } from "../../../../components/templates/facts";
import { FormColumns, FormSection } from "../../../../components/templates/form-page";
import { buttonVariants } from "../../../../components/ui/button";
import { SURFACE_CARD } from "../../../../components/ui/form-styles";
import { ReadyText } from "../../../../components/ui/ready-text";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { demoApplication } from "../../../../modules/vendor/demo/demo";
import { BRANCH_LABEL, CLEARED_WHATSAPP, CONSENT_CHANNEL, pastKeep, ROLE_LABEL, SOURCE_LABEL, STATE_LABEL, STATE_TONE, TOLD_CHANNEL } from "../../../../modules/vendor/demo/labels";
import { formatPhone } from "../../../../lib/phone";
import { demoAfter, demoBefore, demoFirst, KEEP_HOURS } from "../../../../lib/ready-messages";
import { consoleGate, vendorPool } from "../../_lib/server";
import { Attentions, ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, whenWib } from "../../_lib/shell";
import { ClearForm } from "./clear-form";
import { dayWords, wibDay } from "../../tenant/tenant-list";
import { FollowForm } from "./follow-form";
import { StateForm } from "./state-form";
import { TellForm } from "./tell-form";

export const metadata: Metadata = { title: "Pengajuan Demo" };

const HREF = "/vendor/pengajuan-demo";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const wib = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(d);
const NONE = "Tidak diisi";
const PAGE = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4";
const LINK = "inline-flex min-h-[var(--target)] items-center font-medium text-primary underline-offset-2 hover:underline";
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
        <div className={PAGE}>
          <PageHead href={HREF} title="Pengajuan tidak ditemukan" />
          <ListEmpty title="Pengajuan ini tidak ada. Cari di daftar pengajuan demo." action={<Link prefetch={false} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`} href={HREF}>Buka Pengajuan Demo</Link>} />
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
  const today = wib(now);
  const works = !cleared && a.state !== "jadi_tenant"; // still an applicant whose data we keep
  const tell = cleared ? a.tell_after : works && late && !a.told_at;
  const changed = (e: (typeof events)[number]) => `${e.from === e.to ? `Catatan (${STATE_LABEL[e.to] ?? e.to})` : `${STATE_LABEL[e.from] ?? e.from} → ${STATE_LABEL[e.to] ?? e.to}`}${e.note ? ` · ${e.note}` : ""}`;
  return (
    <ConsoleShell user={gate.user} current={HREF} leaf={a.clinic_name}>
      <div className={PAGE}>
        {/* Nobody has called a new application yet, so adding the clinic is not its filled button. */}
        <PageHead
          href={HREF}
          title={a.clinic_name}
          badge={<StatusBadge tone={STATE_TONE[a.state]}>{STATE_LABEL[a.state]}</StatusBadge>}
          lead={`Diajukan ${whenWib(a.created_at)}`}
          actions={
            a.tenant_id ? <Link prefetch={false} className={`${buttonVariants()} no-underline`} href={`/vendor/tenant/${a.tenant_id}`}>Buka Kliniknya</Link>
              : !cleared && a.state !== "ditolak" ? <Link prefetch={false} className={`${buttonVariants({ variant: a.state === "baru" ? "outline" : "default" })} no-underline`} href={`/vendor/tenant/baru?demo=${a.id}`}>Tambah Klinik dari Pengajuan Ini</Link> : undefined
          }
        />
        {/* On a phone the cards these lead to stand under the facts. */}
        <Attentions items={[
          tell && { href: "#pengajuan-kabari", goes: "Buka pesannya", text: cleared ? "Datanya sudah dihapus, orangnya belum dikabari." : "Masa simpan datanya sudah lewat, orangnya belum dikabari." },
          works && a.state !== "ditolak" && a.follow_up_on !== null && a.follow_up_on < today && { href: "#pengajuan-lanjut", goes: "Buka tindak lanjut", text: `Seharusnya dihubungi ${dayWords(a.follow_up_on)}.` },
        ]} />
        {/* Facts first, on a phone too; what changes them stands beside them, or under them, and the deletion last. */}
        <FormColumns
          record
          side={cleared ? (
            <>
              <p className={`m-0 text-sm ${SURFACE_CARD}`}>Data pemohon sudah dihapus. Yang tersisa hanya status dan tanggalnya.</p>
              {a.tell_after && <TellForm id={a.id} state={a.state} phase="after" text={demoAfter(new Date(a.cleared_at!))} phone={a.whatsapp} />}
            </>
          ) : (
            <>
              {works && late && (a.told_at ? (
                <p className={`m-0 text-sm [overflow-wrap:anywhere] ${SURFACE_CARD}`}>{a.told_channel === "unreachable" ? `Dicatat tidak bisa dihubungi pada ${whenWib(a.told_at)}.` : `Sudah dikabari lewat ${TOLD_CHANNEL[a.told_channel ?? ""] ?? "pesan"} pada ${whenWib(a.told_at)}.`} Datanya dihapus sendiri, paling cepat 3 x 24 jam setelah dikabari. Kalau orangnya ingin tetap disimpan, ubah statusnya: masa simpannya dihitung lagi.</p>
              ) : <TellForm id={a.id} state={a.state} phase="before" text={demoBefore(a.clinic_name, new Date(now.getTime() + (KEEP_HOURS + 24) * 3_600_000))} phone={a.whatsapp} />)}
              {works && (
                <FollowForm id={a.id} on={a.follow_up_on} assigned={a.assigned_id ? { id: a.assigned_id, name: a.assigned_to ?? "Tidak dikenal" } : null} staff={staff} today={today} latest={wib(new Date(now.getTime() + 365 * 86_400_000))} />
              )}
              {!a.tenant_id && <StateForm id={a.id} state={a.state} quiet={a.state !== "baru" && a.state !== "ditolak"} />}
              {works && <ClearForm id={a.id} state={a.state} />}
            </>
          )}
        >
          <FormSection id="pengajuan-kontak" title="Kontak" stacked>
            <Facts rows={[
              ["Nama", a.contact_name],
              ["Peran", ROLE_LABEL[a.contact_role] ?? a.contact_role],
              ["WhatsApp", !number ? "Data dihapus" : <a key="wa" className={LINK} href={`https://wa.me/${a.whatsapp.replace(/^\+/, "")}`} target="_blank" rel="noopener noreferrer">{formatPhone(a.whatsapp)}</a>],
              ["Email", a.email ? <a key="email" className={LINK} href={`mailto:${a.email}`}>{a.email}</a> : NONE],
            ]} />
            {(a.state === "baru" || a.state === "dihubungi") && works && number && (
              <ReadyText
                name="Pesan pertama"
                note="Isi dua pilihan jadwal sebelum dikirim. Tidak ada pesan yang dikirim otomatis dari sini."
                text={demoFirst({ staff: gate.user.name, contact: a.contact_name, clinic: a.clinic_name, emailMissing: !a.email })}
                phone={a.whatsapp}
              />
            )}
          </FormSection>
          <FormSection id="pengajuan-klinik" title="Klinik" stacked>
            <Facts rows={[
              ["Kota", a.city],
              ["Jumlah cabang", BRANCH_LABEL[a.branch_band] ?? a.branch_band],
              ["Sistem yang dipakai sekarang", a.current_system ?? NONE],
              ["Catatan pemohon", a.notes ?? NONE],
            ]} />
          </FormSection>
          <FormSection id="pengajuan-persetujuan" title="Persetujuan" stacked>
            <Facts rows={[
              ["Diajukan", whenWib(a.created_at)],
              ["Setuju dihubungi", a.consent_channel ? `${wibDay(a.consent_at)}, lewat ${CONSENT_CHANNEL[a.consent_channel] ?? "cara lain"}` : whenWib(a.consent_at)],
              ["Versi Kebijakan Privasi", policyVersion(a.privacy_version)],
              ["Sumber", SOURCE_LABEL[a.source] ?? a.source],
            ]} />
          </FormSection>
          <FormSection id="pengajuan-riwayat" title="Riwayat" stacked>
            {events.length === 0 ? <CardNote>Belum ada perubahan status atau catatan.</CardNote>
              : <Facts rows={events.map((e) => [whenWib(e.at), `${changed(e)} · ${e.staff}`] as const)} />}
          </FormSection>
        </FormColumns>
      </div>
    </ConsoleShell>
  );
}
