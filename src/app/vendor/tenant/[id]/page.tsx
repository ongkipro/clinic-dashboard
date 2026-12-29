// Konsol Vendor › Tenant › Detail › Ringkasan (UX-40, PR-1, DEC-033): lifecycle state,
// legal entity, branches, whether the clinic has an Owner, the processor agreement, the
// first-owner invitation and the lifecycle history. No patient, staff or clinical data
// (PR-60). Tenant-controlled strings are React text only.
// 19 §3 (UX-40): the detail links the tenant's own views (Onboarding, Tagihan, Sesi Dukungan, Audit), each shown only to a
// role that may open it (`tenantViews`, the same rule as the sidebar).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Facts } from "../../../../components/templates/facts";
import { FormSection } from "../../../../components/templates/form-page";
import { LinkTabs } from "../../../../components/ui/link-tabs";
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";
import { rupiah } from "../../tagihan/labels";
import { type LifecycleRequestRow, listLifecycle } from "../../../../modules/vendor/lifecycle/lifecycle";
import { consoleWaba, wabaAppNumbers, wabaConnectable } from "../../../../modules/messaging/waba/console";
import { NUMBER_STATE, WABA_STATE } from "../../../(app)/pesan/labels";
import { clinicNames } from "../../../../modules/vendor/tenants/names";
import { tenantDetail } from "../../../../modules/vendor/tenants/tenants";
import { consoleGate, vendorPool } from "../../_lib/server";
import { ConsoleShell, mayOpen, PageHead, RefusedScreen, tenantViews, whenWib, ZONE_LABEL } from "../../_lib/shell";
import { NO_NAME } from "../../../../modules/vendor/home/labels";
import { dayWords, STATE, type State, usedWords, wibDay } from "../tenant-list";
import { ClosureSection } from "./closure";
import { ContactSection, NotesSection } from "./follow-up";
import { ClinicNameSection } from "./clinic-name";
import { LifecycleSection } from "./lifecycle-actions";
import { NextStep } from "./next-step";
import { TenantActions } from "./tenant-actions";
import { WhatsappSection } from "./whatsapp";
import { LINK, RECORD } from "../parts";

export const metadata: Metadata = { title: "Detail Klinik" };

