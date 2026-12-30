// Konsol Vendor › Sesi Dukungan (UX-44, 19 §3; T-129 vendor UI subset). Read only: the list of support sessions; the data of a running one is ./[id] (VW-5). From the existing
// reader vendor_console_support_list (0046 / 0049) through listSessions (authority re-check, HYG-008b). Support and onboarding open it
// (19 §3); a platform owner and the auditor watch over it: the list with who opened each session, no form. Another vendor role gets the permission state and no reader is called.
// The reader also answers the session's free-text purpose, the operator's name and the end reason. This list shows none of them
// (PR-60): `projectRows` (model.ts) names the only fields that leave the reader's answer. HYG-AUDIT-2 G-03: Ajukan Sesi, and Perpanjang
// (once) / Akhiri on the caller's own sessions, through the existing entry points (open-session.tsx, session-actions.tsx; the database decides).
// Tenant names are tenant-controlled: rendered as React text (escaped, SEC-21).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PintuKhususScene } from "../_lib/scene";
import type { DataColumn } from "../../../components/templates/data-table";
import { FormColumns } from "../../../components/templates/form-page";
import { ItemCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { TablePart } from "../../../components/templates/table-part";
import { buttonVariants } from "../../../components/ui/button";
import { FIELD_HINT } from "../../../components/ui/form-styles";
import { Notice } from "../../../components/ui/notice";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { listSessions } from "../../../modules/vendor/support/support";
import { viewable } from "../../../modules/vendor/support/view";
import { call, type Caller, consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, tenantParam, WhenCell } from "../_lib/shell";
import { NO_NAME } from "../../../modules/vendor/home/labels";
import { clinicNames, openClinics, type TenantRow } from "../tenant/tenant-list";
import { projectRows, type Row } from "./model";
import { OpenSessionForm } from "./open-session";
import { AskOwner, SessionRowActions } from "./session-actions";

export const metadata: Metadata = { title: "Sesi Dukungan" };

const HREF = "/vendor/sesi";
const PAGE = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4";
const TITLE = "Sesi Dukungan";
const LEAD = "Membuka data klinik untuk membantu, dengan izin dan dalam waktu terbatas. Klinik melihat setiap sesi dan setiap data yang dibaca.";
const WATCH = "Siapa membuka data klinik mana, berapa lama, dan berapa data yang dibaca. Tujuan sesi hanya dibaca klinik.";

const STATE: Record<Row["state"], { label: string; tone: StatusTone }> = {
  // Short on purpose: a badge does not wrap, and the longer wording overflowed the card at 390 px with 200 % text.
  pending_approval: { label: "Menunggu Owner", tone: "warning" },
  active: { label: "Aktif", tone: "success" },
  expired: { label: "Kedaluwarsa", tone: "neutral" },
  ended: { label: "Selesai", tone: "neutral" },
};

type Kind = { table: string; class: string };
type Read = { kind: "ok"; rows: Row[]; names: Map<string, string>; clinics: { id: string; name: string }[]; kinds: Kind[] } | { kind: "permission" } | { kind: "error" } | { kind: "not-found" };
const refused = (reason: string | undefined): Read => (reason === "role_not_held" ? { kind: "permission" } : { kind: "error" });

async function read(caller: Caller, tenantId: string | null, supervisor: boolean): Promise<Read> {
  try {
    const t = await call<{ rows: TenantRow[] }>("vendor_console_tenants", caller);
    if (!t.ok) return refused(t.reason);
    const names = clinicNames(t.data.rows);
    // A well-formed id that names no tenant is not found; it is never read as "all tenants".
    if (tenantId && !names.has(tenantId)) return { kind: "not-found" };
    const r = await listSessions(await vendorPool(), caller, tenantId);
    if (!r.ok) return refused(r.reason);
    const rows = projectRows(r.data.rows, supervisor);
    const kinds = Array.isArray(r.data.kinds) ? r.data.kinds.filter((k) => viewable(k.table)) : [];
    return rows ? { kind: "ok", rows, names, clinics: openClinics(t.data.rows), kinds } : { kind: "error" };
  } catch (e) {
    // The code only: a database error message can quote row values.
    console.error("vendor/sesi: read failed", (e as { code?: string }).code ?? "unknown");
    return { kind: "error" };
  }
}

const at = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
const when = (iso: string) => `${at.format(new Date(iso))} WIB`;
const left = (iso: string) => Math.max(1, Math.ceil((Date.parse(iso) - Date.now()) / 60_000));
const deadline = (r: Row) => (r.endsAt ? `${when(r.endsAt)}${r.state === "active" ? `, sisa ${left(r.endsAt)} menit` : ""}` : r.state === "pending_approval" ? "Setelah disetujui" : "Belum ditetapkan");
const kinds = (n: number) => `${n} jenis data`;

const LINK = `${buttonVariants({ variant: "outline" })} no-underline`;

function Sessions({ rows, names, label }: { rows: Row[]; names: Map<string, string>; label: string }) {
  const name = (r: Row) => names.get(r.tenantId) ?? NO_NAME;
  const href = (r: Row) => `${HREF}?tenant=${r.tenantId}`;
  // Only the opener extends (once, an active session) or ends (an open session); the database refuses anyone else.
  const main = (r: Row) =>
    r.mine && (r.state === "active" || r.state === "pending_approval") ? (
      r.state === "pending_approval" ? <AskOwner clinic={name(r)} /> : <Link prefetch={false} href={`${HREF}/${r.id}`} className={`${buttonVariants({ size: "sm" })} no-underline`}>Buka Data</Link>
    ) : null;
  const more = (r: Row) => <SessionRowActions sessionId={r.id} clinic={name(r)} extended={r.extended || r.state !== "active"} />;
  const badge = (r: Row) => <StatusBadge tone={STATE[r.state].tone}>{STATE[r.state].label}</StatusBadge>;
  const mark = (r: Row) => ({ "data-session": r.id, "data-state": r.state });
  const cols: (DataColumn<Row> | false)[] = [
    { id: "klinik", label: "Klinik", cell: (r) => <ItemCell name={name(r)} href={href(r)} /> },
    { id: "status", label: "Status", cell: badge },
    rows.some((r) => r.operator) && { id: "pembuka", label: "Dibuka oleh", cell: (r) => r.operator },
    { id: "data", label: "Data yang dibuka", cell: (r) => <>{kinds(r.kinds)}{r.state !== "pending_approval" && <p className={FIELD_HINT}>{r.records} data dibaca</p>}</> },
    { id: "diajukan", label: "Diajukan", cell: (r) => <WhenCell at={r.requestedAt} /> },
    { id: "batas", label: "Batas waktu", cell: (r) => r.endsAt ? <><WhenCell at={r.endsAt} />{r.state === "active" && <p className={FIELD_HINT}>{`sisa ${left(r.endsAt)} menit`}</p>}</> : deadline(r) },
    rows.some((r) => main(r) !== null) && { id: "aksi", label: "Aksi", cell: (r) => main(r) && <div className="flex min-w-0 flex-wrap items-center gap-2">{main(r)}{more(r)}</div> },
  ];
  return (
    <TableOrRows
      label={label}
      columns={cols.filter((c) => c !== false) as [DataColumn<Row>, ...DataColumn<Row>[]]}
      rows={rows}
      rowKey={(r) => r.id}
      mark={mark}
      row={(r) => (
        <WorkRow key={r.id} mark={mark(r)} name={name(r)} href={href(r)} badge={badge(r)} next={main(r)} more={main(r) && more(r)}
          detail={[r.operator && `Dibuka oleh ${r.operator}`, `${kinds(r.kinds)}${r.state !== "pending_approval" ? `, ${r.records} data dibaca` : ""}`].filter(Boolean).join(" · ")}>
          <p className={FIELD_HINT}>Diajukan {when(r.requestedAt)}</p>
          <p className={FIELD_HINT}>Batas waktu: {deadline(r)}</p>
        </WorkRow>
      )}
    />
  );
}

export default async function SesiPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const shell = (body: React.ReactNode) => <ConsoleShell user={gate.user} current={HREF}>{body}</ConsoleShell>;
  const denied = () => shell(<PermissionState title={TITLE} href={HREF} art={<PintuKhususScene />} />);
  if (!mayOpen(gate.user.roles, HREF)) return denied();
  const tenant = tenantParam((await searchParams).tenant);
  if (tenant.kind === "invalid") notFound();
  const tenantId = tenant.kind === "tenant" ? tenant.id : null;
  const asks = gate.user.roles.some((x) => x === "support" || x === "onboarding");
  const watches = gate.user.roles.some((x) => x === "platform_owner" || x === "vendor_auditor");
  const r = await read(gate.caller, tenantId, watches);
  const head = <PageHead href={HREF} lead={asks ? LEAD : WATCH} />;
  if (r.kind === "not-found") notFound();
  if (r.kind === "permission") return denied();
  if (r.kind === "error") {
    return shell(
      <div className={PAGE}>
        {head}
        <Notice tone="danger" action={<Link prefetch={false} href={tenantId ? `${HREF}?tenant=${tenantId}` : HREF} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Coba Lagi</Link>}>Daftar sesi dukungan belum bisa dimuat.</Notice>
      </div>,
    );
  }
  const isOpen = (x: Row) => x.state === "pending_approval" || x.state === "active";
  const open = r.rows.filter(isOpen), past = r.rows.filter((x) => !isOpen(x)); // what still runs comes before the form
  const form = asks && <OpenSessionForm tenants={r.clinics} kinds={r.kinds} tenantId={tenantId} />;
  const none = r.rows.length === 0 && <ListEmpty filtered={Boolean(tenantId)} title={tenantId ? "Tidak ada sesi dukungan untuk klinik ini." : "Belum ada sesi dukungan."} />;
  return shell(
    <div className={PAGE}>
      {head}
      {tenantId && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <p className="m-0 mr-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">Klinik: {r.names.get(tenantId) ?? NO_NAME}</p>
          <Link prefetch={false} href={HREF} className={LINK}>Semua klinik</Link>
          <Link prefetch={false} href={`/vendor/tenant/${tenantId}`} className={LINK}>Buka Detail Klinik</Link>
        </div>
      )}
      {open.length > 0 && <TablePart id="berjalan" title="Menunggu dan sedang berjalan"><Sessions rows={open} names={r.names} label="Sesi yang menunggu dan sedang berjalan" /></TablePart>}
      {/* The form has the page when there are rows; with none the empty state stands beside it. */}
      {form && none ? <FormColumns side={none}>{form}</FormColumns> : form || none}
      {past.length > 0 && <TablePart id="riwayat" title="Sesi yang sudah berakhir"><Sessions rows={past} names={r.names} label="Sesi yang sudah berakhir" /></TablePart>}
    </div>,
  );
}
