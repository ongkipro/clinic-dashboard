// Konsol Vendor › Tenant › Detail › Ringkasan (UX-40, PR-1, DEC-033): lifecycle state,
// legal entity, branches, whether the clinic has an Owner, the processor agreement, the
// first-owner invitation and the lifecycle history. No patient, staff or clinical data
// (PR-60). Tenant-controlled strings are React text only.
// 19 §3 (UX-40): the detail links the tenant's own views (Onboarding, Integrasi, Tagihan, Sesi Dukungan, Audit), each shown only to a
// role that may open it (`tenantViews`, the same rule as the sidebar).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { LinkTabs } from "../../../../components/ui/link-tabs";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { rupiah } from "../../tagihan/labels";
import { type LifecycleRequestRow, listLifecycle } from "../../../../modules/vendor/lifecycle/lifecycle";
import { tenantDetail } from "../../../../modules/vendor/tenants/tenants";
import { consoleGate, vendorPool } from "../../_lib/server";
import { ConsoleShell, mayOpen, PageHead, RefusedScreen, tenantViews, whenWib, ZONE_LABEL } from "../../_lib/shell";
import { dayWords, NO_NAME, STATE, type State, usedWords, wibDay } from "../tenant-list";
import { ClosureSection } from "./closure";
import { ContactSection, NotesSection } from "./follow-up";
import { LifecycleSection } from "./lifecycle-actions";
import { NextStep } from "./next-step";
import { TenantActions } from "./tenant-actions";
import s from "../../_lib/console.module.css";

export const metadata: Metadata = { title: "Detail Klinik" };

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
  const state = STATE[t.state as State];
  const open = t.invitations.find((i) => i.state === "pending" || i.state === "issued");
  const name = t.name ?? NO_NAME;
  const today = wibDate(new Date());
  const pending = lifecycle.find((x) => x.state === "pending" || (x.state === "approved" && !x.consumed && !x.blocked));
  const waiting = pending ? (pending.state === "pending" ? "Ada perubahan status yang menunggu persetujuan Pemilik Platform lain." : "Perubahan status sudah disetujui dan sedang diterapkan.") : null;
  const copy = t.exit?.export ?? null;
  const history = t.history.length > 0 && (
    <section className={s.section} aria-labelledby="riwayat">
      <h2 id="riwayat" className={s.sectionTitle}>
        Riwayat Status
      </h2>
      <dl className={s.facts}>
        {t.history.map((h, i) => (
          <div key={i}>
            <dt>{whenWib(h.at)}</dt>
            <dd>
              {STATE[h.from as State]?.label ?? h.from} → {STATE[h.to as State]?.label ?? h.to} · {h.reason}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
  return (
    <ConsoleShell user={gate.user} current="/vendor/tenant" leaf={name}>
      <div className={s.page}>
        <PageHead
          href="/vendor/tenant"
          title={name}
          badge={state && <StatusBadge tone={state.badgeTone}>{state.label}</StatusBadge>}
          lead={`${t.branches[0] ? `Kode ${t.branches[0].code} · ` : ""}ditambahkan ${wibDay(t.created_at)}`}
        />
        <LinkTabs label="Data klinik" items={tenantViews(gate.user.roles, t.id, "/vendor/tenant")} as="nav" />
        <div className={s.columns}>
        <div className={s.stack}>
        <NextStep t={t} waiting={waiting} may={{ onboarding: mayOpen(gate.user.roles, "/vendor/onboarding"), health: mayOpen(gate.user.roles, "/vendor/kesehatan"), integrations: mayOpen(gate.user.roles, "/vendor/integrasi") }} />
        <TenantActions
          tenantId={t.id}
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
        {lc.ok && <LifecycleSection tenantId={t.id} state={t.state} roles={t.my_roles} rows={lifecycle} />}
        {t.notes && (
          <NotesSection
            tenantId={t.id}
            notes={t.notes.map((n) => ({ id: n.id, at: whenWib(n.at), by: n.by, body: n.body, canWithdraw: !n.withdrawn_at && (n.mine || t.my_roles.includes("platform_owner")) }))}
          />
        )}
        {history}
        </div>
        <div className={s.side}>
        {t.my_roles.some((r) => r !== "vendor_auditor") && (
          <ContactSection tenantId={t.id} contact={t.contact && { name: t.contact.name, position: t.contact.position, whatsapp: t.contact.whatsapp, email: t.contact.email, saved: `${wibDay(t.contact.updated_at)}${t.contact.updated_by ? `, ${t.contact.updated_by}` : ""}` }} />
        )}
        <section className={s.section} aria-labelledby="ringkasan">
          <h2 id="ringkasan" className={s.sectionTitle}>
            Ringkasan
          </h2>
          <dl className={s.facts}>
            <div>
              <dt>Mulai beroperasi</dt>
              <dd>{t.go_live_at ? wibDay(t.go_live_at) : "Belum"}</dd>
            </div>
            {t.go_live_at && t.state !== "closed" && (
              <div>
                <dt>Pemakaian</dt>
                <dd>{usedWords(t.used_days_7)}</dd>
              </div>
            )}
            {t.bill && (
              <div>
                <dt>Tagihan server terbuka</dt>
                <dd>
                  <Link prefetch={false} className={s.rowLink} href={`/vendor/tagihan/${t.id}`}>
                    {t.bill.open === 0 ? "Tidak ada" : `${rupiah(t.bill.total)}${t.bill.due_date ? `, jatuh tempo ${dayWords(t.bill.due_date)}` : ""}`}
                  </Link>
                </dd>
              </div>
            )}
            {t.last_support && (
              <div>
                <dt>Sesi dukungan terakhir</dt>
                <dd>{wibDay(t.last_support.requested_at)}, {{ pending_approval: "menunggu Owner", active: "sedang aktif", expired: "waktunya habis", ended: "selesai" }[t.last_support.state]}</dd>
              </div>
            )}
            <div>
              <dt>Standar akuntansi</dt>
              <dd>{t.sak === "ep" ? "SAK EP" : "SAK EMKM"}</dd>
            </div>
            <div>
              <dt>Owner</dt>
              <dd>{t.has_owner ? "Sudah bergabung" : "Belum ada"}</dd>
            </div>
            <div>
              <dt>Perjanjian Pengolahan Data</dt>
              <dd>{t.processor_agreement ? "Disetujui Owner" : "Belum disetujui"}</dd>
            </div>
          </dl>
        </section>
        {t.branches.length > 0 && (
          <section className={s.section} aria-labelledby="cabang">
            <h2 id="cabang" className={s.sectionTitle}>
              Cabang
            </h2>
            <dl className={s.facts}>
              {t.branches.map((b) => (
                <div key={b.code}>
                  <dt>{b.name}</dt>
                  <dd>
                    {b.code} · {ZONE_LABEL[b.timezone] ?? b.timezone}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        </div>
        </div>
      </div>
    </ConsoleShell>
  );
}