// Meta's quality of a number; not rated yet is not said.
const QUALITY: Record<string, { label: string; tone: StatusTone }> = {
  green: { label: "Mutu baik", tone: "success" }, yellow: { label: "Mutu menurun", tone: "warning" }, red: { label: "Mutu buruk", tone: "danger" },
};
const wibDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(d);
const TOLD: Record<string, string> = { whatsapp: "WhatsApp", email: "email", phone: "telepon", letter: "surat", meeting: "pertemuan" };
// What the second person reads before closing a clinic (0404).
const handoverLine = (h: LifecycleRequestRow["handover"]): string | null =>
  !h ? null : h.no_export
    ? `Tanpa salinan data: ${h.no_export}. Klinik diberi tahu lewat ${TOLD[h.told_by ?? ""] ?? "cara lain"} pada ${dayWords(h.told_on ?? "")}.`
    : `Salinan data sudah diunduh klinik${h.files ? `, ${h.files} berkas` : ""}.`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export default async function TenantDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const r = await tenantDetail(await vendorPool(), gate.caller, id);
  if (!r.ok && r.code === "ERR_NOT_FOUND") notFound();
  if (!r.ok) throw new Error("vendor_console_tenant_detail refused");
  const t = r.data;
  // G-04: the tenant's lifecycle requests (maker-checker, PR-56/57). A failed read hides the section; the database still decides.
  const lc = await listLifecycle(await vendorPool(), gate.caller, t.id);
  const lifecycle = lc.ok
    ? lc.data.rows.map((x) => ({
        id: x.id, kind: x.kind, reason: x.reason, state: x.state, requestedBy: x.requested_by, requestedAt: x.requested_at, at: whenWib(x.requested_at),
        decidedBy: x.decided_by, decisionReason: x.decision_reason, consumed: x.consumed, mine: x.mine,
        appliedAt: x.applied_at ? whenWib(x.applied_at) : null, blocked: x.blocked, handover: handoverLine(x.handover),
      }))
    : [];
  const nm = t.name ? await clinicNames(await vendorPool(), gate.caller, t.id) : null; // a failed read hides the section
  // VW-3: WhatsApp of the clinic, for the roles that may look at it; a failed read hides the section
  const wa = t.state !== "closed" && t.my_roles.some((r) => r === "platform_owner" || r === "onboarding" || r === "support") ? await consoleWaba(await vendorPool(), gate.caller, t.id) : null;
  const waba = wa?.ok ? wa.data : null;
  const waLive = !!waba?.waba && waba.waba.state !== "revoked";
  const state = STATE[t.state as State];
  const open = t.invitations.find((i) => i.state === "pending" || i.state === "issued");
  const name = t.name ?? NO_NAME;
  const today = wibDate(new Date());
  const pending = lifecycle.find((x) => x.state === "pending" || (x.state === "approved" && !x.consumed && !x.blocked));
  const waiting = pending ? (pending.state === "pending" ? (t.my_roles.includes("platform_owner") && !pending.mine ? "Ada perubahan status yang menunggu persetujuan Anda." : "Ada perubahan status yang menunggu persetujuan Pemilik Platform lain.") : "Perubahan status sudah disetujui dan sedang diterapkan.") : null;
  const copy = t.exit?.export ?? null;
  // A request that waits stands near the top; the buttons that pause a clinic or let it leave stand below the daily work.
  const status = lc.ok && <LifecycleSection tenantId={t.id} state={t.state} roles={t.my_roles} rows={lifecycle} />;
  const names = nm?.ok ? nm.data.rows : [];
  const nameWaits = names.some((x) => x.state === "pending");
  const nameSection = nm?.ok && t.name && (
    <ClinicNameSection tenantId={t.id} name={t.name} closed={t.state === "closed"} billed={nm.data.billed} roles={t.my_roles}
      rows={names.map((x) => ({ ...x, at: whenWib(x.requested_at), decidedAt: x.decided_at ? whenWib(x.decided_at) : null }))} />
  );
  const history = t.history.length > 0 && (
    <FormSection id="riwayat" title="Riwayat status" stacked>
      <Facts rows={t.history.toReversed().map((h) => [whenWib(h.at), `${STATE[h.from as State]?.label ?? h.from} → ${STATE[h.to as State]?.label ?? h.to} · ${h.reason}`] as const)} />
    </FormSection>
  );
  return (
    <ConsoleShell user={gate.user} current="/vendor/tenant" leaf={name}>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <PageHead
          href="/vendor/tenant"
          title={name}
          badge={state && <StatusBadge tone={state.badgeTone}>{state.label}</StatusBadge>}
          lead={`${t.branches[0] ? `Kode ${t.branches[0].code} · ` : ""}ditambahkan ${wibDay(t.created_at)}`}
        />
        <LinkTabs label="Data klinik" items={tenantViews(gate.user.roles, t.id, "/vendor/tenant")} as="nav" />
        <div className={RECORD.between}>
        <div className={RECORD.main}>
        <NextStep t={t} waiting={waiting} may={{ onboarding: mayOpen(gate.user.roles, "/vendor/onboarding"), health: mayOpen(gate.user.roles, "/vendor/kesehatan") }} />
        <TenantActions
          tenantId={t.id}
          clinic={name}
          state={t.state}
          hasOwner={t.has_owner}
          agreement={t.processor_agreement}
          me={t.me}
          roles={t.my_roles}
          invitation={open ? { id: open.id, name: open.name, email: open.email, state: open.state, requestedById: open.requested_by_id, requestedBy: open.requested_by, expires: open.expires_at ? whenWib(open.expires_at) : null } : null}
        />
        {t.state === "exit" && t.exit && (
          <ClosureSection
            tenantId={t.id}
            today={today}
            sinceDay={wibDate(new Date(t.exit.since))}
            canAsk={t.my_roles.includes("platform_owner") && !lifecycle.some((r) => r.kind === "closure" && (r.state === "pending" || (r.state === "approved" && !r.consumed && !r.blocked)))}
            h={{ since: wibDay(t.exit.since), days: t.exit.days, taken: (copy?.downloads ?? 0) > 0, running: t.exit.export_running, openBills: t.exit.open_bills,
              export: copy && { at: wibDay(copy.completed_at), files: copy.files, downloads: copy.downloads, checksum: copy.has_checksum, available: copy.available } }}
          />
        )}
        {waba && (
          <WhatsappSection tenantId={t.id} clinic={name} connectable={wabaConnectable()} appNumbers={wabaAppNumbers()} running={t.state === "onboarding" || t.state === "live"} mayChange={t.my_roles.some((r) => r === "platform_owner" || r === "onboarding")}
            v={{ connected: waLive, state: waba.waba ? WABA_STATE[waba.waba.state] ?? "Belum terhubung" : "Belum terhubung",
              note: waLive && waba.waba?.restriction ? "Meta sedang membatasi WhatsApp klinik ini. Owner sudah diberi tahu." : !waLive && waba.waba?.end_note ? `Diputuskan karena: ${waba.waba.end_note}` : null,
              verification: waLive ? { unverified: "Belum", pending: "Sedang diperiksa Meta", verified: "Sudah" }[waba.waba!.verification] ?? null : null,
              limit: waLive && waba.waba?.limit ? `${new Intl.NumberFormat("id-ID").format(waba.waba.limit)} penerima dalam 24 jam` : null,
              numbers: waba.numbers.map((x) => ({ quality: QUALITY[x.quality] ?? null, id: x.id, name: x.display_name, phone: x.phone_number, where: x.branch ?? "Semua cabang", state: NUMBER_STATE[x.state]?.[0] ?? "Terdaftar" })), free: waba.free_branches, brandFree: waba.brand_free }} />
        )}
        {pending && status}
        {nameWaits && nameSection}
        </div>
        <div className={RECORD.side}>
        {t.my_roles.some((r) => r !== "vendor_auditor") && (
          <ContactSection tenantId={t.id} contact={t.contact && { name: t.contact.name, position: t.contact.position, whatsapp: t.contact.whatsapp, email: t.contact.email, at: t.contact.updated_at, saved: `${wibDay(t.contact.updated_at)}${t.contact.updated_by ? `, ${t.contact.updated_by}` : ""}` }} />
        )}
        <FormSection id="ringkasan" title="Ringkasan" stacked>
          <Facts rows={[
            ["Mulai beroperasi", t.go_live_at ? wibDay(t.go_live_at) : "Belum"],
            t.go_live_at && t.state !== "closed" && ["Pemakaian", usedWords(t.used_days_7, t.go_live_at)],
            t.bill && ["Tagihan server terbuka", (
              <Link key="tagihan" prefetch={false} className={LINK} href={`/vendor/tagihan/${t.id}`}>
                {t.bill.open === 0 ? "Tidak ada" : `${rupiah(t.bill.total)}${t.bill.due_date ? `, jatuh tempo ${dayWords(t.bill.due_date)}` : ""}`}
              </Link>
            )],
            mayOpen(gate.user.roles, "/vendor/domain") && ["Domain situs", <Link key="domain" prefetch={false} className={LINK} href={`/vendor/domain?klinik=${t.id}`}>Lihat domain klinik</Link>],
            t.last_support && ["Sesi dukungan terakhir", `${wibDay(t.last_support.requested_at)}, ${{ pending_approval: "menunggu Owner", active: "sedang aktif", expired: "waktunya habis", ended: "selesai" }[t.last_support.state]}`],
            t.demo && ["Asal", <Link key="asal" prefetch={false} className={LINK} href={`/vendor/pengajuan-demo/${t.demo}`}>Lihat pengajuan demo</Link>],
            ["Standar akuntansi", t.sak === "ep" ? "SAK EP" : "SAK EMKM"],
            ["Owner", t.has_owner ? "Sudah bergabung" : "Belum ada"],
            t.has_owner && t.state !== "closed" && mayOpen(gate.user.roles, "/vendor/pemulihan") && ["Owner tidak bisa masuk", <Link key="pulih" prefetch={false} className={LINK} href={`/vendor/pemulihan/ajukan?klinik=${t.id}`}>Pulihkan Akses</Link>],
            ["Perjanjian Pengolahan Data", t.processor_agreement ? "Disetujui Owner" : "Belum disetujui"],
          ]} />
        </FormSection>
        {t.branches.length > 0 && (
          <FormSection id="cabang" title="Cabang" stacked>
            <Facts rows={t.branches.map((b) => [b.name, `${b.code} · ${ZONE_LABEL[b.timezone] ?? b.timezone}`] as const)} />
          </FormSection>
        )}
        </div>
        {/* In one column the summary stands above what is only looked up; what pauses a clinic or lets it leave is the last of all. */}
        <div className={RECORD.main}>
          {t.notes && (
            <NotesSection
              tenantId={t.id}
              notes={t.notes.map((n) => ({ id: n.id, at: whenWib(n.at), by: n.by, body: n.body, canWithdraw: !n.withdrawn_at && (n.mine || t.my_roles.includes("platform_owner")) }))}
            />
          )}
          {!nameWaits && nameSection}
          {history}
          {!pending && status}
        </div>
        </div>
      </div>
    </ConsoleShell>
  );
}
